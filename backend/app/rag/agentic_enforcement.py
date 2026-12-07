"""
Module 4: AgenticEnforcement (Governance, Safety, Output Contracts)

Enforcement is the final gatekeeper. It validates:
1. Tenant / role constraints (RBAC)
2. Evidence sufficiency (no evidence → no confident recommendation)
3. Schema compliance (output must match required JSON/template structure)
4. Control safety constraints (no unbounded actuator commands)
5. Policy constraints (quality, energy, throughput, compliance limits)
6. Audit logging (store the "why" and evidence pointers)

If output is not compliant:
- Trigger an automatic repair pass (LLM with "fix-to-schema" prompt), OR
- Return a structured refusal + what info is missing
"""

from typing import Dict, Any, List, Optional, Tuple
from dataclasses import dataclass
from enum import Enum
import json
import math
import re


class ComplianceLevel(Enum):
    """Compliance validation levels."""
    PASS = "pass"
    WARN = "warn"
    FAIL = "fail"


@dataclass
class ComplianceResult:
    """Result of a compliance check."""
    level: ComplianceLevel
    check_name: str
    message: str
    details: Dict[str, Any] = None
    failed_checks: List[str] = None


class TenantValidator:
    """Validates tenant and role-based access control (RBAC)."""
    
    @staticmethod
    def validate_tenant_scope(
        user_tenant: str,
        job_tenant: str,
        user_role: str,
        required_permissions: List[str]
    ) -> ComplianceResult:
        """
        Validate that user's tenant matches job tenant and role has permissions.
        
        Args:
            user_tenant: The user's tenant ID
            job_tenant: The job's tenant ID
            user_role: The user's role (e.g., "operator", "engineer", "admin")
            required_permissions: List of required permissions for this action
        
        Returns:
            ComplianceResult
        """
        
        # Check tenant isolation
        if user_tenant != job_tenant:
            return ComplianceResult(
                level=ComplianceLevel.FAIL,
                check_name="tenant_isolation",
                message=f"Tenant mismatch: user={user_tenant}, job={job_tenant}",
                details={"user_tenant": user_tenant, "job_tenant": job_tenant}
            )
        
        # Check role permissions (simplified)
        role_permissions = {
            "operator": ["explain", "summarize"],
            "engineer": ["explain", "recommend", "summarize"],
            "admin": ["explain", "recommend", "draft_logic", "validate", "publish"]
        }
        
        available_perms = role_permissions.get(user_role, [])
        missing_perms = [p for p in required_permissions if p not in available_perms]
        
        if missing_perms:
            return ComplianceResult(
                level=ComplianceLevel.FAIL,
                check_name="rbac",
                message=f"Role {user_role} missing permissions: {missing_perms}",
                details={"role": user_role, "missing_permissions": missing_perms}
            )
        
        return ComplianceResult(
            level=ComplianceLevel.PASS,
            check_name="tenant_rbac",
            message="Tenant and RBAC checks passed",
            details={"user_tenant": user_tenant, "user_role": user_role}
        )


class EvidenceValidator:
    """Validates evidence sufficiency."""
    
    @staticmethod
    def validate_evidence_sufficiency(
        evidence: Dict[str, Any],
        request_type: str
    ) -> ComplianceResult:
        """
        Validate that sufficient evidence is present.
        
        Args:
            evidence: Evidence dict with aas, telemetry, models, grasp_rl
            request_type: "explain", "recommend", or "draft_logic"
        
        Returns:
            ComplianceResult
        """
        
        hard_required = {
            "explain": ["telemetry"],
            "recommend": ["telemetry", "models"],
            "draft_logic": ["telemetry", "models", "constraints"],
        }
        soft_required = {
            "explain": ["aas"],
            "recommend": ["aas"],
            "draft_logic": ["aas"],
        }

        needed = hard_required.get(request_type, ["telemetry"])
        missing = [et for et in needed if not evidence.get(et)]

        if missing:
            return ComplianceResult(
                level=ComplianceLevel.FAIL,
                check_name="evidence_sufficiency",
                message=f"Missing required evidence: {missing}",
                details={"request_type": request_type, "missing_evidence": missing},
                failed_checks=missing,
            )

        soft = soft_required.get(request_type, [])
        soft_missing = [et for et in soft if not evidence.get(et)]
        if soft_missing:
            return ComplianceResult(
                level=ComplianceLevel.WARN,
                check_name="evidence_sufficiency",
                message=f"Optional evidence missing (results may be less precise): {soft_missing}",
                details={"request_type": request_type, "soft_missing": soft_missing},
            )

        return ComplianceResult(
            level=ComplianceLevel.PASS,
            check_name="evidence_sufficiency",
            message="Sufficient evidence provided",
            details={"request_type": request_type},
        )


class SchemaValidator:
    """Validates output schema compliance."""
    
    @staticmethod
    def validate_schema(
        output: Dict[str, Any],
        expected_schema: Dict[str, Any]
    ) -> ComplianceResult:
        """
        Validate output against JSON schema.
        
        Args:
            output: The LLM output to validate
            expected_schema: The expected JSON schema
        
        Returns:
            ComplianceResult
        """
        
        # Simple schema validation (in production, use jsonschema library)
        required_fields = expected_schema.get("required", [])
        properties = expected_schema.get("properties", {})
        
        missing_fields = [f for f in required_fields if f not in output]
        
        if missing_fields:
            return ComplianceResult(
                level=ComplianceLevel.FAIL,
                check_name="schema_compliance",
                message=f"Missing required fields: {missing_fields}",
                details={"missing_fields": missing_fields},
                failed_checks=missing_fields
            )
        
        # Check field types (simplified)
        type_errors = []
        for field, schema_info in properties.items():
            if field in output:
                expected_type = schema_info.get("type")
                actual_type = type(output[field]).__name__
                
                # Simple type mapping
                type_map = {
                    "string": str,
                    "number": (int, float),
                    "boolean": bool,
                    "array": list,
                    "object": dict
                }
                
                expected_python_type = type_map.get(expected_type)
                if expected_python_type and not isinstance(output[field], expected_python_type):
                    type_errors.append(f"{field}: expected {expected_type}, got {actual_type}")
        
        if type_errors:
            return ComplianceResult(
                level=ComplianceLevel.WARN,
                check_name="schema_types",
                message=f"Type mismatches: {type_errors}",
                details={"type_errors": type_errors}
            )
        
        return ComplianceResult(
            level=ComplianceLevel.PASS,
            check_name="schema_compliance",
            message="Output schema is compliant",
            details={"fields_validated": len(output)}
        )


class SafetyConstraintValidator:
    """Validates control safety constraints."""
    
    @staticmethod
    def validate_actuator_bounds(
        actuator_actions: List[Dict[str, Any]],
        allowed_actuations: Dict[str, Any]
    ) -> ComplianceResult:
        """
        Validate that proposed actuator actions are bounded.
        
        Args:
            actuator_actions: List of proposed actuator actions
            allowed_actuations: Dict of allowed actuations and their bounds
        
        Returns:
            ComplianceResult
        """
        
        violations = []
        
        for action in actuator_actions:
            actuator_id = action.get("actuator_id")
            action_value = action.get("action")
            
            # Check if actuator is allowed
            if actuator_id not in allowed_actuations:
                violations.append(f"Actuator {actuator_id} not in allowed list")
                continue
            
            # Check if action is bounded
            if not action.get("bounded", False):
                violations.append(f"Actuator {actuator_id} action {action_value} is unbounded")
            
            # Check bounds
            allowed = allowed_actuations[actuator_id]
            if isinstance(allowed, dict):
                min_val = allowed.get("min")
                max_val = allowed.get("max")
                actual_val = action.get("value")
                
                if actual_val is not None:
                    if min_val is not None and actual_val < min_val:
                        violations.append(f"{actuator_id}: {actual_val} below min {min_val}")
                    if max_val is not None and actual_val > max_val:
                        violations.append(f"{actuator_id}: {actual_val} above max {max_val}")
        
        if violations:
            return ComplianceResult(
                level=ComplianceLevel.FAIL,
                check_name="actuator_bounds",
                message=f"Safety violations: {violations}",
                details={"violations": violations},
                failed_checks=violations
            )
        
        return ComplianceResult(
            level=ComplianceLevel.PASS,
            check_name="actuator_bounds",
            message="All actuator actions are within safe bounds",
            details={"actions_validated": len(actuator_actions)}
        )
    
    @staticmethod
    def validate_no_freeform_logic(template: Dict[str, Any]) -> ComplianceResult:
        """
        Ensure the logic template is strictly template-constrained.
        No freeform control logic allowed.
        
        Args:
            template: The logic template to validate
        
        Returns:
            ComplianceResult
        """
        
        # Check that all required structured fields are present
        required_fields = [
            "target_machines",
            "sensor_triggers",
            "actuator_actions",
            "safety_interlocks"
        ]
        
        forbidden_patterns = [
            "loop",
            "while",
            "for",
            "recursion",
            "freeform",
            "custom"
        ]
        
        missing = [f for f in required_fields if f not in template]
        
        # Check for freeform patterns in string fields
        freeform_found = []
        for key, value in template.items():
            if isinstance(value, str):
                for pattern in forbidden_patterns:
                    if pattern in value.lower():
                        freeform_found.append(f"{key} contains '{pattern}'")
        
        if missing:
            return ComplianceResult(
                level=ComplianceLevel.FAIL,
                check_name="template_structure",
                message=f"Missing structured fields: {missing}",
                details={"missing_fields": missing},
                failed_checks=missing
            )
        
        if freeform_found:
            return ComplianceResult(
                level=ComplianceLevel.FAIL,
                check_name="no_freeform",
                message=f"Freeform logic detected: {freeform_found}",
                details={"freeform_patterns": freeform_found},
                failed_checks=freeform_found
            )
        
        return ComplianceResult(
            level=ComplianceLevel.PASS,
            check_name="template_structure",
            message="Logic template is properly structured (no freeform)",
            details={}
        )


class PolicyConstraintValidator:
    """Validates policy constraints (quality, energy, throughput, compliance)."""
    
    @staticmethod
    def validate_policy_compliance(
        proposed_changes: Dict[str, Any],
        policy_limits: Dict[str, Any]
    ) -> ComplianceResult:
        """
        Validate proposed changes against policy constraints.
        
        Args:
            proposed_changes: Dict of proposed changes (e.g., parameter values)
            policy_limits: Dict of policy limits (min/max for each metric)
        
        Returns:
            ComplianceResult
        """
        
        violations = []
        
        for metric, limit_info in policy_limits.items():
            if metric in proposed_changes:
                proposed_value = proposed_changes[metric]
                
                min_val = limit_info.get("min")
                max_val = limit_info.get("max")
                
                if min_val is not None and proposed_value < min_val:
                    violations.append(f"{metric}: {proposed_value} below limit {min_val}")
                if max_val is not None and proposed_value > max_val:
                    violations.append(f"{metric}: {proposed_value} above limit {max_val}")
        
        if violations:
            return ComplianceResult(
                level=ComplianceLevel.FAIL,
                check_name="policy_compliance",
                message=f"Policy violations: {violations}",
                details={"violations": violations},
                failed_checks=violations
            )
        
        return ComplianceResult(
            level=ComplianceLevel.PASS,
            check_name="policy_compliance",
            message="All proposed changes comply with policy limits",
            details={}
        )


class AgenticEnforcement:
    """
    The enforcement gatekeeper that validates all outputs.
    """
    
    def __init__(self):
        self.tenant_validator = TenantValidator()
        self.evidence_validator = EvidenceValidator()
        self.schema_validator = SchemaValidator()
        self.safety_validator = SafetyConstraintValidator()
        self.policy_validator = PolicyConstraintValidator()
        self.citation_validator = CitationValidator()
    
    def validate_output(
        self,
        output: Dict[str, Any],
        job_context: Dict[str, Any],
        schema: Dict[str, Any],
        request_type: str = "explain"
    ) -> Tuple[bool, List[ComplianceResult]]:
        """
        Run all compliance checks on output.
        
        Args:
            output: The LLM output to validate
            job_context: Context including tenant, role, evidence, allowed_actuations
            schema: Expected output schema
            request_type: Type of request ("explain", "recommend", "draft_logic")
        
        Returns:
            Tuple of (all_pass: bool, results: List[ComplianceResult])
        """
        
        results = []
        
        # 1. Tenant/RBAC check
        tenant_result = self.tenant_validator.validate_tenant_scope(
            user_tenant=job_context.get("user_tenant"),
            job_tenant=job_context.get("job_tenant"),
            user_role=job_context.get("user_role", "operator"),
            required_permissions=[request_type]
        )
        results.append(tenant_result)
        
        # 2. Evidence sufficiency check
        evidence_result = self.evidence_validator.validate_evidence_sufficiency(
            evidence=job_context.get("evidence", {}),
            request_type=request_type
        )
        results.append(evidence_result)

        if "permitted_evidence_ids" in job_context:
            citations = output.get("cited_evidence_ids")
            allowed = set(job_context["permitted_evidence_ids"])
            valid = (isinstance(citations, list) and bool(citations)
                     and all(isinstance(item, str) and item in allowed for item in citations))
            # Aggregate observations alone do not support a causal diagnosis.
            no_diagnosis = output.get("likely_causes") == []
            confidence = output.get("confidence")
            confidence_valid = (isinstance(confidence, (int, float)) and not isinstance(confidence, bool)
                                and math.isfinite(confidence) and 0 <= confidence <= 1)
            results.append(ComplianceResult(
                level=ComplianceLevel.PASS if valid and no_diagnosis and confidence_valid else ComplianceLevel.FAIL,
                check_name="saved_telemetry_grounding",
                message="Saved telemetry citations validated" if valid and no_diagnosis and confidence_valid else "Saved telemetry requires valid source citations and observation-only output",
                details={"missing_evidence": [] if valid and no_diagnosis and confidence_valid else ["grounded_telemetry_citations"]},
            ))
        
        # 3. Schema compliance check
        schema_result = self.schema_validator.validate_schema(output, schema)
        results.append(schema_result)
        
        # 4. Safety constraint checks (for draft_logic)
        if request_type == "draft_logic":
            # Check actuator bounds
            actuator_result = self.safety_validator.validate_actuator_bounds(
                actuator_actions=output.get("actuator_actions", []),
                allowed_actuations=job_context.get("allowed_actuations", {})
            )
            results.append(actuator_result)
            
            # Check no freeform logic
            template_result = self.safety_validator.validate_no_freeform_logic(output)
            results.append(template_result)
        
        # 5. Policy constraint checks (for recommend)
        if request_type == "recommend":
            policy_result = self.policy_validator.validate_policy_compliance(
                proposed_changes=output.get("proposed_changes", {}),
                policy_limits=job_context.get("policy_limits", {})
            )
            results.append(policy_result)
        
        all_pass = all(r.level != ComplianceLevel.FAIL for r in results)

        return all_pass, results
    
    def generate_enforcement_report(
        self,
        results: List[ComplianceResult]
    ) -> Dict[str, Any]:
        """Generate a structured enforcement report."""
        failed_checks = [r for r in results if r.level == ComplianceLevel.FAIL]
        warnings = [r for r in results if r.level == ComplianceLevel.WARN]
        passed = [r for r in results if r.level == ComplianceLevel.PASS]
        
        return {
            "overall_compliance": len(failed_checks) == 0,
            "total_checks": len(results),
            "passed": len(passed),
            "warnings": len(warnings),
            "failed": len(failed_checks),
            "failed_checks": [
                {
                    "check": r.check_name,
                    "message": r.message,
                    "details": r.details
                }
                for r in failed_checks
            ],
            "warning_checks": [
                {
                    "check": r.check_name,
                    "message": r.message,
                    "details": r.details
                }
                for r in warnings
            ]
        }

    @staticmethod
    def validate_workbench_answer(answer, released_ids):
        cited = answer.cited_evidence_ids
        if len(cited) != len(set(cited)) or not set(cited).issubset(released_ids):
            return False
        if answer.outcome in {"answered", "extractive"}:
            return bool(cited) and bool(answer.text.strip())
        return answer.outcome in {"no_evidence", "clarification"} and not cited

    def evaluate_workbench(self, request, plan, evidence):
        """Pre-answer semantic/scope gate; citation validation remains post-answer."""
        from taaib_workbench.domain.models import GapRecord, PolicyDecision
        from taaib_workbench.domain.enums import SourceCode
        gaps, permitted = [], []
        for item in evidence:
            reason = None
            if (item.context.tenant_id != request.context.tenant_id
                    or item.context.vcpps_id != request.context.vcpps_id
                    or (item.context.run_id and item.context.run_id != request.context.run_id)):
                reason = "EVIDENCE_SCOPE_MISMATCH"
            elif any(gap in item.gaps for gap in {"STALE_TELEMETRY", "TELEMETRY_SERIES_LIMIT"}):
                reason = "TELEMETRY_INSUFFICIENT"
            elif item.rejected_reason or item.policy_result.value == "blocked":
                reason = "EVIDENCE_POLICY_BLOCK"
            elif item.source == SourceCode.RAG_DOCUMENTS and (
                    item.approval_status != "approved" or item.structured_data.get("status") != "active"):
                reason = "DOCUMENT_NOT_APPROVED_ACTIVE"
            elif item.validity_seconds is not None and (item.data_age_seconds is None or item.data_age_seconds > item.validity_seconds):
                reason = "EVIDENCE_STALE"
            if reason:
                gaps.append(GapRecord(code=reason, message="Evidence was withheld by Enforcement.",
                                      source=item.source, required=True, severity="error"))
            else:
                permitted.append(item)
        returned = {item.source for item in permitted}
        for decision in plan.decisions:
            if decision.selected and decision.required and decision.source not in returned:
                gaps.append(GapRecord(code="REQUIRED_EVIDENCE_MISSING", source=decision.source,
                    message="Required source evidence is unavailable.", required=True, severity="error"))
        # Conservative coverage: A alone cannot answer operational questions. For R,
        # lexical support is a refusal gate, never a claim-entailment guarantee.
        q = request.question.lower()
        context_terms = ("which module", "which aas", "identifiers", "asset id", "hierarchy", "asset", "submodel")
        if returned == {SourceCode.AAS} and not any(term in q for term in context_terms):
            gaps.append(GapRecord(code="QUESTION_NOT_COVERED", message="The context spine cannot answer this question.", required=True, severity="error"))
        docs = [item for item in permitted if item.source == SourceCode.RAG_DOCUMENTS]
        if docs:
            is_meta_sources_question = bool(re.search(r"\bwhat sources should be used\b", q))
            has_operational_sources = bool(returned - {SourceCode.AAS, SourceCode.RAG_DOCUMENTS})
            if not is_meta_sources_question:
                base_stop = {
                    "what", "does", "the", "this", "that", "for", "with", "from", "which", "please",
                    "manual", "document", "procedure", "say", "unique", "scope", "isolation", "marker",
                    "about", "how", "can", "should", "before", "after", "tell",
                }
                if not has_operational_sources:
                    terms = {word for word in re.findall(r"[a-z0-9]+", q) if len(word) > 2 and word not in base_stop}
                    text = " ".join(item.summary.lower() for item in docs)
                    matched = {word for word in terms if re.search(r"(?<!\w)" + re.escape(word) + r"(?!\w)", text)}
                    if terms and len(matched) < min(2, len(terms)):
                        gaps.append(GapRecord(code="QUESTION_NOT_COVERED", source=SourceCode.RAG_DOCUMENTS,
                            message="Retrieved passages do not establish coverage of the question.", required=True, severity="error"))
                else:
                    multi_stop = base_stop | {
                        "selected", "current", "vcpps", "line", "asset", "question", "sources", "used",
                        "most", "strongly", "observed", "relate", "relating", "require", "supports",
                    }
                    terms = {word for word in re.findall(r"[a-z0-9]+", q) if len(word) > 2 and word not in multi_stop}
                    combined_text = " ".join(
                        f"{item.summary} {item.capability} {item.structured_data.get('doc_title', '')}".lower()
                        for item in permitted
                    )
                    matched = {
                        word
                        for word in terms
                        if re.search(r"(?<!\w)" + re.escape(word) + r"(?!\w)", combined_text)
                        or (len(word) >= 5 and word[:5] in combined_text)
                    }
                    if terms and not matched:
                        gaps.append(GapRecord(code="QUESTION_NOT_COVERED", source=SourceCode.RAG_DOCUMENTS,
                            message="Retrieved multi-source evidence does not establish coverage of the question.", required=True, severity="error"))
            target = re.search(r"(?:marker|procedure|manual|status) for (.+?)[?.!]*$", q)
            if target:
                named = target.group(1).strip("?.! ")
                context_text = " ".join(str(item.structured_data) + " " + item.summary for item in permitted if item.source == SourceCode.AAS).lower()
                generic = re.search(r"\b(?:selected|current|this|our)\b", named)
                if named and not generic and named not in context_text:
                    gaps.append(GapRecord(code="QUESTION_SCOPE_UNRESOLVED", message="Confirm the named scope in Guided Workflow before asking this question.", required=True, severity="error"))
        if plan.intent_class in {"governed_signoff", "high_stakes_signoff", "authority_boundary"}:
            gaps.append(GapRecord(code="PLANT_AUTHORITY_NOT_BOUND", required=True, severity="error",
                message="The workbench cannot authorize plant changes. Use the existing approved control workflow."))
        blocked = any(g.required for g in gaps)
        policy = [PolicyDecision(policy_id="ws-c-pre-answer", result="blocked" if blocked else "allowed",
                    reason_code="PRE_ANSWER_BLOCKED" if blocked else "PRE_ANSWER_ALLOWED",
                    message="Existing Enforcement evaluated scoped evidence before composition.")]
        return policy, gaps, permitted

    def validate_citations(self, answer_text: str, evidence_count: int) -> ComplianceResult:
        """Check a grounded answer's citations. Not part of validate_output, so existing routes are unchanged."""
        return self.citation_validator.validate_citations(answer_text, evidence_count)


class CitationValidator:
    """Checks that a generated answer cites only the numbered evidence it was given."""

    @staticmethod
    def validate_citations(answer_text: str, evidence_count: int) -> ComplianceResult:
        # Models write both [1] and [1, 2].
        groups = re.findall(r"\[(\d+(?:\s*,\s*\d+)*)\]", answer_text or "")
        cited = sorted({int(marker) for group in groups for marker in group.split(",")})
        unknown = [index for index in cited if not 1 <= index <= evidence_count]
        if cited and not re.sub(r"[\s\[\]\d,.;:()-]+", "", answer_text):
            return ComplianceResult(
                level=ComplianceLevel.FAIL,
                check_name="citations",
                message="Answer contains citations but no text",
                details={"cited": cited, "unknown": unknown},
                failed_checks=["no_answer_text"],
            )
        if not cited:
            return ComplianceResult(
                level=ComplianceLevel.FAIL,
                check_name="citations",
                message="Answer cites no evidence",
                details={"cited": [], "unknown": []},
                failed_checks=["no_citations"],
            )
        if unknown:
            return ComplianceResult(
                level=ComplianceLevel.FAIL,
                check_name="citations",
                message=f"Answer cites evidence that does not exist: {unknown}",
                details={"cited": cited, "unknown": unknown},
                failed_checks=["unknown_citations"],
            )
        return ComplianceResult(
            level=ComplianceLevel.PASS,
            check_name="citations",
            message="Every citation maps to supplied evidence",
            details={"cited": cited, "unknown": []},
        )

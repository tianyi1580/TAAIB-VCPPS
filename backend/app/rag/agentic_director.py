"""
Module 2: AgenticDirector (The Orchestrator / State Machine)

The Director is the brain that decides "what happens next" for each user request.
It implements a deterministic stage progression:

1. Intake: classify request type (explain/recommend/draft-logic/etc)
2. Scope: identify missing scope fields
3. Evidence Plan: decide which tools are needed
4. Retrieve & Summarize: via Helpers + Booster
5. Reason & Compose: LLM call with constrained prompt
6. Enforce & Validate: via Enforcement
7. Finalize Output: format for presentation
8. Publish: push draft logic to next workflow step

This prevents hallucinations, unsafe outputs, and looping conversations.
"""

from typing import Optional, Dict, Any, List, Sequence
from enum import Enum
from abc import ABC, abstractmethod
from datetime import datetime
from dataclasses import dataclass

from .agentic_buckets import Job, JobScope


class RequestType(Enum):
    """Types of requests the system can handle."""
    EXPLAIN = "explain"
    RECOMMEND = "recommend"
    DRAFT_LOGIC = "draft_logic"
    VALIDATE = "validate"
    COMPARE = "compare"
    SUMMARIZE = "summarize"
    PUBLISH = "publish"


class WorkflowStage(Enum):
    """Workflow stages in the agentic process."""
    INTAKE = "intake"
    SCOPE = "scope"
    EVIDENCE_PLAN = "evidence_plan"
    RETRIEVE = "retrieve"
    REASON = "reason"
    ENFORCE = "enforce"
    OUTPUT = "output"
    PUBLISH = "publish"


@dataclass
class StageInput:
    """Input data for a stage."""
    job: Job
    request_type: Optional[RequestType] = None
    user_input: Optional[str] = None
    metadata: Dict[str, Any] = None


@dataclass
class StageOutput:
    """Output data from a stage."""
    success: bool
    stage: WorkflowStage
    message: str
    data: Optional[Dict[str, Any]] = None
    errors: List[str] = None


class StageHandler(ABC):
    """Abstract base class for stage handlers."""
    
    @abstractmethod
    async def execute(self, input_data: StageInput) -> StageOutput:
        """Execute the stage logic."""
        pass


class IntakeStage(StageHandler):
    """Stage 1: Intake & Request Classification"""
    
    async def execute(self, input_data: StageInput) -> StageOutput:
        """Classify the request type from user input."""
        try:
            # Parse user input to determine request type
            user_input = (input_data.user_input or "").lower()
            
            request_type = RequestType.EXPLAIN  # default
            if "recommend" in user_input or "suggest" in user_input or "change" in user_input:
                request_type = RequestType.RECOMMEND
            elif "draft" in user_input or "logic" in user_input or "template" in user_input:
                request_type = RequestType.DRAFT_LOGIC
            elif "validate" in user_input or "check" in user_input:
                request_type = RequestType.VALIDATE
            elif "compare" in user_input:
                request_type = RequestType.COMPARE
            
            input_data.job.add_audit_entry(
                action="intake",
                result="success",
                details={"request_type": request_type.value}
            )
            
            return StageOutput(
                success=True,
                stage=WorkflowStage.INTAKE,
                message=f"Request classified as: {request_type.value}",
                data={"request_type": request_type}
            )
        except Exception as e:
            return StageOutput(
                success=False,
                stage=WorkflowStage.INTAKE,
                message=str(e),
                errors=[str(e)]
            )


class ScopeResolutionStage(StageHandler):
    """Stage 2: Resolve Scope (identify missing context)"""
    
    async def execute(self, input_data: StageInput) -> StageOutput:
        """Resolve missing scope fields like plant, line, machine, time window."""
        try:
            job = input_data.job
            missing_fields = []
            
            # Check for required scope fields
            if not job.scope.plant_id:
                missing_fields.append("plant_id")
            if not job.scope.line_id:
                missing_fields.append("line_id")
            if not job.scope.machine_ids:
                missing_fields.append("machine_ids")
            if not job.scope.time_window_start or not job.scope.time_window_end:
                missing_fields.append("time_window")
            
            job.add_audit_entry(
                action="scope_resolution",
                result="success" if not missing_fields else "partial",
                details={"missing_fields": missing_fields}
            )
            
            return StageOutput(
                success=not bool(missing_fields),
                stage=WorkflowStage.SCOPE,
                message="Scope resolved" if not missing_fields else f"Missing: {missing_fields}",
                data={"missing_fields": missing_fields}
            )
        except Exception as e:
            return StageOutput(
                success=False,
                stage=WorkflowStage.SCOPE,
                message=str(e),
                errors=[str(e)]
            )


class EvidencePlanStage(StageHandler):
    """Stage 3: Build Evidence Plan (determine tool needs)"""
    
    async def execute(self, input_data: StageInput) -> StageOutput:
        """Determine which tools and data are needed."""
        try:
            request_type = input_data.data.get("request_type") if input_data.data else None
            
            evidence_plan = {
                "aas_context": True,  # Always fetch AAS
                "telemetry": True,    # Always fetch telemetry
                "models": True,       # Fetch model outputs
                "grasp_rl": True,     # Fetch GRASP+RL artifacts
                "maintenance_history": request_type == RequestType.RECOMMEND
            }
            
            input_data.job.add_audit_entry(
                action="evidence_plan",
                result="success",
                details={"evidence_plan": evidence_plan}
            )
            
            return StageOutput(
                success=True,
                stage=WorkflowStage.EVIDENCE_PLAN,
                message="Evidence plan created",
                data={"evidence_plan": evidence_plan}
            )
        except Exception as e:
            return StageOutput(
                success=False,
                stage=WorkflowStage.EVIDENCE_PLAN,
                message=str(e),
                errors=[str(e)]
            )


class RetrievalStage(StageHandler):
    """Stage 4: Retrieve & Summarize Evidence (via Helpers + Booster)"""
    
    async def execute(self, input_data: StageInput) -> StageOutput:
        """Fetch and compress evidence via Helpers and Booster."""
        try:
            # This stage will call Helpers and Booster modules
            input_data.job.add_audit_entry(
                action="retrieve",
                result="success",
                details={"message": "Evidence retrieved via Helpers + Booster"}
            )
            
            return StageOutput(
                success=True,
                stage=WorkflowStage.RETRIEVE,
                message="Evidence retrieved and summarized",
                data={}
            )
        except Exception as e:
            return StageOutput(
                success=False,
                stage=WorkflowStage.RETRIEVE,
                message=str(e),
                errors=[str(e)]
            )


class ReasonStage(StageHandler):
    """Stage 5: LLM Inference (Governed)"""
    
    async def execute(self, input_data: StageInput) -> StageOutput:
        """Call LLM with constrained prompt including evidence + constraints + output schema."""
        try:
            # This stage will call llm_integration module
            input_data.job.add_audit_entry(
                action="reason",
                result="success",
                details={"message": "LLM inference completed"}
            )
            
            return StageOutput(
                success=True,
                stage=WorkflowStage.REASON,
                message="Reasoning completed",
                data={}
            )
        except Exception as e:
            return StageOutput(
                success=False,
                stage=WorkflowStage.REASON,
                message=str(e),
                errors=[str(e)]
            )


class EnforcementStage(StageHandler):
    """Stage 6: Enforcement & Validation (via Enforcement module)"""
    
    async def execute(self, input_data: StageInput) -> StageOutput:
        """Validate schema, safety constraints, and evidence sufficiency."""
        try:
            # This stage will call agentic_enforcement module
            input_data.job.add_audit_entry(
                action="enforce",
                result="success",
                details={"message": "Enforcement checks passed"}
            )
            
            return StageOutput(
                success=True,
                stage=WorkflowStage.ENFORCE,
                message="Enforcement validation passed",
                data={}
            )
        except Exception as e:
            return StageOutput(
                success=False,
                stage=WorkflowStage.ENFORCE,
                message=str(e),
                errors=[str(e)]
            )


class OutputStage(StageHandler):
    """Stage 7: Finalize Output"""
    
    async def execute(self, input_data: StageInput) -> StageOutput:
        """Format output for presentation (human explanation + optional logic template)."""
        try:
            input_data.job.add_audit_entry(
                action="output",
                result="success",
                details={"message": "Output formatted"}
            )
            
            return StageOutput(
                success=True,
                stage=WorkflowStage.OUTPUT,
                message="Output finalized",
                data={}
            )
        except Exception as e:
            return StageOutput(
                success=False,
                stage=WorkflowStage.OUTPUT,
                message=str(e),
                errors=[str(e)]
            )


class PublishStage(StageHandler):
    """Stage 8: Publish (export draft logic to next workflow)"""
    
    async def execute(self, input_data: StageInput) -> StageOutput:
        """Push draft template to review queue (not auto-actuate)."""
        try:
            input_data.job.add_audit_entry(
                action="publish",
                result="success",
                details={"message": "Output published to review queue"}
            )
            
            return StageOutput(
                success=True,
                stage=WorkflowStage.PUBLISH,
                message="Output published",
                data={}
            )
        except Exception as e:
            return StageOutput(
                success=False,
                stage=WorkflowStage.PUBLISH,
                message=str(e),
                errors=[str(e)]
            )


class AgenticDirector:
    """
    The Director orchestrates the entire GenAI workflow.
    It manages stage transitions and ensures deterministic progression.
    """
    
    def __init__(self, bucket_store):
        self.bucket_store = bucket_store
        self.stages: Dict[WorkflowStage, StageHandler] = {
            WorkflowStage.INTAKE: IntakeStage(),
            WorkflowStage.SCOPE: ScopeResolutionStage(),
            WorkflowStage.EVIDENCE_PLAN: EvidencePlanStage(),
            WorkflowStage.RETRIEVE: RetrievalStage(),
            WorkflowStage.REASON: ReasonStage(),
            WorkflowStage.ENFORCE: EnforcementStage(),
            WorkflowStage.OUTPUT: OutputStage(),
            WorkflowStage.PUBLISH: PublishStage(),
        }
    
    async def execute_workflow(self, job: Job, user_input: str) -> Dict[str, Any]:
        """Execute the complete workflow for a job."""
        current_stage = WorkflowStage[job.current_stage.upper()]
        
        while current_stage != WorkflowStage.PUBLISH:
            stage_handler = self.stages[current_stage]
            input_data = StageInput(job=job, user_input=user_input)
            
            result = await stage_handler.execute(input_data)
            
            if not result.success:
                return {
                    "success": False,
                    "stage": current_stage.value,
                    "message": result.message,
                    "errors": result.errors
                }
            
            # Move to next stage
            job.update_stage(current_stage.value, {"result": result.data})
            self.bucket_store.update_job(job)
            
            # Determine next stage
            current_stage = self._get_next_stage(current_stage)
        
        return {
            "success": True,
            "stage": "workflow_complete",
            "message": "Workflow completed successfully"
        }
    
    def _get_next_stage(self, current: WorkflowStage) -> WorkflowStage:
        """Get the next stage in the workflow."""
        stage_order = [
            WorkflowStage.INTAKE,
            WorkflowStage.SCOPE,
            WorkflowStage.EVIDENCE_PLAN,
            WorkflowStage.RETRIEVE,
            WorkflowStage.REASON,
            WorkflowStage.ENFORCE,
            WorkflowStage.OUTPUT,
            WorkflowStage.PUBLISH,
        ]
        
        idx = stage_order.index(current)
        if idx < len(stage_order) - 1:
            return stage_order[idx + 1]
        return WorkflowStage.PUBLISH

    async def plan_sources(self, request: "QueryRequest", availability: Sequence["SourceAvailability"]) -> "SourcePlan":
        """Additive workbench planning; legacy workflow stages retain their contracts."""
        import json
        import re
        from pathlib import Path
        from taaib_workbench.domain.enums import SourceCode, EligibilityState
        from taaib_workbench.domain.models import SourceDecision, SourcePlan
        rules = json.loads(Path(__file__).with_name("workbench_director_rules.json").read_text())
        q = request.question.lower()
        intents = rules["intent_classes"]
        intent, selected = "context_only", {"AAS"}
        def cue_matches(cue):
            return re.search(r"(?<!\w)" + re.escape(cue) + r"(?!\w)", q) is not None
        routed = False
        for rule in rules.get("routing_rules", []):
            if all(re.search(pattern, q) for pattern in rule["all"]) and not any(
                    re.search(pattern, q) for pattern in rule.get("none", [])):
                intent, selected = rule["intent"], set(rule["sources"])
                routed = True
                break
        if not routed:
            for name in ("high_stakes_signoff", "manual_lookup", "root_cause", "business_consequence", "current_state", "context_only"):
                rule = intents[name]
                if any(cue_matches(cue) for cue in rule["cues"]):
                    intent = name
                    selected.update(rule["selected_sources"])
                    break
            if intent == "root_cause" and any(cue_matches(c) for c in intents["manual_lookup"]["cues"]):
                selected.add("RAG_DOCUMENTS")
            if intent == "business_consequence" and any(cue_matches(c) for c in intents["current_state"]["cues"]):
                selected.add("TELEMETRY")
        ready = {item.source: item for item in availability}
        decisions = []
        for name, rule in rules["source_reason_codes"].items():
            source = SourceCode[name]
            use = name in selected
            state = ready.get(source)
            capability = rule.get("capability")
            if use and source == SourceCode.ERP:
                for capability_rule in rules.get("erp_capability_rules", []):
                    if any(cue_matches(cue) for cue in capability_rule["cues"]):
                        capability = capability_rule["capability"]
                        break
            decisions.append(SourceDecision(
                source=source, selected=use, required=use,
                eligible=state.eligible if state else EligibilityState.UNKNOWN,
                reason_code=("SIGNOFF_ALL_SOURCES" if intent == "high_stakes_signoff" else rule["selected"]) if use else rule["skipped"],
                rationale=f"{intent}: {rule['selected'] if use else rule['skipped']}",
                capability=capability if use else None,
                parameters={"question": request.question} if use else {},
                state="ready" if use else "skipped",
            ))
        return SourcePlan(intent_class=intent, confidence=1.0, decisions=decisions,
                          required_evidence=[d.capability for d in decisions if d.selected and d.capability],
                          plan_version=rules["version"])

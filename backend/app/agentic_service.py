"""
agentic_service.py - Orchestrates the 7-module Agentic Framework

Coordinates Buckets, Director, Booster, Enforcement, Helpers, Utils, and StoryGame
to process user requests and produce governed GenAI outputs.
"""

from typing import Dict, Any, Optional, List, Tuple
from datetime import datetime
import json
import asyncio
import requests
import re

from .rag.agentic_buckets import Job, JobScope, Evidence, InMemoryBucketStore
from .rag.agentic_director import AgenticDirector, RequestType, WorkflowStage
from .rag.agentic_booster import (
    PromptPackageBuilder,
    TelemetryCompressor,
    AASSlicingEngine,
    GRASPRLIntegrator,
    ConstraintBuilder,
)
from .rag.agentic_enforcement import AgenticEnforcement, ComplianceLevel
from .rag.agentic_helpers import HelpersRegistry
from .rag.agentic_storygame import AgenticStoryGame, ClarificationStrategy
from .rag.output_contracts import (
    ExplainOutput,
    RecommendOutput,
    DraftLogicOutput,
    OutputType,
    OutputContractRegistry,
    SensorTrigger,
    ActuatorAction,
)
from dataclasses import asdict
from .rag.agentic_storygame import GROUNDED_ANSWER_PROMPT_VERSION, GROUNDED_ANSWER_SYSTEM_MESSAGE
import os
from .rag.agentic_helpers_utils import AgenticHelpersUtils

# LLM API Configuration
LLM_API_URL = os.getenv("LLM_API_URL", "https://llm-api.tiemac.com/v1/chat/completions")
# Texts the LLM proxy returns with HTTP 200 when the model call failed, or when it has no
# model configured and echoes the prompt back.
_LLM_PROXY_FAILURE_PREFIXES = (
    "Error calling LLM:", "Error: empty choices:", "Error: no message.content:",
    "Error: install requests on Spark workers", "Echo: system:", "Echo: user:",
)


class LLMProxyError(RuntimeError):
    """The LLM proxy answered, but with a failure instead of model output."""
LLM_API_TOKEN = os.getenv("LLM_API_TOKEN", "")

# Broad operator questions are allowed for demo/operator usability. Set this
# back to True if the narrow manufacturing-topic gate is needed later.
ENABLE_GENAI_TOPIC_RESTRICTION = False


class AgenticService:
    """
    Service that orchestrates the complete 7-module agentic framework.
    
    Manages the lifecycle of GenAI requests from intake through publication.
    """
    
    def __init__(self):
        # Module 1: Buckets (state store)
        self.bucket_store = InMemoryBucketStore()
        
        # Module 2: Director (orchestrator)
        self.director = AgenticDirector(self.bucket_store)
        
        # Module 3: Booster (context builder) - initialized per request
        # Module 4: Enforcement (gatekeeper)
        self.enforcement = AgenticEnforcement()
        
        # Module 5: Helpers (tool layer)
        self.helpers = HelpersRegistry()
        
        # Module 6: Utils (utilities)
        self.utils = AgenticHelpersUtils()
        
        # Module 7: StoryGame (conversation UX)
        self.storygame = AgenticStoryGame(
            bucket_store=self.bucket_store,
            strategy=ClarificationStrategy.MINIMAL
        )

    @staticmethod
    def _parse_time_window(value: Optional[str]) -> datetime:
        """Parse ISO timestamps safely, accepting trailing Z and malformed input."""
        if not value:
            return datetime.utcnow()
        normalized = value.strip().replace("Z", "+00:00")
        try:
            return datetime.fromisoformat(normalized)
        except ValueError:
            return datetime.utcnow()

    @staticmethod
    def _coerce_text(value: Any, default: str = "") -> str:
        """Convert mixed value types to a readable string."""
        if isinstance(value, str):
            text = value.strip()
            return text if text else default
        if value is None:
            return default
        if isinstance(value, (int, float, bool)):
            return str(value)
        try:
            return json.dumps(value)
        except TypeError:
            return str(value)

    @staticmethod
    def _prompt_json(value: Any) -> str:
        """Serialize prompt context safely for the LLM request body."""
        try:
            return json.dumps(value, indent=2, default=str)
        except TypeError:
            return json.dumps(str(value))

    @staticmethod
    def _format_audit_trail(job: Job) -> List[Dict[str, str]]:
        """Normalize audit trail entries for API response."""
        return [
            {
                "timestamp": entry.get("timestamp", ""),
                "action": entry.get("action", ""),
                "result": entry.get("result", ""),
            }
            for entry in job.audit_trail
        ]

    @staticmethod
    def _normalize_aas_for_slicing(aas_context: Optional[Dict[str, Any]], machine_ids: List[str]) -> Dict[str, Any]:
        """Convert incoming AAS context shape into slicer-friendly keyed form."""
        if not aas_context:
            return {}

        normalized: Dict[str, Any] = {}
        zone_status = aas_context.get("zone_status") if isinstance(aas_context, dict) else None
        status_by_id: Dict[str, Any] = {}
        if isinstance(zone_status, list):
            for row in zone_status:
                if isinstance(row, dict):
                    zid = str(row.get("id", "")).strip()
                    if zid:
                        status_by_id[zid] = row.get("status")

        for machine_id in machine_ids:
            key = str(machine_id)
            candidate = aas_context.get(key) if isinstance(aas_context, dict) else None
            if isinstance(candidate, dict):
                normalized[key] = candidate
                continue
            normalized[key] = {
                "name": f"Asset {key}",
                "type": "machine",
                "properties": {
                    "status": status_by_id.get(key, "unknown"),
                },
                "allowed_actuations": [],
                "constraints": {},
            }

        return normalized

    @staticmethod
    def _build_asset_constraints(aas_slices: List[Any]) -> Dict[str, Any]:
        """Build asset constraint map from AAS slices."""
        constraints: Dict[str, Any] = {}
        for asset in aas_slices:
            if getattr(asset, "constraints", None):
                constraints[asset.asset_id] = asset.constraints
        return constraints

    @staticmethod
    def _build_allowed_actuations(aas_slices: List[Any]) -> Dict[str, Any]:
        """Build allowed actuator map for safety enforcement."""
        allowed: Dict[str, Any] = {}
        for asset in aas_slices:
            raw = getattr(asset, "allowed_actuations", None)
            if isinstance(raw, dict):
                allowed.update(raw)
            elif isinstance(raw, list):
                for name in raw:
                    if isinstance(name, str) and name.strip():
                        allowed[name.strip()] = {"min": None, "max": None}
        if not allowed:
            # Conservative defaults used only when AAS did not provide explicit actuator limits.
            allowed = {
                "feed_rate": {"min": -20.0, "max": 20.0},
                "mixer_rpm": {"min": 0.0, "max": 100.0},
                "valve_position": {"min": 0.0, "max": 100.0},
            }
        return allowed

    def _structured_refusal(
        self,
        job: Optional[Job],
        stage: str,
        message: str,
        missing_items: Optional[List[str]] = None,
        report: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Create structured refusal payload required by governance workflow."""
        refusal_output = {
            "output_type": "refusal",
            "stage": stage,
            "message": message,
            "missing_items": missing_items or [],
            "enforcement_report": report or {},
        }
        return {
            "success": False,
            "output": refusal_output,
            "job_id": job.job_id if job else None,
            "error": message,
            "audit_trail": self._format_audit_trail(job) if job else [],
        }

    @staticmethod
    def _is_relevant_manufacturing_question(question: str) -> bool:
        text = (question or "").strip().lower()
        if not text:
            return False
        direct_phrases = [
            "oee",
            "overall equipment effectiveness",
            "throughput",
            "production rate",
            "line rate",
            "anomaly",
            "forecast",
            "predictive maintenance",
            "maintenance",
            "rul",
            "quality",
            "defect",
            "scrap",
            "yield",
            "regime",
            "telemetry",
            "sensor",
            "energy",
            "power",
            "safety",
            "constraint",
            "interlock",
            "machine",
            "asset",
            "process area",
            "line",
            "zone",
            "bp",
            "ambp",
            "sku",
            "recipe",
            "downtime",
            "uptime",
        ]
        if any(phrase in text for phrase in direct_phrases):
            return True

        words = set(re.findall(r"[a-z0-9_]+", text))
        manufacturing_words = {
            "plant", "operation", "operations", "factory", "vcpps", "equipment", "process",
            "machine", "asset", "zone", "line", "model", "models", "telemetry", "sensor",
            "quality", "maintenance", "forecast", "anomaly", "energy", "constraint",
        }
        return len(words.intersection(manufacturing_words)) >= 2

    @staticmethod
    def _is_specific_operational_question(question: str) -> bool:
        text = (question or "").strip().lower()
        if not text:
            return False
        broad_only = [
            "explain everything", "tell me everything", "summarize everything", "any updates",
            "how is it going", "what is going on", "status", "give details",
        ]
        if any(p in text for p in broad_only):
            return False
        topic_markers = [
            "oee", "throughput", "anomaly", "forecast", "maintenance", "quality", "energy",
            "regime", "downtime", "uptime", "safety", "sensor", "telemetry",
        ]
        has_topic = any(t in text for t in topic_markers)
        has_constraint = bool(re.search(r"\b(last|past|between|window|shift|line|zone|machine|asset|sku)\b", text))
        return has_topic and (has_constraint or len(text.split()) >= 5)

    @staticmethod
    def _has_sufficient_hitl_scope(scope_context: Optional[Dict[str, Any]]) -> bool:
        if not isinstance(scope_context, dict):
            return False
        process_area = str(scope_context.get("process_area", "")).strip()
        goal = str(scope_context.get("goal", "")).strip()
        time_window = scope_context.get("time_window")
        has_time_window = isinstance(time_window, dict) and bool(
            str(time_window.get("start", "")).strip() and str(time_window.get("end", "")).strip()
        )
        return bool(process_area and goal and has_time_window)

    def _run_enforcement(
        self,
        job: Job,
        output: Dict[str, Any],
        output_type: OutputType,
        request_type: str,
        allowed_actuations: Optional[Dict[str, Any]] = None,
        policy_limits: Optional[Dict[str, Any]] = None,
        constraints: Optional[Dict[str, Any]] = None,
    ) -> Tuple[bool, Dict[str, Any], List[str]]:
        """Run full enforcement suite and return status, report, and missing items."""
        evidence = {
            "aas": job.evidence.aas_references,
            "telemetry": job.evidence.telemetry_summary,
            "models": job.evidence.model_outputs,
            "grasp_rl": job.evidence.grasp_rl_artifacts,
            "constraints": constraints or {},
        }
        job_context = {
            "user_tenant": job.scope.tenant_id,
            "job_tenant": job.scope.tenant_id,
            "user_role": job.scope.role,
            "evidence": evidence,
            "allowed_actuations": allowed_actuations or {},
            "policy_limits": policy_limits or {},
        }
        if "saved_telemetry_ids" in job.scope.constraints:
            job_context["permitted_evidence_ids"] = job.scope.constraints["saved_telemetry_ids"]

        schema = OutputContractRegistry.get_schema(output_type)
        all_pass, results = self.enforcement.validate_output(
            output=output,
            job_context=job_context,
            schema=schema,
            request_type=request_type,
        )
        report = self.enforcement.generate_enforcement_report(results)

        missing_items: List[str] = []
        for failed in report.get("failed_checks", []):
            details = failed.get("details") or {}
            missing_items.extend(details.get("missing_fields", []))
            missing_items.extend(details.get("missing_evidence", []))

        unique_missing = []
        for item in missing_items:
            text = self._coerce_text(item, "")
            if text and text not in unique_missing:
                unique_missing.append(text)

        return all_pass, report, unique_missing

    def _normalize_likely_causes(self, raw_causes: Any) -> List[str]:
        """Normalize likely causes into clean strings and filter known hallucination patterns."""
        if not isinstance(raw_causes, list):
            return []

        blocked_fragments = (
            "unsupported command",
            "not recognized command",
            "malformed input",
            "unhandled error",
        )
        normalized: List[str] = []

        for cause in raw_causes:
            text = ""
            if isinstance(cause, str):
                text = cause.strip()
            elif isinstance(cause, dict):
                title = self._coerce_text(cause.get("title"), "")
                reason = self._coerce_text(cause.get("cause") or cause.get("description") or cause.get("reason"), "")
                if title and reason:
                    text = f"{title}: {reason}"
                else:
                    text = title or reason

            if not text:
                continue

            lower = text.lower()
            if any(fragment in lower for fragment in blocked_fragments):
                continue

            if text not in normalized:
                normalized.append(text)

        return normalized

    @staticmethod
    def _merge_unique(items: List[str], extras: List[str], limit: int = 5) -> List[str]:
        """Merge cause/check lists while preserving order and uniqueness."""
        merged: List[str] = []
        for value in items + extras:
            if value and value not in merged:
                merged.append(value)
            if len(merged) >= limit:
                break
        return merged

    @staticmethod
    def _dedupe_text(items: List[str], limit: int) -> List[str]:
        """Return concise unique text items for operator-facing lists."""
        seen = set()
        out: List[str] = []
        for item in items:
            text = re.sub(r"\s+", " ", str(item or "").strip())
            if not text:
                continue
            key = text.lower().rstrip(".")
            if key in seen:
                continue
            seen.add(key)
            out.append(text)
            if len(out) >= limit:
                break
        return out

    @staticmethod
    def _is_greeting_question(question: str) -> bool:
        text = (question or "").strip().lower()
        return text in {"hi", "hello", "hey", "good morning", "good afternoon", "good evening"}

    @staticmethod
    def _is_help_question(question: str) -> bool:
        text = re.sub(r"[^\w\s]", "", (question or "").strip().lower()).strip()
        return text in {"help", "what can you help with", "what can you do", "what do you do"}

    @staticmethod
    def _is_process_improvement_question(question: str) -> bool:
        text = (question or "").strip().lower()
        return any(
            phrase in text
            for phrase in (
                "improve the process",
                "improve process",
                "make the process better",
                "process improvement",
                "optimize the process",
            )
        )

    @staticmethod
    def _is_next_step_question(question: str) -> bool:
        text = (question or "").strip().lower()
        return any(
            phrase in text
            for phrase in (
                "what should we do next",
                "what should i do next",
                "what should we check next",
                "what should i check first",
                "what to check next",
                "check next",
            )
        )

    def _operatorize_text(self, text: Any) -> str:
        """Translate technical terms into plant-floor language."""
        value = self._coerce_text(text, "")
        if not value:
            return ""

        replacements = [
            (r"\bDEGRADED\b", "needs attention"),
            (r"\bdegraded\b", "running below normal"),
            (r"\bresidual\b", "gap from expected output"),
            (r"\banomaly score(?: is)? (?:above|exceeds|>=).*?threshold\b", "unusual behavior was detected"),
            (r"\banomaly score\b", "unusual behavior indicator"),
            (r"\bthreshold\b", "limit"),
            (r"\bregime segmentation\b", "operating-condition grouping"),
            (r"\bregime\b", "operating condition"),
            (r"\bGRASP/RL artifacts?\b", "optimization details"),
            (r"\bGRASP\b", "optimization details"),
            (r"\bRL\b", "optimization details"),
            (r"\bpolicy candidates?\b", "possible actions"),
            (r"\bfeature importance\b", "main factors"),
            (r"\bBP/AMBP\b", "behavior profiles"),
        ]
        for pattern, replacement in replacements:
            value = re.sub(pattern, replacement, value, flags=re.IGNORECASE)
        value = re.sub(r"\s+", " ", value).strip()
        return value

    @staticmethod
    def _format_confidence_line(confidence: Any) -> str:
        try:
            raw = float(confidence)
        except (TypeError, ValueError):
            raw = 0.6
        pct = raw * 100 if raw <= 1 else raw
        pct = max(0, min(100, round(pct)))
        if pct >= 75:
            note = "enough to investigate, but still requires operator confirmation."
        elif pct >= 50:
            note = "useful starting point, but more evidence may be needed."
        else:
            note = "limited evidence, so treat this as a first check only."
        return f"Confidence: {pct}% - {note}"

    def _operator_evidence_lines(
        self,
        telemetry_data: Optional[Dict[str, Any]],
        model_outputs: Optional[Dict[str, Any]],
        raw_output: Dict[str, Any],
    ) -> List[str]:
        lines: List[str] = []
        actual = telemetry_data.get("actual_value") if isinstance(telemetry_data, dict) else None
        expected = telemetry_data.get("predicted_value") if isinstance(telemetry_data, dict) else None
        if actual is not None and expected is not None:
            try:
                actual_f = float(actual)
                expected_f = float(expected)
                if expected_f > 0 and actual_f < expected_f:
                    ratio = round((actual_f / expected_f) * 100)
                    lines.append(f"Throughput was about {ratio}% of the expected level.")
                else:
                    lines.append("Throughput was compared with the expected level.")
            except (TypeError, ValueError):
                lines.append("Throughput was compared with the expected level.")

        anomaly_detected = model_outputs.get("anomaly_detected") if isinstance(model_outputs, dict) else None
        if anomaly_detected is True:
            lines.append("The system detected unusual behavior in this window.")
        elif anomaly_detected is False:
            lines.append("The system did not confirm unusual behavior in this window.")

        when = raw_output.get("when") if isinstance(raw_output.get("when"), dict) else {}
        if when.get("start") or when.get("end"):
            lines.append("The selected time window was used for the analysis.")

        if len(lines) < 2:
            summary = raw_output.get("evidence_summary") if isinstance(raw_output.get("evidence_summary"), dict) else {}
            for key in ("telemetry_patterns", "model_outputs"):
                text = self._operatorize_text(summary.get(key))
                lower = text.lower()
                if text and not lower.startswith("no ") and text not in lines:
                    lines.append(text)

        return self._dedupe_text(lines or ["Based on the available plant data."], limit=3)

    def _build_conversation_output(
        self,
        question: str,
        machine_ids: List[str],
        time_window_start: str,
        time_window_end: str,
        telemetry_data: Optional[Dict[str, Any]],
        model_outputs: Optional[Dict[str, Any]],
    ) -> Optional[Dict[str, Any]]:
        """Handle harmless conversational/broad prompts without forcing a diagnostic route."""
        if self._is_greeting_question(question):
            short = (
                "Hi - I can help explain what is happening in the plant, why output changed, "
                "what to check next, or what actions need approval."
            )
            means = "Try asking: 'Why did throughput drop?' or 'What should I check first?'"
            checks = [
                "Ask what changed in throughput, quality, downtime, or maintenance risk.",
                "Ask what to check first for the selected line or process area.",
                "Ask for actions that need review before changes are made.",
            ]
        elif self._is_help_question(question):
            short = "I can help with plant operations, maintenance, quality, throughput, forecasting, and recommended actions."
            means = "Tell me which line, process area, or time window you want to look at."
            checks = [
                "Ask why output changed.",
                "Ask which area needs attention first.",
                "Ask what checks are safest before making adjustments.",
            ]
        elif self._is_process_improvement_question(question):
            short = (
                "To improve the process, start with the biggest current constraint: throughput, "
                "downtime, quality, or maintenance risk."
            )
            means = (
                "Based on the current dashboard context, I can help check which one is limiting "
                "the line first before recommending changes."
            )
            checks = [
                "Find the process area with the lowest output or most alerts.",
                "Compare the current SKU with the last stable run.",
                "Check recent maintenance, setpoint, recipe, or operator changes.",
                "Review quality and downtime before increasing speed.",
            ]
        elif self._is_next_step_question(question):
            short = "Start with safe checks before changing any line settings."
            means = "The assistant can point to likely issues, but any process change still needs review and approval."
            checks = [
                "Check the affected machines for jams, stoppages, or slow cycling.",
                "Compare this run with the last stable run for the same SKU.",
                "Look for recent maintenance, setpoint, material, or operator changes.",
                "Confirm quality is stable before increasing speed.",
            ]
        else:
            return None

        output = {
            "output_type": "explain",
            "what_happened": short,
            "where": machine_ids or [],
            "when": {"start": time_window_start, "end": time_window_end},
            "evidence_summary": {
                "telemetry_patterns": "Based on the available plant data.",
                "model_outputs": "No exact cause is confirmed yet.",
                "grasp_insights": "Technical optimization details are hidden from the main answer.",
            },
            "likely_causes": [],
            "confidence": 0.7,
            "assumptions": ["This response is guidance only and does not apply changes to equipment."],
            "next_checks": checks,
            "question": question,
        }
        return self._format_operator_explain_output(
            raw_output=output,
            question=question,
            telemetry_data=telemetry_data,
            model_outputs=model_outputs,
        )

    def _format_operator_explain_output(
        self,
        raw_output: Dict[str, Any],
        question: str,
        telemetry_data: Optional[Dict[str, Any]],
        model_outputs: Optional[Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Attach an operator-first summary while preserving raw details for drill-down."""
        technical_details = dict(raw_output)
        formatted = dict(raw_output)
        lower_q = (question or "").lower()

        actual = telemetry_data.get("actual_value") if isinstance(telemetry_data, dict) else None
        expected = telemetry_data.get("predicted_value") if isinstance(telemetry_data, dict) else None
        anomaly_detected = model_outputs.get("anomaly_detected") if isinstance(model_outputs, dict) else None
        diagnostic = any(word in lower_q for word in ("why", "drop", "throughput", "anomaly", "what happened"))

        if diagnostic and actual is not None and expected is not None:
            try:
                if float(actual) < float(expected):
                    short_answer = (
                        "Throughput dropped because the selected line is producing less than expected "
                        "for this time window."
                    )
                else:
                    short_answer = "Throughput was checked against the expected level for this time window."
            except (TypeError, ValueError):
                short_answer = self._operatorize_text(raw_output.get("what_happened"))
        else:
            short_answer = self._operatorize_text(raw_output.get("what_happened"))

        if diagnostic and anomaly_detected is True and "unusual behavior" not in short_answer.lower():
            short_answer += " The system also detected unusual behavior, so this should be checked before increasing speed."

        if not short_answer:
            short_answer = "Based on the available plant data, I can help narrow this down with a few safe checks."

        if self._is_greeting_question(question) or self._is_help_question(question):
            raw_summary = raw_output.get("evidence_summary") if isinstance(raw_output.get("evidence_summary"), dict) else {}
            what_this_means = self._operatorize_text(raw_summary.get("model_outputs", ""))
        elif self._is_process_improvement_question(question):
            what_this_means = (
                "The best improvement path is to identify the current bottleneck first, then make small, reviewed changes."
            )
        elif self._is_next_step_question(question):
            what_this_means = (
                "These checks help confirm the problem before anyone changes speed, setpoints, or control logic."
            )
        else:
            what_this_means = (
                "The line is not keeping up with its expected output. This may point to a machine slowdown, "
                "setup issue, material flow issue, or maintenance problem."
                if diagnostic
                else "I do not have enough evidence to confirm the exact cause yet."
            )

        raw_checks = raw_output.get("next_checks") if isinstance(raw_output.get("next_checks"), list) else []
        default_checks = [
            "Check the machines in the affected area for jams, stoppages, or slow cycling.",
            "Compare this SKU with the last stable run.",
            "Look for recent maintenance, setpoint, material, or operator changes.",
            "Check whether the same drop appears in nearby process areas.",
        ]
        next_checks = self._dedupe_text(
            [self._operatorize_text(item) for item in raw_checks] + default_checks,
            limit=5,
        )

        causes = self._dedupe_text(
            [self._operatorize_text(item) for item in raw_output.get("likely_causes", []) if item],
            limit=3,
        )
        evidence_used = self._operator_evidence_lines(telemetry_data, model_outputs, raw_output)
        confidence_line = self._format_confidence_line(raw_output.get("confidence"))

        operator_summary = {
            "short_answer": short_answer,
            "what_this_means": what_this_means,
            "what_to_check_next": next_checks[:5],
            "evidence_used": evidence_used,
            "confidence": confidence_line,
            "likely_causes": causes,
            "time_window": raw_output.get("when") or {},
            "technical_details": technical_details,
        }

        formatted["operator_summary"] = operator_summary
        formatted["plain_language_summary"] = short_answer
        formatted["what_happened"] = short_answer
        formatted["likely_causes"] = causes
        formatted["next_checks"] = next_checks[:5]
        formatted["evidence_summary"] = {
            "telemetry_patterns": evidence_used[0] if evidence_used else "Based on the available plant data.",
            "model_outputs": evidence_used[1] if len(evidence_used) > 1 else "No exact cause is confirmed yet.",
            "grasp_insights": "Technical optimization details are available in Technical details.",
        }
        formatted["technical_details"] = technical_details
        return formatted

    def _build_evidence_summary(
        self,
        telemetry_data: Optional[Dict[str, Any]],
        model_outputs: Optional[Dict[str, Any]],
        grasp_insights: Optional[Dict[str, Any]],
    ) -> Dict[str, str]:
        """Build concise evidence summary lines from known context."""
        telemetry_parts: List[str] = []
        if telemetry_data:
            actual = telemetry_data.get("actual_value")
            predicted = telemetry_data.get("predicted_value")
            residual = telemetry_data.get("residual")
            anomaly_score = telemetry_data.get("anomaly_score")
            threshold = telemetry_data.get("threshold")
            timestamp = telemetry_data.get("timestamp")

            if actual is not None and predicted is not None:
                telemetry_parts.append(f"Throughput trend: actual {actual} vs expected {predicted}")
            if residual is not None:
                telemetry_parts.append(f"residual {residual}")
            if anomaly_score is not None:
                if threshold is not None:
                    try:
                        state = "above" if float(anomaly_score) >= float(threshold) else "below"
                    except (TypeError, ValueError):
                        state = "compared to"
                    telemetry_parts.append(f"anomaly score {anomaly_score} is {state} threshold {threshold}")
                else:
                    telemetry_parts.append(f"anomaly score {anomaly_score}")
            if timestamp:
                telemetry_parts.append(f"sample timestamp {timestamp}")

        model_parts: List[str] = []
        if model_outputs:
            anomaly_detected = model_outputs.get("anomaly_detected")
            anomaly_regime = model_outputs.get("anomaly_regime")
            if anomaly_detected is not None:
                model_parts.append("model anomaly flag is active" if anomaly_detected else "model anomaly flag is not active")
            if anomaly_regime:
                model_parts.append(f"operating regime is {anomaly_regime}")

            maintenance_health = model_outputs.get("maintenance_health")
            if isinstance(maintenance_health, list):
                low_health = []
                for row in maintenance_health:
                    if isinstance(row, dict):
                        asset = self._coerce_text(row.get("asset"), "")
                        health = row.get("health")
                        try:
                            health_val = float(health)
                        except (TypeError, ValueError):
                            continue
                        if asset and health_val < 0.75:
                            low_health.append(f"{asset} ({health_val:.2f})")
                if low_health:
                    model_parts.append("low maintenance-health assets: " + ", ".join(low_health[:3]))

        grasp_parts: List[str] = []
        if grasp_insights:
            top_keys = list(grasp_insights.keys())[:3]
            if top_keys:
                grasp_parts.append(f"available artifacts: {', '.join(top_keys)}")

        return {
            "telemetry_patterns": ". ".join(telemetry_parts) + "." if telemetry_parts else "No telemetry patterns were available in request context.",
            "model_outputs": ". ".join(model_parts) + "." if model_parts else "No model outputs were provided in request context.",
            "grasp_insights": ". ".join(grasp_parts) + "." if grasp_parts else "No GRASP/RL artifacts were provided in request context.",
        }

    def _build_explain_fallback(
        self,
        question: str,
        machine_ids: List[str],
        time_window_start: str,
        time_window_end: str,
        telemetry_data: Optional[Dict[str, Any]],
        model_outputs: Optional[Dict[str, Any]],
        grasp_insights: Optional[Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Generate deterministic explain output when LLM output is malformed or low quality."""
        evidence_summary = self._build_evidence_summary(telemetry_data, model_outputs, grasp_insights)

        likely_causes: List[str] = []
        lower_question = question.lower()
        health_or_status_question = any(token in lower_question for token in ["health", "machine", "status", "looking so far"])
        throughput_question = "throughput" in lower_question

        actual = telemetry_data.get("actual_value") if telemetry_data else None
        predicted = telemetry_data.get("predicted_value") if telemetry_data else None
        residual = telemetry_data.get("residual") if telemetry_data else None
        anomaly_score = telemetry_data.get("anomaly_score") if telemetry_data else None
        threshold = telemetry_data.get("threshold") if telemetry_data else None
        telemetry_timestamp = telemetry_data.get("timestamp") if telemetry_data else None
        telemetry_outside_window = False

        if telemetry_timestamp:
            timestamp_dt = self._parse_time_window(str(telemetry_timestamp))
            start_dt = self._parse_time_window(time_window_start)
            end_dt = self._parse_time_window(time_window_end)
            telemetry_outside_window = timestamp_dt < start_dt or timestamp_dt > end_dt

        if actual is not None and predicted is not None:
            try:
                if throughput_question and float(actual) < float(predicted):
                    likely_causes.append(
                        f"Observed throughput ({actual}) is below expected output ({predicted}) in the selected window."
                    )
            except (TypeError, ValueError):
                pass

        if residual is not None and throughput_question:
            try:
                if float(residual) < 0:
                    likely_causes.append("Negative residual indicates under-performance versus the baseline forecast.")
            except (TypeError, ValueError):
                pass

        if anomaly_score is not None and threshold is not None and throughput_question:
            try:
                if float(anomaly_score) >= float(threshold):
                    likely_causes.append("Anomaly score exceeds configured threshold, suggesting an abnormal operating regime.")
            except (TypeError, ValueError):
                pass

        if model_outputs and model_outputs.get("anomaly_detected") is True and throughput_question:
            likely_causes.append("The anomaly model flagged this period as abnormal.")

        if telemetry_outside_window:
            likely_causes.append("Telemetry sample timestamp falls outside the requested analysis window, so data-window alignment should be verified.")

        maintenance_health = model_outputs.get("maintenance_health") if isinstance(model_outputs, dict) else None
        low_health_assets: List[str] = []
        if isinstance(maintenance_health, list):
            for item in maintenance_health:
                if isinstance(item, dict):
                    asset = self._coerce_text(item.get("asset"), "")
                    health = item.get("health")
                    try:
                        health_val = float(health)
                    except (TypeError, ValueError):
                        continue
                    if asset and health_val < 0.75:
                        low_health_assets.append(f"{asset} ({health_val:.2f})")
            if low_health_assets:
                likely_causes.append(
                    "Maintenance health indicates potential degradation on: " + ", ".join(low_health_assets[:3]) + "."
                )

        if not likely_causes:
            if health_or_status_question:
                likely_causes.append("No critical degradation signals were found in the provided maintenance-health indicators.")
            else:
                likely_causes.append("Available telemetry indicates a throughput deviation, but no single root cause is conclusive yet.")

        evidence_sources = int(bool(telemetry_data)) + int(bool(model_outputs)) + int(bool(grasp_insights))
        confidence = 0.45 + (0.12 * evidence_sources)
        if telemetry_outside_window:
            confidence -= 0.10
        confidence = max(0.35, min(confidence, 0.82))

        assumptions = [
            "Analysis is grounded only in the telemetry/model context supplied with the request.",
            "No external incident logs were used unless explicitly provided.",
        ]
        if telemetry_outside_window:
            assumptions.append("Telemetry timestamp appears outside the selected time window and may not represent the exact queried interval.")

        what_happened = "Operational status was assessed using the provided telemetry and model context."
        if health_or_status_question:
            if low_health_assets:
                what_happened = (
                    "Machine health is mostly stable, with degradation signals on "
                    + ", ".join(low_health_assets[:3])
                    + "."
                )
            else:
                what_happened = "Machine health appears stable across the selected assets based on current maintenance indicators."
        elif actual is not None and predicted is not None and residual is not None:
            what_happened = (
                f"Throughput is below expected output in the selected window (actual={actual}, predicted={predicted}, residual={residual})."
            )

        return {
            "output_type": "explain",
            "what_happened": what_happened,
            "where": machine_ids or [],
            "when": {
                "start": time_window_start,
                "end": time_window_end,
            },
            "evidence_summary": evidence_summary,
            "likely_causes": likely_causes,
            "confidence": round(confidence, 2),
            "assumptions": assumptions,
            "next_checks": [
                "Compare current throughput against the previous stable window for the same SKU.",
                "Inspect machine-level telemetry around the start of the detected deviation.",
                "Correlate the anomaly regime with maintenance and setpoint changes.",
            ],
            "question": question,
        }

    def _build_explain_fallback_with_question_context(
        self,
        question: str,
        machine_ids: List[str],
        time_window_start: str,
        time_window_end: str,
        telemetry_data: Optional[Dict[str, Any]],
        model_outputs: Optional[Dict[str, Any]],
        grasp_insights: Optional[Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Build a comprehensive question-aware fallback covering all manufacturing question
        categories defined in the Development Guide (Section 1.2, 1.5.2, 1.5.5, 1.5.7):
          explain / recommend / compare / summarize / validate
        Topics: throughput, anomaly, OEE, quality, maintenance, forecasting, energy,
        regime, safety, process areas, sensors, actuators, BP/AMBP, root cause, etc.
        """
        base = self._build_explain_fallback(
            question=question,
            machine_ids=machine_ids,
            time_window_start=time_window_start,
            time_window_end=time_window_end,
            telemetry_data=telemetry_data,
            model_outputs=model_outputs,
            grasp_insights=grasp_insights,
        )

        lower_q = question.lower()
        actual = telemetry_data.get("actual_value") if telemetry_data else None
        predicted = telemetry_data.get("predicted_value") if telemetry_data else None
        residual = telemetry_data.get("residual") if telemetry_data else None
        anomaly_score = telemetry_data.get("anomaly_score") if telemetry_data else None
        threshold = telemetry_data.get("threshold") if telemetry_data else None
        timestamp = telemetry_data.get("timestamp") if telemetry_data else None
        anomaly_detected = model_outputs.get("anomaly_detected") if isinstance(model_outputs, dict) else None
        anomaly_regime = model_outputs.get("anomaly_regime") if isinstance(model_outputs, dict) else None
        maintenance_health = model_outputs.get("maintenance_health") if isinstance(model_outputs, dict) else None

        def _anomaly_str() -> str:
            if anomaly_score is None:
                return "No anomaly score available."
            msg = f"Anomaly score is {anomaly_score}"
            if threshold is not None:
                try:
                    rel = "above" if float(anomaly_score) >= float(threshold) else "below"
                except (TypeError, ValueError):
                    rel = "vs"
                msg += f" ({rel} threshold {threshold})"
            return msg + "."

        def _throughput_str() -> str:
            if actual is not None and predicted is not None:
                return f"Actual throughput {actual} vs expected {predicted} (residual {residual})."
            return "Throughput data is not available in the current evidence window."

        def _health_assets() -> List[str]:
            if not isinstance(maintenance_health, list):
                return []
            out = []
            for item in maintenance_health:
                if not isinstance(item, dict):
                    continue
                asset = self._coerce_text(item.get("asset"), "")
                health = item.get("health")
                try:
                    h = float(health)
                except (TypeError, ValueError):
                    continue
                if asset:
                    out.append((asset, h))
            return out

        def _set_answer(text: str, causes: Optional[List[str]] = None, checks: Optional[List[str]] = None):
            base["what_happened"] = text
            if causes:
                base["likely_causes"] = self._merge_unique(causes, base.get("likely_causes", []), limit=6)
            if checks:
                base["next_checks"] = self._merge_unique(checks, base.get("next_checks", []), limit=5)

        matched = False

        # ── OEE ─────────────────────────────────────────────────────────────
        if not matched and any(kw in lower_q for kw in ["oee", "overall equipment effectiveness"]):
            matched = True
            parts = ["Overall Equipment Effectiveness (OEE) = Availability x Performance x Quality."]
            if actual is not None and predicted is not None:
                try:
                    ratio = min(float(actual) / float(predicted), 1.0) if float(predicted) > 0 else 0
                    parts.append(f"Availability proxy (actual/expected) is {ratio:.1%} (actual={actual}, expected={predicted}).")
                except (TypeError, ValueError):
                    pass
            parts.append(_anomaly_str())
            if anomaly_detected:
                parts.append("Anomaly model flagged this period as abnormal — performance component is degraded.")
            assets = _health_assets()
            low = [f"{a} ({h:.2f})" for a, h in assets if h < 0.75]
            if low:
                parts.append(f"Equipment health degraded on: {', '.join(low[:3])}, impacting availability.")
            _set_answer(" ".join(parts), causes=parts[1:])

        # ── Throughput ──────────────────────────────────────────────────────
        if not matched and any(kw in lower_q for kw in ["throughput", "output rate", "production rate", "line rate", "yield rate"]):
            matched = True
            parts = [_throughput_str(), _anomaly_str()]
            if anomaly_detected:
                parts.append("The anomaly model flagged this period, indicating the throughput deviation is statistically significant.")
            if anomaly_regime:
                parts.append(f"Current operating regime: {anomaly_regime}.")
            _set_answer(" ".join(parts), causes=parts,
                        checks=["Compare throughput against previous stable window for the same SKU.",
                                "Inspect machine-level telemetry around start of the deviation."])

        # ── Anomaly / What happened / Why ───────────────────────────────────
        if not matched and any(kw in lower_q for kw in ["anomaly", "anomalies", "abnormal", "unusual",
                                                          "what happened", "why did", "what caused",
                                                          "root cause", "investigate"]):
            matched = True
            parts = []
            if anomaly_detected is True:
                parts.append(f"An anomaly has been detected in the selected window. {_anomaly_str()}")
            elif anomaly_detected is False:
                parts.append(f"No anomaly detected. {_anomaly_str()}")
            else:
                parts.append(f"Anomaly detection status: {_anomaly_str()}")
            if anomaly_regime:
                parts.append(f"Operating regime is classified as '{anomaly_regime}'.")
            parts.append(_throughput_str())
            assets = _health_assets()
            low = [f"{a} (health={h:.2f})" for a, h in assets if h < 0.75]
            if low:
                parts.append(f"Degraded assets: {', '.join(low[:3])}.")
            if isinstance(grasp_insights, dict) and grasp_insights:
                parts.append(f"GRASP/RL artifacts available: {', '.join(list(grasp_insights.keys())[:4])}.")
            _set_answer(" ".join(parts), causes=parts,
                        checks=["Cross-reference anomaly timing with maintenance events.",
                                "Check sensor drift and calibration logs.",
                                "Correlate with setpoint or recipe changes."])

        # ── Machine health / status / condition ─────────────────────────────
        if not matched and any(kw in lower_q for kw in ["health", "machine status", "condition",
                                                          "machine condition", "equipment status",
                                                          "how are the machines", "how is the machine",
                                                          "looking so far", "equipment health"]):
            matched = True
            assets = _health_assets()
            if assets:
                healthy = [f"{a} ({h:.0%})" for a, h in assets if h >= 0.75]
                degraded = [f"{a} ({h:.0%})" for a, h in assets if h < 0.75]
                parts = []
                if healthy:
                    parts.append(f"Healthy assets: {', '.join(healthy[:4])}.")
                if degraded:
                    parts.append(f"Degraded assets requiring attention: {', '.join(degraded[:4])}.")
                if not degraded:
                    parts.append("All monitored assets are within healthy operating ranges.")
                _set_answer(" ".join(parts), causes=degraded[:3] if degraded else None,
                            checks=["Review predictive maintenance schedule for degraded assets.",
                                    "Inspect sensor calibration on flagged machines."])
            else:
                _set_answer(
                    f"Machine health data: {_anomaly_str()} {_throughput_str()} "
                    "Detailed per-asset health scores require the maintenance model output.",
                    checks=["Enable predictive maintenance model for per-asset health scores."])

        # ── Maintenance / PdM / RUL ─────────────────────────────────────────
        if not matched and any(kw in lower_q for kw in ["maintenance", "predictive maintenance",
                                                          "pdm", "rul", "remaining useful life",
                                                          "when to maintain", "next maintenance",
                                                          "schedule maintenance"]):
            matched = True
            assets = _health_assets()
            if assets:
                sorted_a = sorted(assets, key=lambda x: x[1])
                lines = [f"{a}: health={h:.0%}" + (" — needs attention" if h < 0.75 else "") for a, h in sorted_a[:5]]
                _set_answer(
                    f"Maintenance health summary for the selected scope:\n" + "\n".join(lines)
                    + "\nAssets with health below 75% should be prioritized for inspection.",
                    causes=[f"{a} has low health ({h:.0%})" for a, h in sorted_a if h < 0.75][:4],
                    checks=["Inspect low-health assets for mechanical wear or sensor drift.",
                            "Cross-reference with RUL predictions if available.",
                            "Schedule maintenance during next planned downtime window."])
            else:
                _set_answer(
                    "Maintenance assessment: no per-asset health data is available in the current model outputs. "
                    "Ensure the predictive maintenance model is enabled and has run for this scope.",
                    checks=["Enable predictive maintenance in modeling configuration.",
                            "Verify maintenance model has sufficient training data."])

        # ── Forecasting / trend / prediction ────────────────────────────────
        if not matched and any(kw in lower_q for kw in ["forecast", "prediction", "trend",
                                                          "predict", "future", "next shift",
                                                          "next hour", "projection", "outlook"]):
            matched = True
            parts = [_throughput_str()]
            if anomaly_regime:
                parts.append(f"Current regime: {anomaly_regime}.")
            if residual is not None:
                try:
                    r = float(residual)
                    if r < -0.05:
                        parts.append("Negative residual indicates declining performance vs forecast.")
                    elif r > 0.05:
                        parts.append("Positive residual indicates output exceeding forecast expectations.")
                    else:
                        parts.append("Residual is near zero — output is tracking the forecast closely.")
                except (TypeError, ValueError):
                    pass
            _set_answer(" ".join(parts),
                        checks=["Review the LSTM forecast chart on the Overview page for visual trend.",
                                "Compare current shift forecast with previous shift actuals.",
                                "Check if regime transitions are predicted in the upcoming window."])

        # ── Quality / defect / scrap / reject ───────────────────────────────
        if not matched and any(kw in lower_q for kw in ["quality", "defect", "reject", "scrap",
                                                          "yield", "quality rate", "defect rate",
                                                          "non-conformance"]):
            matched = True
            parts = [f"Quality assessment: {_anomaly_str()}"]
            if anomaly_detected:
                parts.append("Anomaly detection is active — potential quality deviations are flagged.")
            if actual is not None and predicted is not None:
                parts.append(f"Throughput context: actual {actual} vs expected {predicted}.")
            parts.append("For granular defect classification, a dedicated quality inspection data source "
                         "(e.g., vision systems, SPC charts) is recommended.")
            _set_answer(" ".join(parts),
                        checks=["Review SPC charts for out-of-control signals.",
                                "Cross-reference anomaly events with quality inspection logs.",
                                "Check raw material batch quality records."])

        # ── Energy / power / consumption ────────────────────────────────────
        if not matched and any(kw in lower_q for kw in ["energy", "power", "consumption",
                                                          "electricity", "energy efficiency",
                                                          "utility", "utilities"]):
            matched = True
            parts = ["Energy assessment for the selected scope:"]
            parts.append(_throughput_str())
            if anomaly_detected:
                parts.append("Active anomaly may indicate abnormal energy draw from equipment.")
            parts.append("For precise energy consumption data, a dedicated energy metering data source "
                         "(e.g., sub-metering, utility feeds) is required.")
            _set_answer(" ".join(parts),
                        checks=["Review utility meter data for the selected time window.",
                                "Correlate energy spikes with throughput deviations.",
                                "Check for idle equipment drawing standby power."])

        # ── Regime / operating mode / state ─────────────────────────────────
        if not matched and any(kw in lower_q for kw in ["regime", "operating mode", "operating state",
                                                          "mode of operation", "steady state",
                                                          "transient", "startup", "shutdown"]):
            matched = True
            parts = []
            if anomaly_regime:
                parts.append(f"Current operating regime is classified as '{anomaly_regime}'.")
            else:
                parts.append("Operating regime classification is not available in the current evidence.")
            parts.append(_anomaly_str())
            if isinstance(grasp_insights, dict):
                regime_data = grasp_insights.get("regime_segmentation")
                if regime_data:
                    parts.append(f"GRASP regime segmentation data: {json.dumps(regime_data)[:200]}.")
                features = grasp_insights.get("feature_importance")
                if features:
                    parts.append(f"Top features driving regime classification: {json.dumps(features)[:200]}.")
            _set_answer(" ".join(parts),
                        checks=["Review regime distribution in the Behavior Profiles panel.",
                                "Check for regime transition triggers in sensor data.",
                                "Compare current regime with historical stable periods."])

        # ── Downtime / uptime / availability ────────────────────────────────
        if not matched and any(kw in lower_q for kw in ["downtime", "uptime", "availability",
                                                          "running time", "idle", "stopped"]):
            matched = True
            parts = []
            if actual is not None and predicted is not None:
                parts.append(f"Availability proxy: actual output {actual} vs expected {predicted}.")
                try:
                    gap = float(predicted) - float(actual)
                    if gap > 0.1:
                        parts.append(f"The {gap:.4f} gap suggests potential downtime or reduced availability.")
                except (TypeError, ValueError):
                    pass
            else:
                parts.append("Output-based availability data is not available in the current window.")
            if anomaly_detected:
                parts.append("Active anomaly may correlate with an unplanned stoppage or slowdown.")
            _set_answer(" ".join(parts),
                        checks=["Review machine event logs for start/stop events.",
                                "Check planned vs unplanned downtime records.",
                                "Correlate availability gaps with maintenance work orders."])

        # ── Efficiency / performance / utilization / capacity ───────────────
        if not matched and any(kw in lower_q for kw in ["efficiency", "performance", "utilization",
                                                          "capacity", "line efficiency",
                                                          "machine efficiency"]):
            matched = True
            topic = next((kw for kw in ["performance", "utilization", "capacity", "efficiency"]
                          if kw in lower_q), "efficiency")
            parts = [f"{topic.capitalize()} assessment:"]
            parts.append(_throughput_str())
            parts.append(_anomaly_str())
            if anomaly_regime:
                parts.append(f"Operating regime: {anomaly_regime}.")
            _set_answer(" ".join(parts),
                        checks=[f"Compare current {topic} against baseline for the same SKU.",
                                "Review whether recipe or setpoint changes affected performance.",
                                "Check if ambient conditions (temperature, humidity) are in range."])

        # ── Safety / compliance / constraints / interlocks ──────────────────
        if not matched and any(kw in lower_q for kw in ["safety", "compliance", "constraint",
                                                          "interlock", "alarm", "limit",
                                                          "policy", "regulation"]):
            matched = True
            parts = ["Safety and compliance assessment for the selected scope:"]
            if anomaly_detected:
                parts.append(f"Active anomaly detected ({_anomaly_str()}) — review for safety implications.")
            else:
                parts.append("No anomaly detected. System appears within normal operating bounds.")
            parts.append("All GenAI outputs are governed by enforcement checks: tenant/role RBAC, "
                         "evidence sufficiency, schema compliance, actuator bounds, and policy constraints.")
            _set_answer(" ".join(parts),
                        checks=["Review alarm and interlock event logs for this window.",
                                "Verify actuator bounds are within configured limits.",
                                "Check BP/AMBP behavior profiles for constraint violations."])

        # ── Sensors / telemetry / measurements ──────────────────────────────
        if not matched and any(kw in lower_q for kw in ["sensor", "telemetry", "measurement",
                                                          "reading", "data point", "signal",
                                                          "temperature", "pressure", "vibration",
                                                          "flow", "speed", "rpm"]):
            matched = True
            parts = ["Telemetry summary for the selected scope:"]
            if telemetry_data:
                for key, val in telemetry_data.items():
                    if val is not None:
                        parts.append(f"  {key}: {val}")
            else:
                parts.append("No telemetry data was included in the current evidence context.")
            _set_answer(" ".join(parts),
                        checks=["Check InfluxDB for raw sensor streams in this window.",
                                "Review sensor calibration status.",
                                "Compare sensor readings against historical baselines."])

        # ── Process area specific (Mixing, Milling, Bagging, etc.) ──────────
        if not matched and any(kw in lower_q for kw in ["mixing", "milling", "bagging", "inspection",
                                                          "palletizing", "receiving", "cleaning",
                                                          "storage", "process area"]):
            matched = True
            area = next((kw for kw in ["mixing", "milling", "bagging", "inspection",
                                       "palletizing", "receiving", "cleaning", "storage"]
                         if kw in lower_q), "the selected process area")
            parts = [f"Assessment for {area.capitalize()}:"]
            parts.append(_throughput_str())
            parts.append(_anomaly_str())
            assets = _health_assets()
            if assets:
                parts.append(f"Asset health: " + ", ".join(f"{a}={h:.0%}" for a, h in assets[:4]) + ".")
            _set_answer(" ".join(parts),
                        checks=[f"Review zone status cards for {area.capitalize()} on Overview.",
                                f"Inspect machine-level telemetry within {area.capitalize()}.",
                                "Check for upstream/downstream bottleneck effects."])

        # ── BP / AMBP / behavior profile ────────────────────────────────────
        if not matched and any(kw in lower_q for kw in ["behavior profile", "bp ", "ambp",
                                                          "behavior pattern", "machine behavior"]):
            matched = True
            parts = ["Behavior Profile (BP/AMBP) assessment:"]
            if anomaly_regime:
                parts.append(f"Current regime: {anomaly_regime}.")
            parts.append(_anomaly_str())
            parts.append("BP definitions are sensor/actuator-level profiles; AMBP are machine-level "
                         "composite patterns. GenAI does not invent new BP/AMBP — it reads definitions "
                         "from AAS and proposes updates as governed drafts.")
            _set_answer(" ".join(parts),
                        checks=["Review Behavior Profiles panel for regime distribution.",
                                "Check drift scores for profile stability.",
                                "Compare current profile vs calibration baseline."])

        # ── SKU / product / recipe ──────────────────────────────────────────
        if not matched and any(kw in lower_q for kw in ["sku", "product", "recipe", "batch",
                                                          "product family", "family"]):
            matched = True
            parts = ["SKU/product context assessment:"]
            parts.append(_throughput_str())
            parts.append("SKU-specific analysis depends on the modeling context: different SKUs may "
                         "have different throughput baselines, quality thresholds, and energy profiles.")
            _set_answer(" ".join(parts),
                        checks=["Compare KPIs across SKU families on the Overview.",
                                "Check if recipe changeover timing correlates with deviations.",
                                "Review SKU-specific constraint parameters."])

        # ── Comparison / shift-to-shift / window-to-window ──────────────────
        if not matched and any(kw in lower_q for kw in ["compare", "comparison", "versus", "vs",
                                                          "shift to shift", "shift-to-shift",
                                                          "previous shift", "last shift",
                                                          "yesterday", "day over day"]):
            matched = True
            parts = [f"Current window ({time_window_start} to {time_window_end}):"]
            parts.append(_throughput_str())
            parts.append(_anomaly_str())
            parts.append("For a full comparison, the system needs two time windows with evidence. "
                         "Run a second query for the comparison window, or use the trend charts.")
            _set_answer(" ".join(parts),
                        checks=["Run the same query with a different time window for comparison.",
                                "Use the Trend Analysis panel for visual shift-over-shift comparison.",
                                "Check if operating regime changed between windows."])

        # ── Summary / overview / status ─────────────────────────────────────
        if not matched and any(kw in lower_q for kw in ["summary", "summarize", "overview",
                                                          "status", "how is", "how are",
                                                          "what is the current", "state of",
                                                          "plant status", "line status"]):
            matched = True
            parts = [f"Plant status summary for window {time_window_start} to {time_window_end}:"]
            parts.append(f"Throughput: {_throughput_str()}")
            parts.append(f"Anomaly: {_anomaly_str()}")
            if anomaly_regime:
                parts.append(f"Regime: {anomaly_regime}.")
            assets = _health_assets()
            if assets:
                avg_h = sum(h for _, h in assets) / len(assets)
                parts.append(f"Avg. machine health: {avg_h:.0%} across {len(assets)} assets.")
            _set_answer(" ".join(parts),
                        checks=["Review the Overview dashboard for visual KPI status.",
                                "Check Zone Performance cards for per-area details.",
                                "Review AI Insight panel for model-driven observations."])

        # ── Catch-all: no specific category matched ─────────────────────────
        if not matched:
            parts = [f"Assessment for your query: \"{question}\""]
            parts.append(f"Available evidence: {_throughput_str()} {_anomaly_str()}")
            if anomaly_regime:
                parts.append(f"Operating regime: {anomaly_regime}.")
            assets = _health_assets()
            if assets:
                parts.append(f"Machine health: " + ", ".join(f"{a}={h:.0%}" for a, h in assets[:3]) + ".")
            if isinstance(grasp_insights, dict) and grasp_insights:
                parts.append(f"GRASP/RL artifacts: {', '.join(list(grasp_insights.keys())[:4])}.")
            parts.append("For more targeted analysis, try asking about specific topics: throughput, "
                         "anomalies, OEE, quality, maintenance, energy, forecasting, or a specific "
                         "process area (e.g., Mixing, Milling, Bagging).")
            _set_answer(" ".join(parts))

        return base

    def _sanitize_explain_output(
        self,
        candidate: Any,
        question: str,
        machine_ids: List[str],
        time_window_start: str,
        time_window_end: str,
        telemetry_data: Optional[Dict[str, Any]],
        model_outputs: Optional[Dict[str, Any]],
        grasp_insights: Optional[Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Normalize model output into a stable explain contract, merging LLM content with evidence-grounded fields."""
        fallback = self._build_explain_fallback(
            question=question,
            machine_ids=machine_ids,
            time_window_start=time_window_start,
            time_window_end=time_window_end,
            telemetry_data=telemetry_data,
            model_outputs=model_outputs,
            grasp_insights=grasp_insights,
        )

        if not isinstance(candidate, dict):
            return fallback

        merged = dict(fallback)

        llm_what = self._coerce_text(candidate.get("what_happened"), "")
        if llm_what and len(llm_what) > 15:
            merged["what_happened"] = llm_what

        llm_causes = self._normalize_likely_causes(candidate.get("likely_causes"))
        if llm_causes:
            merged["likely_causes"] = self._merge_unique(llm_causes, fallback.get("likely_causes", []), limit=6)

        llm_assumptions = candidate.get("assumptions")
        if isinstance(llm_assumptions, list) and llm_assumptions:
            merged["assumptions"] = [self._coerce_text(a) for a in llm_assumptions if self._coerce_text(a)][:5] or fallback["assumptions"]

        llm_checks = candidate.get("next_checks")
        if isinstance(llm_checks, list) and llm_checks:
            merged["next_checks"] = self._merge_unique(
                [self._coerce_text(c) for c in llm_checks if self._coerce_text(c)],
                fallback.get("next_checks", []),
                limit=5,
            )

        llm_confidence = candidate.get("confidence")
        if isinstance(llm_confidence, (int, float)) and 0 < llm_confidence <= 1:
            merged["confidence"] = round(llm_confidence, 2)

        llm_evidence = candidate.get("evidence_summary")
        if isinstance(llm_evidence, dict):
            base_ev = merged.get("evidence_summary", {})
            for key in ("telemetry_patterns", "model_outputs", "grasp_insights"):
                llm_val = self._coerce_text(llm_evidence.get(key), "")
                if llm_val and "no " not in llm_val.lower()[:10]:
                    base_ev[key] = llm_val
            merged["evidence_summary"] = base_ev

        merged["where"] = machine_ids
        merged["when"] = {"start": time_window_start, "end": time_window_end}
        merged["output_type"] = "explain"
        merged["question"] = question

        return merged

    def _build_recommend_fallback(
        self,
        goal: str,
        machine_ids: List[str],
        telemetry_data: Optional[Dict[str, Any]],
        model_outputs: Optional[Dict[str, Any]],
        constraints: Dict[str, Any],
    ) -> Dict[str, Any]:
        """Build deterministic recommendation output aligned to contract."""
        options: List[Dict[str, Any]] = []
        actual = telemetry_data.get("actual_value") if telemetry_data else None
        predicted = telemetry_data.get("predicted_value") if telemetry_data else None
        residual = telemetry_data.get("residual") if telemetry_data else None
        anomaly = model_outputs.get("anomaly_detected") if isinstance(model_outputs, dict) else None

        if actual is not None and predicted is not None:
            options.append({
                "title": "Stabilize Throughput Gap",
                "description": f"Recover delta between actual ({actual}) and expected ({predicted}) output by adjusting line settings incrementally.",
                "expected_impact": {"throughput": "moderate_gain", "quality": "neutral"},
                "constraints_acknowledged": ["quality >= 95", "respect actuator bounds"],
                "risk_level": "medium",
                "implementation_steps": [
                    "Apply small setpoint changes in controlled increments.",
                    "Monitor quality and anomaly score during adjustment.",
                ],
                "evidence_support": {"residual": residual, "anomaly_detected": anomaly},
            })

        options.append({
            "title": "Targeted Maintenance Follow-up",
            "description": "Prioritize assets with low health indicators before aggressive throughput optimization.",
            "expected_impact": {"throughput": "indirect_gain", "reliability": "improved"},
            "constraints_acknowledged": ["maintenance gate", "no unsafe actuation"],
            "risk_level": "low",
            "implementation_steps": [
                "Inspect low-health assets first.",
                "Re-run recommendation after maintenance actions.",
            ],
            "evidence_support": {"machine_ids": machine_ids},
        })

        return {
            "output_type": "recommend",
            "goal": goal,
            "options": options,
            "constraints_acknowledged": [
                "quality bounds",
                "actuator limits",
                "BP/AMBP constraints",
            ],
            "predicted_impact": {
                "summary": "Expected to improve stability while keeping constraints satisfied.",
            },
            "validation_checklist": [
                "Confirm sensor health and missing-data status.",
                "Run simulation pre-check before line-wide rollout.",
                "Validate quality and throughput KPIs after each change.",
            ],
            "confidence": 0.64,
            "proposed_changes": {},
        }

    def _build_draft_logic_fallback(
        self,
        machines: List[str],
        allowed_actuations: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Build deterministic bounded draft logic template aligned to contract."""
        allowed = list((allowed_actuations or {}).keys())
        preferred = "feed_rate"
        if preferred in allowed:
            actuator_id = preferred
        elif allowed:
            actuator_id = allowed[0]
        else:
            actuator_id = preferred
        return {
            "output_type": "draft_logic",
            "target_machines": machines,
            "sensor_triggers": [
                {
                    "sensor_id": "throughput_residual",
                    "condition": "less_than",
                    "threshold": -10.0,
                    "holdoff": 60,
                    "bounded": True,
                }
            ],
            "actuator_actions": [
                {
                    "actuator_id": actuator_id,
                    "action": "decrease",
                    "value": 5.0,
                    "duration": 300,
                    "bounded": True,
                }
            ],
            "timing_rules": {
                "debounce_seconds": 60,
                "cooldown_seconds": 300,
                "dwell_seconds": 180,
            },
            "rollback_conditions": [
                "If quality KPI drops below policy threshold.",
                "If anomaly score rises after actuation.",
            ],
            "safety_interlocks": [
                "No unbounded actuator commands",
                "Never exceed configured machine limits",
            ],
            "simulation_precheck_required": True,
            "approval_required": True,
        }

    @staticmethod
    def _normalize_id_token(value: str) -> str:
        token = (value or "").strip().lower()
        for suffix in ("_actuator", "-actuator", " actuator"):
            if token.endswith(suffix):
                token = token[: -len(suffix)]
        return token.replace("-", "_").replace(" ", "_")

    def _canonical_actuator_id(
        self,
        actuator_id: Any,
        allowed_actuations: Dict[str, Any],
    ) -> Optional[str]:
        if not allowed_actuations:
            return None
        raw = str(actuator_id or "").strip()
        if not raw:
            return None
        if raw in allowed_actuations:
            return raw
        lowered = raw.lower()
        for candidate in allowed_actuations.keys():
            if candidate.lower() == lowered:
                return candidate
        normalized = self._normalize_id_token(raw)
        token_map = {self._normalize_id_token(k): k for k in allowed_actuations.keys()}
        if normalized in token_map:
            return token_map[normalized]
        fuzzy_matches = [k for k in allowed_actuations.keys() if normalized in self._normalize_id_token(k) or self._normalize_id_token(k) in normalized]
        if len(fuzzy_matches) == 1:
            return fuzzy_matches[0]
        return None

    def _normalize_draft_logic_output(
        self,
        candidate: Any,
        machines: List[str],
        allowed_actuations: Dict[str, Any],
    ) -> Dict[str, Any]:
        fallback = self._build_draft_logic_fallback(machines=machines, allowed_actuations=allowed_actuations)
        if not isinstance(candidate, dict):
            return fallback

        normalized = dict(fallback)
        normalized.update(candidate)
        normalized["output_type"] = "draft_logic"
        normalized["target_machines"] = machines
        normalized["simulation_precheck_required"] = True
        normalized["approval_required"] = True

        raw_actions = normalized.get("actuator_actions")
        actions: List[Dict[str, Any]] = []
        if isinstance(raw_actions, list):
            for action in raw_actions:
                if not isinstance(action, dict):
                    continue
                item = dict(action)
                canonical = self._canonical_actuator_id(item.get("actuator_id"), allowed_actuations)
                if canonical:
                    item["actuator_id"] = canonical
                item["bounded"] = bool(item.get("bounded", True))
                actions.append(item)
        if actions:
            normalized["actuator_actions"] = actions
        else:
            normalized["actuator_actions"] = fallback["actuator_actions"]

        raw_triggers = normalized.get("sensor_triggers")
        triggers: List[Dict[str, Any]] = []
        if isinstance(raw_triggers, list):
            for trigger in raw_triggers:
                if not isinstance(trigger, dict):
                    continue
                item = dict(trigger)
                item["bounded"] = bool(item.get("bounded", True))
                triggers.append(item)
        if triggers:
            normalized["sensor_triggers"] = triggers
        else:
            normalized["sensor_triggers"] = fallback["sensor_triggers"]

        return normalized
    
    async def handle_saved_telemetry_explain_request(
        self, *, question: str, context: Dict[str, Any], identity_headers: Dict[str, str],
    ) -> Dict[str, Any]:
        """Compatibility entry to existing Helpers → Buckets/Booster → Enforcement/answer.

        Only server-verified telemetry is evidence in this mode. Browser-provided
        summaries, model outputs, machine selections and roles are not imported.
        """
        from fastapi import HTTPException
        if not question.strip():
            raise HTTPException(422, detail="QUESTION_REQUIRED")
        helper = self.helpers.get_helper("get_saved_telemetry_window")
        if helper is None:
            raise HTTPException(503, detail="TELEMETRY_HELPER_NOT_BOUND")
        packet = await helper.call(context=context, identity_headers=identity_headers)
        result = await self.handle_explain_request(
            user_question=question, tenant_id=packet.context.tenant_id,
            plant_id=packet.context.vcpps_id,
            machine_ids=sorted({item.machine_id for item in packet.items if item.machine_id}),
            time_window_start=packet.context.time_window.start.isoformat(),
            time_window_end=packet.context.time_window.end.isoformat(), telemetry_packet=packet,
        )
        # Correlation points to the existing Bucket job, not a second replay store.
        result["correlation_id"] = result.get("job_id")
        result["source_evidence"] = packet.model_dump(mode="json")
        result["source_gaps"] = packet.gaps() + ["AAS_EVIDENCE_NOT_BOUND", "MODEL_EVIDENCE_NOT_BOUND"]
        return result

    async def handle_explain_request(
        self,
        user_question: str,
        tenant_id: str,
        plant_id: str,
        machine_ids: List[str],
        time_window_start: str,
        time_window_end: str,
        sku: Optional[str] = None,
        modeling_goals: Optional[List[str]] = None,
        telemetry_data: Optional[Dict[str, Any]] = None,
        model_outputs: Optional[Dict[str, Any]] = None,
        aas_context: Optional[Dict[str, Any]] = None,
        grasp_rl_artifacts: Optional[Dict[str, Any]] = None,
        human_in_loop_enabled: bool = False,
        interaction_mode: Optional[str] = None,
        workflow_stage: Optional[str] = None,
        scope_context: Optional[Dict[str, Any]] = None,
        evidence_plan: Optional[Dict[str, Any]] = None,
        telemetry_packet: Any = None,
    ) -> Dict[str, Any]:
        """
        Process an 'Explain' request through the agentic framework.
        
        Returns structured ExplainOutput with:
        - what_happened: Description of the event
        - where: Affected asset IDs
        - when: Time window
        - evidence_summary: Telemetry + model + GRASP insights
        - likely_causes: Ranked causes
        - confidence: 0-1 score
        - assumptions: List of assumptions
        """
        
        # Stage 1: Intake & Classify
        request_type = RequestType.EXPLAIN

        if not (user_question or "").strip():
            return self._structured_refusal(
                job=None,
                stage=WorkflowStage.INTAKE.value,
                message="Please type a question.",
                missing_items=["question"],
            )

        if ENABLE_GENAI_TOPIC_RESTRICTION and not self._is_relevant_manufacturing_question(user_question):
            return self._structured_refusal(
                job=None,
                stage=WorkflowStage.INTAKE.value,
                message="Question is outside plant-intelligence scope. Ask about operations, telemetry, models, assets, quality, maintenance, safety, or constraints.",
                missing_items=["plant_relevant_question"],
            )
        if ENABLE_GENAI_TOPIC_RESTRICTION and human_in_loop_enabled:
            hitl_scope_ok = self._has_sufficient_hitl_scope(scope_context)
            if not self._is_specific_operational_question(user_question) and not hitl_scope_ok:
                return self._structured_refusal(
                    job=None,
                    stage=WorkflowStage.INTAKE.value,
                    message="Human-in-the-Loop mode requires a specific scoped operational question or completed scope metadata. Include target line/area/time window/topic, or switch to Quick mode for broad exploration.",
                    missing_items=["specific_scoped_question_or_scope_context"],
                )

        parsed_start = self._parse_time_window(time_window_start)
        parsed_end = self._parse_time_window(time_window_end)
        if parsed_end < parsed_start:
            parsed_end = parsed_start

        normalized_start = parsed_start.isoformat()
        normalized_end = parsed_end.isoformat()

        conversational_output = None if telemetry_packet is not None else self._build_conversation_output(
            question=user_question,
            machine_ids=machine_ids,
            time_window_start=normalized_start,
            time_window_end=normalized_end,
            telemetry_data=telemetry_data,
            model_outputs=model_outputs,
        )
        if conversational_output:
            return {
                "success": True,
                "output": conversational_output,
                "job_id": None,
                "audit_trail": [
                    {
                        "timestamp": datetime.utcnow().isoformat(),
                        "action": "operator_conversation",
                        "result": "success",
                    }
                ],
            }
        
        # Create Job in Buckets (Module 1)
        scope = JobScope(
            tenant_id=tenant_id,
            user_id="user-session",
            role="operator",
            plant_id=plant_id,
            line_id="",
            process_area="",
            machine_ids=machine_ids,
            time_window_start=parsed_start,
            time_window_end=parsed_end,
            sku_context=sku,
            constraints={
                "modeling_goals": modeling_goals or [],
                "human_in_loop_enabled": bool(human_in_loop_enabled),
                "interaction_mode": interaction_mode or ("human_in_loop" if human_in_loop_enabled else "quick"),
                "workflow_stage": workflow_stage or "intake",
                "scope_context": scope_context or {},
                "evidence_plan": evidence_plan or {},
            }
        )
        
        job = self.bucket_store.create_job(scope)
        job.add_audit_entry("intake", "success", {"request_type": request_type.value})
        job.update_stage(WorkflowStage.SCOPE.value, {"request_type": request_type.value})

        
        # Stage 2: Resolve Scope (check for missing fields)
        missing_fields = []
        if not plant_id: missing_fields.append("plant_id")
        if not time_window_start: missing_fields.append("time_window_start")
        
        if missing_fields:
            job.add_audit_entry("scope", "failed", {"missing_fields": missing_fields})
            return self._structured_refusal(
                job=job,
                stage=WorkflowStage.SCOPE.value,
                message=f"Missing scope fields: {missing_fields}",
                missing_items=missing_fields,
            )

        job.add_audit_entry("scope", "success", {"missing_fields": []})
        job.update_stage(WorkflowStage.EVIDENCE_PLAN.value)
        
        # Stage 3: Build Evidence Plan
        evidence_plan = {
            "aas_context": True,
            "telemetry": True,
            "models": True,
            "grasp_rl": True,
            "maintenance_history": False
        }
        if telemetry_packet is not None:
            evidence_plan = {key: key == "telemetry" for key in evidence_plan}
        job.add_audit_entry("evidence_plan", "success", evidence_plan)
        job.update_stage(WorkflowStage.RETRIEVE.value)

        if telemetry_packet is not None:
            job.scope.constraints["saved_telemetry_ids"] = [item.id for item in telemetry_packet.items]
            job.scope.constraints["run_id"] = telemetry_packet.context.run_id
            job.add_evidence("telemetry", {"saved_window": telemetry_packet.model_dump(mode="json")})
            job.add_audit_entry("telemetry_source", "returned" if telemetry_packet.items else "no_data", {
                "source": "timescale:sensor_telemetry", "run_id": telemetry_packet.context.run_id,
                "record_ids": [item.id for item in telemetry_packet.items], "gaps": telemetry_packet.gaps(),
            })
            self.bucket_store.update_job(job)
            blocking_gaps = [gap for gap in telemetry_packet.gaps() if gap != "TELEMETRY_UNIT_UNKNOWN"]
            if blocking_gaps:
                return self._structured_refusal(
                    job=job, stage=WorkflowStage.RETRIEVE.value,
                    message="Saved-window telemetry is unavailable, stale or coverage-limited; no current-state answer was released.",
                    missing_items=blocking_gaps,
                )
        
        # Stage 4: Retrieve Evidence (via Helpers + Booster)
        # Compress telemetry
        telemetry_summaries = []
        if telemetry_packet is not None:
            telemetry_summaries = TelemetryCompressor.from_saved_window(telemetry_packet)
            telemetry_data = {"saved_window": telemetry_packet.model_dump(mode="json")}
        elif telemetry_data:
            compressor = TelemetryCompressor()
            telemetry_summaries = compressor.compress_telemetry(telemetry_data)
        
        # Slice AAS
        aas_slices = []
        if aas_context:
            slicer = AASSlicingEngine()
            normalized_aas = self._normalize_aas_for_slicing(aas_context, machine_ids)
            aas_slices = slicer.slice_aas(normalized_aas, machine_ids)

        where_labels = machine_ids
        if aas_slices:
            where_labels = [f"{s.asset_id} ({s.asset_name})" for s in aas_slices]
        
        # Integrate GRASP+RL
        grasp_insights = {}
        if grasp_rl_artifacts:
            integrator = GRASPRLIntegrator()
            grasp_insights = integrator.integrate_grasp_artifacts(
                regime_segmentation=grasp_rl_artifacts.get("regimes", {}),
                feature_importance=grasp_rl_artifacts.get("feature_importance", {}),
                policy_candidates=grasp_rl_artifacts.get("policies", [])
            )
        
        # Store evidence in job (convert lists to dicts for .update() compatibility)
        # AAS slices: asset_id -> slice data
        aas_dict = {s.asset_id: s.__dict__ for s in aas_slices}
        # Telemetry summaries: sensor_id -> summary data
        telemetry_dict = {s.sensor_id: s.__dict__ for s in telemetry_summaries}
        
        job.add_evidence("aas", aas_dict)
        job.add_evidence("telemetry", telemetry_dict)
        job.add_evidence("model", model_outputs or {})
        job.add_evidence("grasp_rl", grasp_insights or {})
        
        # Build constraints
        asset_constraints = self._build_asset_constraints(aas_slices)
        allowed_actuations = self._build_allowed_actuations(aas_slices)
        constraint_builder = ConstraintBuilder()
        constraints = constraint_builder.build_constraints(
            asset_constraints=asset_constraints,
            policy_constraints={} if telemetry_packet is not None else {"quality": {"min": 95}, "throughput": {"min": 80}},
            safety_interlocks=["no_unbounded_commands"]
        )
        job.add_audit_entry("retrieve", "success", {
            "aas_assets": len(aas_slices),
            "telemetry_signals": len(telemetry_summaries),
            "has_models": bool(model_outputs),
            "has_grasp": bool(grasp_insights),
        })
        job.update_stage(WorkflowStage.REASON.value)
        
        # Build prompt package (Module 3: Booster)
        booster = PromptPackageBuilder()
        prompt_pkg = booster.build_package(
            aas_slices=aas_slices,
            telemetry_summaries=telemetry_summaries,
            model_outputs=model_outputs or {},
            grasp_rl_insights=grasp_insights,
            constraints=constraints,
            output_type="explain"
        )
        
        # Stage 5: Reason (LLM inference) with deterministic fallback
        fallback_output = None if telemetry_packet is not None else self._build_explain_fallback(
            question=user_question,
            machine_ids=where_labels,
            time_window_start=normalized_start,
            time_window_end=normalized_end,
            telemetry_data=telemetry_data,
            model_outputs=model_outputs,
            grasp_insights=grasp_insights,
        )

        if not telemetry_data and not model_outputs and not grasp_insights:
            llm_output = fallback_output
            job.add_audit_entry("reason", "fallback", {"reason": "insufficient_evidence"})
        else:
            try:
                llm_candidate = self._simulate_llm_explain(
                    question=user_question,
                    evidence=prompt_pkg,
                    machine_ids=where_labels,
                    time_window_start=normalized_start,
                    time_window_end=normalized_end,
                    plant_id=plant_id,
                    sku=sku,
                    modeling_goals=modeling_goals or [],
                )
                if telemetry_packet is None:
                    print(f"LLM explain candidate type={type(llm_candidate).__name__}, keys={list(llm_candidate.keys()) if isinstance(llm_candidate, dict) else 'N/A'}")
                if telemetry_packet is None and isinstance(llm_candidate, dict):
                    wh = llm_candidate.get("what_happened", "")
                    print(f"LLM what_happened (first 200): {str(wh)[:200]}")
                llm_output = dict(llm_candidate) if telemetry_packet is not None else self._sanitize_explain_output(
                    candidate=llm_candidate,
                    question=user_question,
                    machine_ids=where_labels,
                    time_window_start=normalized_start,
                    time_window_end=normalized_end,
                    telemetry_data=telemetry_data,
                    model_outputs=model_outputs,
                    grasp_insights=grasp_insights,
                )
                if telemetry_packet is not None:
                    llm_output["when"] = {"start": normalized_start, "end": normalized_end}
                    llm_output["where"] = machine_ids
                else:
                    print(f"Sanitized what_happened (first 200): {str(llm_output.get('what_happened', ''))[:200]}")
                job.add_audit_entry("reason", "success", {"mode": "llm_normalized"})
            except Exception as llm_error:
                if telemetry_packet is not None:
                    job.add_audit_entry("reason", "unavailable", {"error_type": type(llm_error).__name__})
                    self.bucket_store.update_job(job)
                    return self._structured_refusal(
                        job=job, stage=WorkflowStage.REASON.value,
                        message="The existing answer model is unavailable; saved telemetry remains available as evidence.",
                        missing_items=["ANSWER_MODEL_UNAVAILABLE"],
                    )
                print(f"LLM explain FAILED, using fallback: {type(llm_error).__name__}: {str(llm_error)[:300]}")
                llm_output = self._build_explain_fallback_with_question_context(
                    question=user_question,
                    machine_ids=where_labels,
                    time_window_start=normalized_start,
                    time_window_end=normalized_end,
                    telemetry_data=telemetry_data,
                    model_outputs=model_outputs,
                    grasp_insights=grasp_insights,
                )
                job.add_audit_entry("reason", "fallback", {"error": str(llm_error)})

        job.update_stage(WorkflowStage.ENFORCE.value)

        all_pass, enforcement_report, missing_items = self._run_enforcement(
            job=job,
            output=llm_output,
            output_type=OutputType.EXPLAIN,
            request_type=RequestType.EXPLAIN.value,
            allowed_actuations=allowed_actuations,
            policy_limits={"quality": {"min": 95}, "throughput": {"min": 80}},
            constraints=constraints,
        )
        job.validation_results = enforcement_report
        if not all_pass:
            job.add_audit_entry("enforcement", "failed", enforcement_report)
            if telemetry_packet is not None:
                self.bucket_store.update_job(job)
            return self._structured_refusal(
                job=job,
                stage=WorkflowStage.ENFORCE.value,
                message="Explain output failed enforcement checks.",
                missing_items=missing_items,
                report=enforcement_report,
            )

        if telemetry_packet is not None:
            llm_output["storygame_response"] = await self.storygame.format_final_response({
                "explanation": {**llm_output, "what": llm_output.get("where", []),
                                "evidence_summary": {"description": "; ".join(telemetry_packet.evidence_lines())}},
                "evidence_summary": llm_output.get("evidence_summary", {}),
                "confidence": llm_output.get("confidence", 0),
            }, RequestType.EXPLAIN.value)
            llm_output["technical_details"] = {
                "run_id": telemetry_packet.context.run_id,
                "source": "timescale:sensor_telemetry", "evidence_ids": llm_output.get("cited_evidence_ids", []),
                "gaps": telemetry_packet.gaps(),
            }
        else:
            llm_output = self._format_operator_explain_output(
                raw_output=llm_output, question=user_question,
                telemetry_data=telemetry_data, model_outputs=model_outputs,
            )
        job.add_audit_entry("enforcement", "pass", enforcement_report)
        job.update_stage(WorkflowStage.OUTPUT.value)
        
        # Store candidate output
        job.add_candidate_output("explain", llm_output)
        
        # Stage 7-8: Output & Publish
        job.add_audit_entry("output", "success", {"output_type": "explain"})
        job.update_stage(WorkflowStage.PUBLISH.value)
        job.add_audit_entry("publish", "success", {"output_type": "explain"})
        self.bucket_store.update_job(job)
        
        # Return LLM output directly (lenient mode)
        return {
            "success": True,
            "output": llm_output,
            "job_id": job.job_id,
            "audit_trail": self._format_audit_trail(job)
        }
    
    async def handle_recommend_request(
        self,
        user_question: str,
        goal: str,
        tenant_id: str,
        plant_id: str,
        machine_ids: List[str],
        time_window_start: str,
        time_window_end: str,
        sku: Optional[str] = None,
        modeling_goals: Optional[List[str]] = None,
        telemetry_data: Optional[Dict[str, Any]] = None,
        model_outputs: Optional[Dict[str, Any]] = None,
        aas_context: Optional[Dict[str, Any]] = None,
        grasp_rl_artifacts: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """
        Process a 'Recommend' request through the agentic framework.
        
        Returns structured RecommendOutput with ranked options and constraints.
        """
        parsed_start = self._parse_time_window(time_window_start)
        parsed_end = self._parse_time_window(time_window_end)
        if parsed_end < parsed_start:
            parsed_end = parsed_start

        normalized_start = parsed_start.isoformat()
        normalized_end = parsed_end.isoformat()

        scope = JobScope(
            tenant_id=tenant_id,
            user_id="user-session",
            role="engineer",
            plant_id=plant_id,
            line_id="",
            process_area="",
            machine_ids=machine_ids,
            time_window_start=parsed_start,
            time_window_end=parsed_end,
            sku_context=sku,
            constraints={"modeling_goals": modeling_goals or [], "goal": goal},
        )

        job = self.bucket_store.create_job(scope)
        job.add_audit_entry("intake", "success", {"request_type": RequestType.RECOMMEND.value, "goal": goal})
        job.update_stage(WorkflowStage.SCOPE.value)

        missing_fields = []
        if not plant_id:
            missing_fields.append("plant_id")
        if not machine_ids:
            missing_fields.append("machine_ids")
        if not time_window_start:
            missing_fields.append("time_window_start")
        if not goal:
            missing_fields.append("goal")
        if missing_fields:
            job.add_audit_entry("scope", "failed", {"missing_fields": missing_fields})
            return self._structured_refusal(
                job=job,
                stage=WorkflowStage.SCOPE.value,
                message=f"Missing scope fields: {missing_fields}",
                missing_items=missing_fields,
            )

        job.add_audit_entry("scope", "success", {"missing_fields": []})
        job.update_stage(WorkflowStage.EVIDENCE_PLAN.value)

        evidence_plan = {
            "aas_context": True,
            "telemetry": True,
            "models": True,
            "grasp_rl": True,
            "maintenance_history": True,
        }
        job.add_audit_entry("evidence_plan", "success", evidence_plan)
        job.update_stage(WorkflowStage.RETRIEVE.value)

        telemetry_summaries = []
        if telemetry_data:
            compressor = TelemetryCompressor()
            telemetry_summaries = compressor.compress_telemetry(telemetry_data)

        aas_slices = []
        if aas_context:
            slicer = AASSlicingEngine()
            normalized_aas = self._normalize_aas_for_slicing(aas_context, machine_ids)
            aas_slices = slicer.slice_aas(normalized_aas, machine_ids)

        grasp_insights = {}
        if grasp_rl_artifacts:
            integrator = GRASPRLIntegrator()
            grasp_insights = integrator.integrate_grasp_artifacts(
                regime_segmentation=grasp_rl_artifacts.get("regimes", {}),
                feature_importance=grasp_rl_artifacts.get("feature_importance", {}),
                policy_candidates=grasp_rl_artifacts.get("policies", []),
            )

        aas_dict = {s.asset_id: s.__dict__ for s in aas_slices}
        telemetry_dict = {s.sensor_id: s.__dict__ for s in telemetry_summaries}
        job.add_evidence("aas", aas_dict)
        job.add_evidence("telemetry", telemetry_dict)
        job.add_evidence("model", model_outputs or {})
        job.add_evidence("grasp_rl", grasp_insights or {})

        asset_constraints = self._build_asset_constraints(aas_slices)
        allowed_actuations = self._build_allowed_actuations(aas_slices)
        policy_constraints = {"quality": {"min": 95}, "throughput": {"min": 80}, "energy": {"target": "optimize"}}

        constraint_builder = ConstraintBuilder()
        constraints = constraint_builder.build_constraints(
            asset_constraints=asset_constraints,
            policy_constraints=policy_constraints,
            safety_interlocks=["no_unbounded_commands"],
        )

        booster = PromptPackageBuilder()
        prompt_pkg = booster.build_package(
            aas_slices=aas_slices,
            telemetry_summaries=telemetry_summaries,
            model_outputs=model_outputs or {},
            grasp_rl_insights=grasp_insights,
            constraints=constraints,
            output_type="recommend",
        )

        job.add_audit_entry("retrieve", "success", {
            "aas_assets": len(aas_slices),
            "telemetry_signals": len(telemetry_summaries),
            "has_models": bool(model_outputs),
            "has_grasp": bool(grasp_insights),
        })
        job.update_stage(WorkflowStage.REASON.value)

        fallback_output = self._build_recommend_fallback(
            goal=goal,
            machine_ids=machine_ids,
            telemetry_data=telemetry_data,
            model_outputs=model_outputs,
            constraints=constraints,
        )

        if not aas_dict or not telemetry_dict or not model_outputs:
            llm_output = fallback_output
            job.add_audit_entry("reason", "fallback", {"reason": "insufficient_evidence"})
        else:
            try:
                llm_candidate = self._simulate_llm_recommend(
                    question=user_question,
                    goal=goal,
                    tenant_id=tenant_id,
                    plant_id=plant_id,
                    machine_ids=machine_ids,
                    time_window_start=normalized_start,
                    time_window_end=normalized_end,
                    sku=sku,
                    modeling_goals=modeling_goals or [],
                    telemetry_data=telemetry_data,
                    model_outputs=model_outputs,
                    aas_context=aas_context,
                    grasp_rl_artifacts=grasp_rl_artifacts,
                    constraints=constraints,
                    evidence_package=prompt_pkg,
                )
                if isinstance(llm_candidate, dict):
                    llm_output = fallback_output.copy()
                    llm_output["options"] = llm_candidate.get("options") or fallback_output["options"]
                    llm_output["predicted_impact"] = llm_candidate.get("predicted_impact") or fallback_output["predicted_impact"]
                    llm_output["confidence"] = llm_candidate.get("confidence", fallback_output["confidence"])
                else:
                    llm_output = fallback_output
                job.add_audit_entry("reason", "success", {"mode": "llm_normalized"})
            except Exception as llm_error:
                print(f"LLM recommend FAILED, using fallback: {type(llm_error).__name__}: {str(llm_error)[:300]}")
                llm_output = fallback_output
                job.add_audit_entry("reason", "fallback", {"error": str(llm_error)})

        job.update_stage(WorkflowStage.ENFORCE.value)
        all_pass, enforcement_report, missing_items = self._run_enforcement(
            job=job,
            output=llm_output,
            output_type=OutputType.RECOMMEND,
            request_type=RequestType.RECOMMEND.value,
            allowed_actuations=allowed_actuations,
            policy_limits=policy_constraints,
            constraints=constraints,
        )
        job.validation_results = enforcement_report
        if not all_pass:
            job.add_audit_entry("enforcement", "failed", enforcement_report)
            return self._structured_refusal(
                job=job,
                stage=WorkflowStage.ENFORCE.value,
                message="Recommend output failed enforcement checks.",
                missing_items=missing_items,
                report=enforcement_report,
            )

        job.add_candidate_output("recommend", llm_output)
        job.add_audit_entry("enforcement", "pass", enforcement_report)
        job.update_stage(WorkflowStage.OUTPUT.value)
        job.add_audit_entry("output", "success", {"output_type": "recommend"})
        job.update_stage(WorkflowStage.PUBLISH.value)
        job.add_audit_entry("publish", "success", {"output_type": "recommend"})
        self.bucket_store.update_job(job)

        return {
            "success": True,
            "output": llm_output,
            "goal": goal,
            "job_id": job.job_id,
            "audit_trail": self._format_audit_trail(job),
        }
    
    async def handle_draft_logic_request(
        self,
        user_question: str,
        goal: str,
        tenant_id: str,
        plant_id: str,
        machine_ids: List[str],
        time_window_start: Optional[str] = None,
        time_window_end: Optional[str] = None,
        sku: Optional[str] = None,
        modeling_goals: Optional[List[str]] = None,
        telemetry_data: Optional[Dict[str, Any]] = None,
        model_outputs: Optional[Dict[str, Any]] = None,
        aas_context: Optional[Dict[str, Any]] = None,
        grasp_rl_artifacts: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """
        Process a 'Draft Logic' request through the agentic framework.
        
        Returns DraftLogicOutput with structured no-code PLC template.
        STRICT: No freeform control logic allowed.
        """
        parsed_start = self._parse_time_window(time_window_start)
        parsed_end = self._parse_time_window(time_window_end)
        if parsed_end < parsed_start:
            parsed_end = parsed_start

        scope = JobScope(
            tenant_id=tenant_id,
            user_id="user-session",
            role="admin",
            plant_id=plant_id,
            line_id="",
            process_area="",
            machine_ids=machine_ids,
            time_window_start=parsed_start,
            time_window_end=parsed_end,
            sku_context=sku,
            constraints={"modeling_goals": modeling_goals or [], "goal": goal},
        )

        job = self.bucket_store.create_job(scope)
        job.add_audit_entry("intake", "success", {"request_type": RequestType.DRAFT_LOGIC.value, "goal": goal})
        job.update_stage(WorkflowStage.SCOPE.value)

        missing_fields = []
        if not plant_id:
            missing_fields.append("plant_id")
        if not machine_ids:
            missing_fields.append("machine_ids")
        if not goal:
            missing_fields.append("goal")
        if missing_fields:
            job.add_audit_entry("scope", "failed", {"missing_fields": missing_fields})
            return self._structured_refusal(
                job=job,
                stage=WorkflowStage.SCOPE.value,
                message=f"Missing scope fields: {missing_fields}",
                missing_items=missing_fields,
            )

        job.add_audit_entry("scope", "success", {"missing_fields": []})
        job.update_stage(WorkflowStage.EVIDENCE_PLAN.value)
        evidence_plan = {
            "aas_context": True,
            "telemetry": True,
            "models": True,
            "grasp_rl": True,
            "constraints": True,
        }
        job.add_audit_entry("evidence_plan", "success", evidence_plan)
        job.update_stage(WorkflowStage.RETRIEVE.value)

        telemetry_summaries = []
        if telemetry_data:
            compressor = TelemetryCompressor()
            telemetry_summaries = compressor.compress_telemetry(telemetry_data)

        aas_slices = []
        if aas_context:
            slicer = AASSlicingEngine()
            normalized_aas = self._normalize_aas_for_slicing(aas_context, machine_ids)
            aas_slices = slicer.slice_aas(normalized_aas, machine_ids)

        grasp_insights = {}
        if grasp_rl_artifacts:
            integrator = GRASPRLIntegrator()
            grasp_insights = integrator.integrate_grasp_artifacts(
                regime_segmentation=grasp_rl_artifacts.get("regimes", {}),
                feature_importance=grasp_rl_artifacts.get("feature_importance", {}),
                policy_candidates=grasp_rl_artifacts.get("policies", []),
            )

        aas_dict = {s.asset_id: s.__dict__ for s in aas_slices}
        telemetry_dict = {s.sensor_id: s.__dict__ for s in telemetry_summaries}
        job.add_evidence("aas", aas_dict)
        job.add_evidence("telemetry", telemetry_dict)
        job.add_evidence("model", model_outputs or {})
        job.add_evidence("grasp_rl", grasp_insights or {})

        asset_constraints = self._build_asset_constraints(aas_slices)
        allowed_actuations = self._build_allowed_actuations(aas_slices)
        constraint_builder = ConstraintBuilder()
        constraints = constraint_builder.build_constraints(
            asset_constraints=asset_constraints,
            policy_constraints={"quality": {"min": 95}, "throughput": {"min": 80}},
            safety_interlocks=["no_unbounded_commands"],
        )

        booster = PromptPackageBuilder()
        prompt_pkg = booster.build_package(
            aas_slices=aas_slices,
            telemetry_summaries=telemetry_summaries,
            model_outputs=model_outputs or {},
            grasp_rl_insights=grasp_insights,
            constraints=constraints,
            output_type="draft_logic",
        )

        job.add_audit_entry("retrieve", "success", {
            "aas_assets": len(aas_slices),
            "telemetry_signals": len(telemetry_summaries),
            "has_models": bool(model_outputs),
            "has_grasp": bool(grasp_insights),
        })
        job.update_stage(WorkflowStage.REASON.value)

        fallback_output = self._build_draft_logic_fallback(
            machines=machine_ids,
            allowed_actuations=allowed_actuations,
        )
        if not aas_dict or not telemetry_dict or not model_outputs:
            llm_output = fallback_output
            job.add_audit_entry("reason", "fallback", {"reason": "insufficient_evidence"})
        else:
            try:
                llm_candidate = self._simulate_llm_draft_logic(
                    question=user_question,
                    goal=goal,
                    tenant_id=tenant_id,
                    machines=machine_ids,
                    plant_id=plant_id,
                    time_window_start=time_window_start,
                    time_window_end=time_window_end,
                    sku=sku,
                    modeling_goals=modeling_goals or [],
                    telemetry_data=telemetry_data,
                    model_outputs=model_outputs,
                    aas_context=aas_context,
                    grasp_rl_artifacts=grasp_rl_artifacts,
                    constraints=constraints,
                    evidence_package=prompt_pkg,
                )
                llm_output = llm_candidate if isinstance(llm_candidate, dict) else fallback_output
                llm_output.setdefault("output_type", "draft_logic")
                llm_output.setdefault("approval_required", True)
                llm_output.setdefault("simulation_precheck_required", True)
                job.add_audit_entry("reason", "success", {"mode": "llm_normalized"})
            except Exception as llm_error:
                print(f"LLM draft_logic FAILED, using fallback: {type(llm_error).__name__}: {str(llm_error)[:300]}")
                llm_output = fallback_output
                job.add_audit_entry("reason", "fallback", {"error": str(llm_error)})

        llm_output = self._normalize_draft_logic_output(
            candidate=llm_output,
            machines=machine_ids,
            allowed_actuations=allowed_actuations,
        )

        job.update_stage(WorkflowStage.ENFORCE.value)
        all_pass, enforcement_report, missing_items = self._run_enforcement(
            job=job,
            output=llm_output,
            output_type=OutputType.DRAFT_LOGIC,
            request_type=RequestType.DRAFT_LOGIC.value,
            allowed_actuations=allowed_actuations,
            policy_limits={"quality": {"min": 95}, "throughput": {"min": 80}},
            constraints=constraints,
        )
        job.validation_results = enforcement_report
        if not all_pass:
            job.add_audit_entry("enforcement", "failed", enforcement_report)
            return self._structured_refusal(
                job=job,
                stage=WorkflowStage.ENFORCE.value,
                message="Draft logic output failed enforcement checks.",
                missing_items=missing_items,
                report=enforcement_report,
            )

        job.add_candidate_output("draft_logic", llm_output)
        job.add_audit_entry("enforcement", "pass", enforcement_report)
        job.update_stage(WorkflowStage.OUTPUT.value)
        job.add_audit_entry("output", "success", {"output_type": "draft_logic"})
        job.update_stage(WorkflowStage.PUBLISH.value)
        job.add_audit_entry("publish", "success", {"output_type": "draft_logic"})
        self.bucket_store.update_job(job)

        return {
            "success": True,
            "output": llm_output,
            "goal": goal,
            "job_id": job.job_id,
            "approval_required": True,
            "simulation_precheck_required": True,
            "audit_trail": self._format_audit_trail(job),
        }
    
    _SYSTEM_MESSAGE = (
        "You are a governed AI assistant embedded in the TAAIB vCPPS Platform Intelligence Layer, "
        "a smart manufacturing decision-support system. You operate under strict governance: "
        "every answer must be grounded in the plant evidence provided (telemetry, model outputs, "
        "AAS context, GRASP/RL artifacts). Never hallucinate data. Always directly answer the "
        "operator or engineer's question using the evidence. Use a professional, concise, "
        "plant-floor tone. When you lack evidence for a claim, say so and suggest what data to check."
    )

    def _call_llm(
        self,
        prompt: str,
        system_message: Optional[str] = None,
        max_tokens: Optional[int] = None,
    ) -> str:
        """Call the LLM API and return the text response."""
        headers = {
            "Authorization": f"Bearer {LLM_API_TOKEN}",
            "Content-Type": "application/json"
        }
        data: Dict[str, Any] = {
            "messages": [
                {"role": "system", "content": system_message or self._SYSTEM_MESSAGE},
                {"role": "user", "content": prompt},
            ]
        }
        env_max_tokens = (os.getenv("LLM_MAX_TOKENS") or "").strip()
        effective_max_tokens = max_tokens if max_tokens is not None else (
            int(env_max_tokens) if env_max_tokens.isdigit() else None
        )
        if effective_max_tokens is not None and effective_max_tokens > 0:
            data["max_tokens"] = effective_max_tokens
        timeout_seconds = float(os.getenv("LLM_TIMEOUT_SECONDS", "180"))
        if timeout_seconds <= 0:
            timeout_seconds = 180.0
        verify_tls = (os.getenv("LLM_VERIFY_TLS", "true") or "true").strip().lower() not in {"0", "false", "no"}
        try:
            response = requests.post(
                LLM_API_URL,
                headers=headers,
                json=data,
                verify=verify_tls,
                timeout=timeout_seconds,
            )
            response.raise_for_status()
            result = response.json()
            # Try multiple response formats
            if "result" in result:
                # Simple format: {"result": "..."}
                text = result["result"]
                if isinstance(text, str) and text.startswith(_LLM_PROXY_FAILURE_PREFIXES):
                    # The LLM proxy reports upstream failures (prompt too long, model down) as
                    # HTTP 200 with the error in the text. It is not an answer.
                    raise LLMProxyError(text.split(":", 1)[0])
                return text
            elif "choices" in result and len(result["choices"]) > 0:
                # OpenAI format: {"choices": [{"message": {"content": "..."}}]}
                return result["choices"][0].get("message", {}).get("content", "")
            else:
                raise ValueError("Unexpected language-model response format")
        except requests.Timeout:
            print(f"LLM API timeout after {timeout_seconds:g}s")
            raise TimeoutError(f"LLM API request timed out after {timeout_seconds:g} seconds")
        except Exception as e:
            print(f"LLM API error: {type(e).__name__}")
            raise

    def _parse_json_from_response(self, text: str) -> Dict[str, Any]:
        """Extract JSON from LLM response (handles markdown code blocks, partial JSON, trailing commas)."""
        import re
        text = text.strip()

        text = re.sub(r'^```(?:json)?\s*\n?', '', text)
        text = re.sub(r'\n?```\s*$', '', text)

        try:
            return json.loads(text)
        except json.JSONDecodeError as e:
            print(f"Direct JSON parse failed: {str(e)[:100]}, trying to extract...")

        start = text.find("{")
        if start < 0:
            raise ValueError("No JSON object found in LLM response")

        depth = 0
        end = -1
        in_string = False
        escape_next = False
        for i in range(start, len(text)):
            ch = text[i]
            if escape_next:
                escape_next = False
                continue
            if ch == '\\':
                escape_next = True
                continue
            if ch == '"':
                in_string = not in_string
                continue
            if in_string:
                continue
            if ch == '{':
                depth += 1
            elif ch == '}':
                depth -= 1
                if depth == 0:
                    end = i + 1
                    break

        if end >= 0:
            json_str = text[start:end]
        else:
            json_str = text[start:]
            print(f"LLM response truncated (depth={depth}), attempting repair...")

        for candidate in [json_str]:
            try:
                return json.loads(candidate)
            except json.JSONDecodeError:
                pass

        cleaned = re.sub(r',\s*([}\]])', r'\1', json_str)
        cleaned = re.sub(r'[\x00-\x1f]', ' ', cleaned)
        try:
            return json.loads(cleaned)
        except json.JSONDecodeError:
            pass

        repaired = self._repair_truncated_json(cleaned)
        if repaired:
            try:
                result = json.loads(repaired)
                print(f"Truncated JSON repaired successfully, keys={list(result.keys())}")
                return result
            except json.JSONDecodeError:
                pass

        print(f"JSON extraction failed after all repair attempts")
        print(f"LLM raw (first 600 chars): {text[:600]}")
        raise ValueError("Invalid JSON from LLM after all repair attempts")

    @staticmethod
    def _repair_truncated_json(text: str) -> Optional[str]:
        """Attempt to repair truncated JSON by closing open strings, arrays, and objects."""
        import re as _re
        in_string = False
        escape_next = False
        stack: list[str] = []
        last_complete_pos = 0

        for i, ch in enumerate(text):
            if escape_next:
                escape_next = False
                continue
            if ch == '\\' and in_string:
                escape_next = True
                continue
            if ch == '"':
                in_string = not in_string
                continue
            if in_string:
                continue
            if ch in ('{', '['):
                stack.append(ch)
            elif ch == '}':
                if stack and stack[-1] == '{':
                    stack.pop()
                    last_complete_pos = i + 1
            elif ch == ']':
                if stack and stack[-1] == '[':
                    stack.pop()
                    last_complete_pos = i + 1
            elif ch == ',':
                last_complete_pos = i

        if not stack and not in_string:
            return None

        repaired = text
        if in_string:
            repaired += '...(truncated)"'

        trailing = repaired.rstrip()
        if trailing.endswith(','):
            repaired = trailing[:-1]

        repaired = _re.sub(r',\s*([}\]])', r'\1', repaired)

        for opener in reversed(stack):
            repaired += ']' if opener == '[' else '}'

        return repaired

    def _simulate_llm_explain(
        self,
        question: str,
        evidence: Any,
        machine_ids: List[str],
        time_window_start: str,
        time_window_end: str,
        plant_id: str,
        sku: Optional[str],
        modeling_goals: List[str],
    ) -> Dict[str, Any]:
        """Call LLM to generate explain output with constrained JSON schema."""
        prompt_context = {
            "request_type": "explain",
            "question": question,
            "scope": {
                "plant_id": plant_id,
                "machine_ids": machine_ids,
                "time_window": {"start": time_window_start, "end": time_window_end},
                "sku": sku,
                "modeling_goals": modeling_goals,
            },
            "evidence": evidence,
        }

        prompt = f"""You are the governed GenAI assistant of a smart manufacturing intelligence platform (vCPPS).
An operator/engineer has asked you a question. You MUST directly answer their question using the plant evidence provided below.

OPERATOR QUESTION: "{question}"

PLANT CONTEXT & EVIDENCE:
{self._prompt_json(prompt_context)}

SUPPORTED QUESTION TOPICS (answer any of these using evidence):
- Throughput / production rate / line rate / output
- Anomaly detection / what happened / why / root cause analysis
- OEE (Overall Equipment Effectiveness) — availability x performance x quality
- Machine health / condition / equipment status
- Predictive maintenance / RUL / when to maintain
- Forecasting / trends / predictions / next-shift outlook
- Quality / defect rate / scrap / yield / non-conformance
- Energy / power consumption / utilities
- Operating regime / mode / steady state / transient
- Downtime / uptime / availability
- Sensor readings / telemetry patterns / signals
- Process area analysis (Mixing, Milling, Bagging, Inspection, etc.)
- Safety / compliance / constraints / interlocks / alarms
- BP/AMBP behavior profiles / drift
- SKU / product / recipe / batch performance
- Shift-to-shift or window-to-window comparison
- Plant/line status summary

INSTRUCTIONS:
1. DIRECTLY ANSWER the operator's question in the "what_happened" field. Identify which topic they are asking about and address it specifically with evidence.
2. Ground every claim in the evidence provided. Cite telemetry values, model outputs, and asset IDs.
3. Rank the most likely causes that are relevant to the question.
4. Be specific: reference actual values, scores, and time windows from the evidence.
5. Use a professional plant-floor tone — concise, actionable, no marketing language.
6. Keep JSON values clear and well-structured within the 4,096-token reply budget.

Respond with ONLY valid JSON (no markdown, no extra text):
{{
  "output_type": "explain",
  "what_happened": "2-4 sentences directly answering the question with evidence",
  "where": {json.dumps(machine_ids)},
  "when": {{"start": "{time_window_start}", "end": "{time_window_end}"}},
  "evidence_summary": {{
    "telemetry_patterns": "Key findings",
    "model_outputs": "ML model findings",
    "grasp_insights": "Regime/optimization insights"
  }},
  "likely_causes": ["cause 1", "cause 2"],
  "confidence": 0.75,
  "assumptions": ["assumption"],
  "next_checks": ["follow-up action"]
}}"""

        saved_refs = {
            f"T{index}": (getattr(item, "source_record_id", ""), getattr(item, "sensor_id", ""))
            for index, item in enumerate(
                (item for item in getattr(evidence, "telemetry_summaries", []) if getattr(item, "source_record_id", "")), start=1)
        }
        saved_ids = [record_id for record_id, _ in saved_refs.values()]
        if saved_ids:
            # Incomplete JSON replies are rejected without repair below. Record IDs are long (64 chars),
            # so the model cites short references (T1, T2, ...), which are mapped back to the record IDs before Enforcement.
            prompt += (
                "\nThis request has verified observation aggregates only. Describe these observations and their saved window; "
                "units, standard deviation, trend, health and cause are unknown. Return likely_causes as an empty list. "
                "Incomplete JSON is rejected, so return a complete, valid JSON object within the 4,096-token reply budget. "
                "Include cited_evidence_ids as a non-empty list of the short references of the "
                "observations you used, never the long record IDs. Short reference of each source_record_id: "
                + json.dumps({ref: {"source_record_id": record_id, "signal": signal} for ref, (record_id, signal) in saved_refs.items()})
            )

        response_text = self._call_llm(prompt)
        if saved_ids:
            # Reject incomplete model output without repair or raw-response logging.
            import re
            text = re.sub(r'^```(?:json)?\s*\n?', '', response_text.strip())
            text = re.sub(r'\n?```\s*$', '', text)
            result = json.loads(text)
            if not isinstance(result, dict):
                raise ValueError("Saved telemetry requires an output object")
            cited = result.get("cited_evidence_ids")
            if isinstance(cited, list):
                # An unknown reference is kept as it is, so Enforcement still rejects it.
                mapped = [saved_refs[item][0] if isinstance(item, str) and item in saved_refs else item for item in cited]
                result["cited_evidence_ids"] = [item for index, item in enumerate(mapped) if item not in mapped[:index]]
            return result
        return self._parse_json_from_response(response_text)

    
    def _simulate_llm_recommend(
        self,
        question: str,
        goal: str,
        tenant_id: str,
        plant_id: str,
        machine_ids: List[str],
        time_window_start: str,
        time_window_end: str,
        sku: Optional[str],
        modeling_goals: List[str],
        telemetry_data: Optional[Dict[str, Any]],
        model_outputs: Optional[Dict[str, Any]],
        aas_context: Optional[Dict[str, Any]],
        grasp_rl_artifacts: Optional[Dict[str, Any]],
        constraints: Dict[str, Any],
        evidence_package: Optional[Any] = None,
    ) -> Dict[str, Any]:
        """Call LLM to generate recommendations with constrained JSON schema."""
        prompt_context = {
            "request_type": "recommend",
            "question": question,
            "goal": goal,
            "scope": {
                "tenant_id": tenant_id,
                "plant_id": plant_id,
                "machine_ids": machine_ids,
                "time_window": {"start": time_window_start, "end": time_window_end},
                "sku": sku,
                "modeling_goals": modeling_goals,
            },
            "evidence": {
                "telemetry_data": telemetry_data,
                "model_outputs": model_outputs,
                "aas_context": aas_context,
                "grasp_rl_artifacts": grasp_rl_artifacts,
                "booster_package": evidence_package,
            },
            "constraints": constraints,
        }

        prompt = f"""You are the governed GenAI assistant of a smart manufacturing intelligence platform (vCPPS).
An operator/engineer has requested actionable recommendations. You MUST directly address their request.

OPERATOR REQUEST: "{question}"
GOAL: {goal}

PLANT CONTEXT & EVIDENCE:
{self._prompt_json(prompt_context)}

RECOMMENDATION AREAS (address whichever is relevant to the goal):
- Restore/improve throughput or production rate
- Reduce defects, scrap, or quality deviations
- Optimize energy consumption
- Address anomalies or abnormal operating regimes
- Preventive/predictive maintenance actions
- Improve OEE (availability, performance, quality)
- Safety compliance and constraint adherence
- Process area optimization (Mixing, Milling, Bagging, etc.)
- Regime stabilization or transition management
- SKU/recipe changeover optimization

INSTRUCTIONS:
1. Generate 2-3 ranked options that DIRECTLY address the operator's request and goal.
2. Each option must be grounded in evidence — reference specific telemetry values, anomaly scores, or model outputs.
3. Acknowledge constraints (quality bounds, actuator limits, BP/AMBP rules) for each option.
4. Assess risk level (low/medium/high) and expected impact for each option.
5. Include practical implementation steps an operator can follow.
6. Use a professional plant-floor tone — specific, actionable, no generic advice.
7. Keep JSON values concise to avoid truncation.

Respond with ONLY valid JSON (no markdown, no extra text):
{{
  "goal": "{goal}",
  "options": [
    {{
      "title": "Specific action name",
      "description": "What to do and why, grounded in evidence",
      "expected_impact": {{"throughput": "expected change", "quality": "expected change"}},
      "constraints_acknowledged": ["specific constraint"],
      "risk_level": "low|medium|high",
      "implementation_steps": ["step 1", "step 2"],
      "evidence_support": {{"key": "value"}}
    }}
  ],
  "predicted_impact": {{"summary": "Overall expected outcome"}},
  "confidence": 0.80
}}"""

        response_text = self._call_llm(prompt)
        return self._parse_json_from_response(response_text)
    
    def _simulate_llm_draft_logic(
        self,
        question: str,
        goal: str,
        tenant_id: str,
        machines: List[str],
        plant_id: str,
        time_window_start: Optional[str],
        time_window_end: Optional[str],
        sku: Optional[str],
        modeling_goals: List[str],
        telemetry_data: Optional[Dict[str, Any]],
        model_outputs: Optional[Dict[str, Any]],
        aas_context: Optional[Dict[str, Any]],
        grasp_rl_artifacts: Optional[Dict[str, Any]],
        constraints: Dict[str, Any],
        evidence_package: Optional[Any] = None,
    ) -> Dict[str, Any]:
        """Call LLM to generate draft PLC logic with constrained JSON schema."""
        machines_str = ", ".join(machines) if machines else "all"
        prompt_context = {
            "request_type": "draft_logic",
            "question": question,
            "goal": goal,
            "scope": {
                "tenant_id": tenant_id,
                "plant_id": plant_id,
                "machine_ids": machines,
                "time_window": {"start": time_window_start, "end": time_window_end},
                "sku": sku,
                "modeling_goals": modeling_goals,
            },
            "evidence": {
                "telemetry_data": telemetry_data,
                "model_outputs": model_outputs,
                "aas_context": aas_context,
                "grasp_rl_artifacts": grasp_rl_artifacts,
                "booster_package": evidence_package,
            },
            "constraints": constraints,
        }
        prompt = f"""You are the governed GenAI assistant of a smart manufacturing intelligence platform (vCPPS).
An engineer has requested a draft no-code PLC logic template. You MUST address their specific request.

ENGINEER REQUEST: "{question}"
GOAL: {goal}
TARGET MACHINES: {machines_str}

PLANT CONTEXT & EVIDENCE:
{self._prompt_json(prompt_context)}

LOGIC TEMPLATE CATEGORIES (address whichever applies to the goal):
- Throughput stabilization / line rate control
- Anomaly response / automatic mitigation
- Quality gate enforcement / defect prevention
- Energy optimization / load balancing
- Clogging/blockage prevention (e.g., Bagging, Milling)
- Temperature/pressure regulation
- Predictive maintenance trigger logic
- Safety interlock verification
- Regime transition management
- SKU/recipe changeover sequencing

INSTRUCTIONS:
1. Generate a structured, bounded PLC logic template that addresses the engineer's specific goal.
2. Use ONLY sensor-trigger-action pairs — NO freeform control code.
3. All thresholds must be bounded and grounded in the evidence (telemetry values, anomaly thresholds).
4. Include rollback conditions and safety interlocks — this is mandatory for governance.
5. Reference actual sensor IDs and actuator IDs from the evidence where possible.
6. Always require simulation pre-check and human approval.
7. Keep JSON values concise to avoid truncation.

Respond with ONLY valid JSON (no markdown, no extra text):
{{
  "target_machines": {json.dumps(machines)},
  "sensor_triggers": [{{"sensor_id": "sensor_from_evidence", "condition": "greater_than|less_than", "threshold": 75.0, "holdoff": 60, "bounded": true}}],
  "actuator_actions": [{{"actuator_id": "actuator_from_evidence", "action": "increase|decrease|set", "value": 15.0, "duration": 300, "bounded": true}}],
  "timing_rules": {{"debounce_seconds": 60, "cooldown_seconds": 300, "dwell_seconds": 180}},
  "rollback_conditions": ["specific condition from evidence"],
  "safety_interlocks": ["specific safety rule"],
  "simulation_precheck_required": true,
  "approval_required": true
}}"""

        response_text = self._call_llm(prompt)
        return self._parse_json_from_response(response_text)

    @staticmethod
    def _workbench_token_counter() -> Optional[Any]:
        """Return an embeddings /tokenize counter when EMBEDDINGS_URL is configured on ws-c."""
        embeddings_url = (os.getenv("EMBEDDINGS_URL") or "").strip().rstrip("/")
        if not embeddings_url:
            return None

        def _count(text: str) -> int:
            resp = requests.post(
                f"{embeddings_url}/tokenize",
                json={"texts": [text]},
                timeout=float(os.getenv("WORKBENCH_TOKENIZE_TIMEOUT_SECONDS", "2.0")),
            )
            resp.raise_for_status()
            counts = resp.json().get("counts")
            if not isinstance(counts, list) or not counts or not isinstance(counts[0], int):
                raise ValueError("Invalid /tokenize response payload")
            return counts[0]

        return _count

    def compose_workbench_answer(
        self,
        question: str,
        tenant_id: str,
        vcpps_id: str,
        evidence: List[Dict[str, Any]],
        gaps: List[Dict[str, Any]],
        selected_sources: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        """Compose a cited answer for the Five-Source Workbench through StoryGame and Enforcement."""
        answer = self.storygame.compose_grounded_answer(
            question=question,
            scope={"tenant_id": tenant_id, "vcpps_id": vcpps_id},
            evidence=evidence,
            gaps=gaps,
            generate=lambda prompt: self._call_llm(prompt, system_message=GROUNDED_ANSWER_SYSTEM_MESSAGE),
            validate_citations=self.enforcement.validate_citations,
            selected_sources=selected_sources,
        )
        return {**asdict(answer), "prompt_version": GROUNDED_ANSWER_PROMPT_VERSION}

    @staticmethod
    def _require_workbench_actor(request):
        from taaib_workbench.integration.ws_a_security import SessionActor
        if (not isinstance(request.actor, SessionActor) or not request.actor._identity_headers
                or request.actor.tenant_id != request.context.tenant_id):
            raise PermissionError("Verified platform identity is required")

    async def plan_workbench(self, request):
        """Existing Director owns source choice; ws-d remains a retrieval tool."""
        from taaib_workbench.core.ids import new_correlation_id, new_request_id
        from taaib_workbench.domain.models import QueryPlanResponse
        self._require_workbench_actor(request)
        availability = await self.helpers.workbench_health(request)
        plan = await self.director.plan_sources(request, availability)
        return QueryPlanResponse(correlation_id=new_correlation_id(),
            request_id=request.request_id or new_request_id(), context=request.context,
            availability=availability, plan=plan)

    async def execute_workbench(self, request):
        """One existing Agentic lifecycle, with Helpers, Buckets and release gates.

        The Seed execution controller is not called from this path. Its source
        transports, policy utilities and response contracts remain infrastructure.
        """
        from taaib_workbench.domain.models import AnswerRecord, GapRecord, PolicyDecision, QueryExecutionResponse, ReplayRecord
        from taaib_workbench.core.ids import new_request_id
        self._require_workbench_actor(request)
        self.bucket_store.check_workbench_capacity(int(os.getenv("WORKBENCH_MAX_ACTIVE_JOBS", "1000")))
        context = request.context
        now = datetime.now().replace(tzinfo=None)
        window = context.time_window
        job = self.bucket_store.create_job(JobScope(
            tenant_id=context.tenant_id, user_id=request.actor.user_id, role="operator",
            plant_id=context.vcpps_id, line_id=context.vcpps_id, process_area="", machine_ids=[],
            time_window_start=window.start if window and window.start else now,
            time_window_end=window.end if window and window.end else now,
            constraints={"workbench_context": context.model_dump(mode="json"), "run_id": context.run_id}))
        correlation_id = job.job_id
        job.add_audit_entry("intake", "success", {"request_type": "workbench"})
        job.update_stage(WorkflowStage.SCOPE.value)
        try:
            job.update_stage(WorkflowStage.EVIDENCE_PLAN.value)
            availability = await self.helpers.workbench_health(request)
            plan = await self.director.plan_sources(request, availability)
            job.add_audit_entry("director", "success", {"plan": plan.model_dump(mode="json")})
            job.update_stage(WorkflowStage.RETRIEVE.value)
            plan, evidence, traces, policies, gaps = await self.helpers.retrieve_workbench(
                request, plan, correlation_id, self.utils)
            # Retain the original scoped evidence in the existing job, including
            # rejected observations for inspection; only permitted evidence reaches Booster.
            self.bucket_store.retain_workbench(correlation_id, evidence, context)
            job.validation_results["source_evidence"] = [item.model_dump(mode="json") for item in evidence]
            job.add_audit_entry("helpers", "success", {"evidence_ids": [item.evidence_id for item in evidence]})
            pre_policy, pre_gaps, permitted = self.enforcement.evaluate_workbench(request, plan, evidence)
            policies.extend(pre_policy)
            gaps.extend(pre_gaps)
            for item in evidence:
                if item.evidence_id not in {e.evidence_id for e in permitted}:
                    item.rejected_reason = item.rejected_reason or "PRE_ANSWER_WITHHELD"
            job.update_stage(WorkflowStage.REASON.value)
            packet = PromptPackageBuilder.build_workbench_packet(
                request, permitted, token_counter=self._workbench_token_counter()
            )
            released_ids = {item["evidence_id"] for item in packet["evidence"]}
            released = [item for item in permitted if item.evidence_id in released_ids]
            if packet["omitted_evidence_ids"]:
                gaps.append(GapRecord(code="EVIDENCE_BUDGET_LIMIT", message="Evidence exceeded the bounded answer context.", required=True, severity="error"))
            if any(g.required and g.severity in {"error", "critical"} for g in gaps):
                answer = AnswerRecord(text="An answer was withheld because required evidence is missing or was rejected.",
                    outcome="no_evidence", safe_next_step="Review the source gaps and selected workflow.")
            else:
                rows = [{"evidence_id": item.evidence_id, "source": item.source.value,
                         "source_ref": item.source_ref, "summary": item.summary,
                         "citations": [c.model_dump(mode="json") for c in item.citations],
                         "document_title": item.structured_data.get("doc_title"),
                         "confidence": item.confidence, "freshness_class": item.freshness_class.value,
                         "reality_class": item.structured_data.get("realityClass")} for item in released]
                selected_codes = [d.source.value for d in plan.decisions if d.selected]
                result = await asyncio.to_thread(self.compose_workbench_answer,
                    request.question, context.tenant_id, context.vcpps_id, rows,
                    [g.model_dump(mode="json") for g in gaps], selected_codes)
                answer = AnswerRecord.model_validate(result)
                gaps.extend(GapRecord.model_validate(g) for g in result.get("gaps", []))
            job.update_stage(WorkflowStage.ENFORCE.value)
            passed = self.enforcement.validate_workbench_answer(answer, released_ids)
            from taaib_workbench.domain.enums import SourceCode
            infrastructure = self.helpers.workbench_infrastructure()
            erp = infrastructure.invocation.adapters.get(SourceCode.ERP)
            if passed and answer.outcome in {"answered", "extractive"}:
                from taaib_workbench.integration.document_governance import check_documents
                governance_trace, governance_policy, governance_gaps = await check_documents(erp,
                    evidence=released, context=context, actor=request.actor,
                    correlation_id=correlation_id, phase="release")
                traces.extend(governance_trace)
                policies.extend(governance_policy)
                gaps.extend(governance_gaps)
                if governance_gaps:
                    passed = False
                    from taaib_workbench.domain.enums import EligibilityState, PolicyResultState, SourceLifecycleState
                    for decision in plan.decisions:
                        if decision.source == SourceCode.RAG_DOCUMENTS:
                            decision.eligible = EligibilityState.INELIGIBLE
                            decision.policy_result = PolicyResultState.BLOCKED
                            decision.state = SourceLifecycleState.BLOCKED
                    # Replace any prompt-time copies in Buckets before retaining replay.
                    self.bucket_store.retain_workbench(correlation_id, evidence, context)
                    job.validation_results["source_evidence"] = [item.model_dump(mode="json") for item in evidence]
            if (passed and answer.outcome in {"answered", "extractive"}
                    and callable(getattr(erp, "record_use", None))
                    and any(decision.source == SourceCode.ERP and decision.selected and decision.required for decision in plan.decisions)
                    and not any(item.source == SourceCode.ERP and item.evidence_id in answer.cited_evidence_ids for item in released)):
                passed = False
                gaps.append(GapRecord(code="ERP_REQUIRED_CITATION_MISSING", source=SourceCode.ERP,
                    required=True, severity="error", message="The answer did not cite its required ERP business evidence."))
            policies.append(PolicyDecision(policy_id="existing-agentic-post-answer",
                result="allowed" if passed else "blocked", reason_code="POST_ANSWER_ALLOWED" if passed else "POST_ANSWER_BLOCKED",
                message="Existing Enforcement checked released answer references."))
            if not passed:
                gaps.append(GapRecord(code="ANSWER_NOT_GROUNDED", required=True, severity="error",
                    message="Answer references were rejected by Enforcement."))
                answer = AnswerRecord(text="The answer was withheld by Enforcement.", outcome="no_evidence")
            cited = set(answer.cited_evidence_ids)
            for item in evidence:
                item.contributed = item.evidence_id in cited
            for decision in plan.decisions:
                decision.contributed = any(e.source == decision.source and e.contributed for e in evidence)
            # ERP callbacks record only the final validated cited set. Replay
            # returns the retained record and never repeats external callbacks.
            erp_evidence = [item for item in evidence if item.source == SourceCode.ERP and item.contributed]
            if erp_evidence and callable(getattr(erp, "record_use", None)):
                audit_traces, audit_gaps = await erp.record_use(context=context, actor=request.actor,
                    correlation_id=correlation_id, evidence=erp_evidence)
                traces.extend(audit_traces)
                gaps.extend(audit_gaps)
                policies.append(PolicyDecision(policy_id="erp-evidence-use", source=SourceCode.ERP,
                    result="blocked" if audit_gaps else "allowed",
                    reason_code="ERP_AUDIT_FAILED" if audit_gaps else "ERP_AUDIT_CONFIRMED",
                    message="ERP evidence-use callbacks checked before answer release."))
                if audit_gaps:
                    answer = AnswerRecord(text="The answer was withheld because ERP evidence-use recording was not confirmed.", outcome="no_evidence")
                    for item in evidence:
                        item.contributed = False
                    for decision in plan.decisions:
                        decision.contributed = False
            response = QueryExecutionResponse(correlation_id=correlation_id,
                request_id=request.request_id or new_request_id(), context=context,
                availability=availability, plan=plan, trace=traces, evidence=evidence,
                policy_decisions=policies, gaps=gaps, answer=answer,
                sufficiency=infrastructure.sufficiency.evaluate(plan, evidence, gaps))
            replay = ReplayRecord(**response.model_dump(), question=request.question,
                release_version=infrastructure.settings.release_version,
                service_version=infrastructure.settings.release_version,
                model_route=infrastructure.settings.model_route, ui_version=infrastructure.settings.ui_version)
            job.validation_results["workbench_record"] = replay.model_dump(mode="json")
            job.add_candidate_output("workbench", answer.model_dump(mode="json"))
            job.add_audit_entry("enforcement", "pass" if passed else "blocked", {"cited_evidence_ids": answer.cited_evidence_ids})
            job.update_stage(WorkflowStage.OUTPUT.value)
            self.bucket_store.update_job(job)
            return response
        except Exception as exc:
            job.add_audit_entry("workbench", "unavailable", {"error_type": type(exc).__name__})
            self.bucket_store.update_job(job)
            raise

    def workbench_record(self, correlation_id):
        """Memory-lifetime replay only; callers must reauthorize the stored scope."""
        state, value = self.workbench_replay(correlation_id)
        return value if state == "available" else None

    def workbench_replay(self, correlation_id):
        """Replay state of a Workbench record kept in this process.

        Returns ("available", ReplayRecord with expires_at), ("expired", recorded
        ContextSpine) or ("missing", None). Records live in memory for the job TTL
        and are lost on restart. Callers must authorise the returned scope before
        revealing either the record or that it expired.
        """
        from datetime import timedelta, timezone
        from taaib_workbench.domain.models import ContextSpine, ReplayRecord
        job = self.bucket_store.get_job(correlation_id)
        if job and "workbench_record" in job.validation_results:
            if job.is_stale():
                return "expired", ContextSpine.model_validate(job.validation_results["workbench_record"]["context"])
            record = ReplayRecord.model_validate(job.validation_results["workbench_record"])
            expires = (job.last_updated_at + timedelta(seconds=job.ttl_seconds)).replace(tzinfo=timezone.utc)
            return "available", record.model_copy(update={"expires_at": expires})
        expired = getattr(self.bucket_store, "expired_workbench_context", None)
        context = expired(correlation_id) if callable(expired) else None
        if context:
            return "expired", ContextSpine.model_validate(context)
        return "missing", None

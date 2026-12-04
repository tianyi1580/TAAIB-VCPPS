"""
Module 3: AgenticBooster (Context Builder + Evidence Compressor)

The Booster prepares the best possible model-grounded prompt package for the LLM by:
- Selecting relevant AAS slices (only relevant assets)
- Compressing telemetry into digestible summaries
- Injecting descriptive model outputs
- Injecting GRASP+RL outputs (regimes, feature importance, learned policies)
- Attaching constraints (allowed triggers, actuator bounds, safety rules)
- Selecting the right output schema (explain vs recommend vs draft logic template)

LLMs fail in manufacturing when fed too much raw telemetry, no constraints,
unstable identifiers, or no required output structure. The Booster solves this.
"""

from typing import Dict, Any, List, Optional
from dataclasses import dataclass
from datetime import datetime


@dataclass
class TelemetrySummary:
    """Compressed telemetry representation."""
    sensor_id: str
    mean_value: float
    std_dev: float
    min_value: float
    max_value: float
    trend: str  # "stable", "increasing", "decreasing"
    anomaly_score: Optional[float] = None
    spike_events: List[Dict] = None
    missingness_percent: float = 0.0


@dataclass(kw_only=True)
class ObservedTelemetrySummary(TelemetrySummary):
    """Window aggregates retain their provenance; unknown spread/trend stay unknown."""
    std_dev: Optional[float] = None
    trend: str = "unknown"
    missingness_percent: Optional[float] = None
    sample_count: int = 0
    source_ref: str = "timescale:sensor_telemetry"
    source_record_id: str = ""
    run_id: str = ""
    observed_at: str = ""
    time_window: Optional[Dict[str, str]] = None
    unit: Optional[str] = None


@dataclass
class AASSlice:
    """A relevant slice of the AAS for context."""
    asset_id: str
    asset_name: str
    asset_type: str
    parent_asset: Optional[str] = None
    properties: Dict[str, Any] = None
    allowed_actuations: List[str] = None
    constraints: Dict[str, Any] = None


@dataclass
class PromptPackage:
    """The complete, optimized prompt package ready for LLM."""
    aas_context: List[AASSlice]
    telemetry_summaries: List[TelemetrySummary]
    model_outputs: Dict[str, Any]
    grasp_rl_insights: Dict[str, Any]
    constraints_and_rules: Dict[str, Any]
    output_schema: Dict[str, Any]
    system_prompt: str
    user_question_template: str


class TelemetryCompressor:
    """Compresses raw telemetry data into statistical summaries."""

    @staticmethod
    def from_saved_window(packet) -> List[ObservedTelemetrySummary]:
        return [ObservedTelemetrySummary(
            sensor_id=f"{item.process_area_id}::{item.machine_id}::{item.signal_type}::{item.signal_id}",
            mean_value=item.mean, min_value=item.min, max_value=item.max,
            sample_count=item.points, source_record_id=item.id, run_id=packet.context.run_id,
            observed_at=item.observed_at.isoformat(),
            time_window=packet.context.time_window.model_dump(mode="json"),
        ) for item in packet.items]
    
    @staticmethod
    def compress_telemetry(
        telemetry_data: Dict[str, Any],
        sensor_metadata: Dict[str, Any] = None
    ) -> List[TelemetrySummary]:
        """
        Compress raw telemetry into statistical summaries.
        Handles both single values and lists of values from sensors.
        
        Args:
            telemetry_data: Dict of sensor_id -> value(s) (can be single value or list)
            sensor_metadata: Optional metadata about sensors
        
        Returns:
            List of TelemetrySummary objects
        """
        summaries = []
        
        for sensor_id, value in telemetry_data.items():
            if value is None:
                continue
            
            # Normalize to list format (handle both single values and lists)
            if isinstance(value, (list, tuple)):
                values = [float(v) for v in value if v is not None]
            else:
                # Single value: treat as a 1-element list
                try:
                    values = [float(value)]
                except (ValueError, TypeError):
                    # Skip non-numeric values
                    continue
            
            if not values:
                continue
            
            # Calculate statistics
            import statistics
            mean = statistics.mean(values)
            stdev = statistics.stdev(values) if len(values) > 1 else 0.0
            min_val = min(values)
            max_val = max(values)
            
            # Determine trend (simple: compare first half vs second half)
            mid = len(values) // 2
            first_half_mean = statistics.mean(values[:mid]) if mid > 0 else mean
            second_half_mean = statistics.mean(values[mid:]) if mid < len(values) else mean
            
            if second_half_mean > first_half_mean * 1.05:
                trend = "increasing"
            elif second_half_mean < first_half_mean * 0.95:
                trend = "decreasing"
            else:
                trend = "stable"
            
            summary = TelemetrySummary(
                sensor_id=sensor_id,
                mean_value=round(mean, 2),
                std_dev=round(stdev, 2),
                min_value=round(min_val, 2),
                max_value=round(max_val, 2),
                trend=trend,
                spike_events=[]
            )
            summaries.append(summary)
        
        return summaries


class AASSlicingEngine:
    """Slices and filters the AAS to include only relevant assets."""
    
    @staticmethod
    def slice_aas(
        full_aas: Dict[str, Any],
        target_machine_ids: List[str],
        include_related: bool = True
    ) -> List[AASSlice]:
        """
        Slice the AAS to extract relevant assets.
        
        Args:
            full_aas: Complete AAS structure
            target_machine_ids: List of machine IDs to include
            include_related: Whether to include parent/child assets
        
        Returns:
            List of AASSlice objects
        """
        slices = []
        
        # Extract target assets
        for machine_id in target_machine_ids:
            if machine_id in full_aas:
                asset_data = full_aas[machine_id]
                
                aas_slice = AASSlice(
                    asset_id=machine_id,
                    asset_name=asset_data.get("name", machine_id),
                    asset_type=asset_data.get("type", "machine"),
                    parent_asset=asset_data.get("parent"),
                    properties=asset_data.get("properties", {}),
                    allowed_actuations=asset_data.get("allowed_actuations", []),
                    constraints=asset_data.get("constraints", {})
                )
                slices.append(aas_slice)
        
        return slices


class GRASPRLIntegrator:
    """Integrates GRASP+RL artifacts into the prompt package."""
    
    @staticmethod
    def integrate_grasp_artifacts(
        regime_segmentation: Dict[str, Any],
        feature_importance: Dict[str, float],
        policy_candidates: List[Dict[str, Any]],
        model_name: str = "descriptive_model"
    ) -> Dict[str, Any]:
        """
        Integrate GRASP+RL outputs as structured intelligence artifacts.
        
        Args:
            regime_segmentation: "Good run vs bad run" operating modes
            feature_importance: Which sensors/features matter most
            policy_candidates: Suggested parameter adjustments under constraints
            model_name: Name of the descriptive model
        
        Returns:
            Dict with integrated artifacts
        """
        return {
            "regime_segmentation": regime_segmentation,
            "feature_importance": feature_importance,
            "policy_candidates": policy_candidates,
            "model_source": model_name,
            "integration_timestamp": datetime.utcnow().isoformat()
        }


class ConstraintBuilder:
    """Builds constraint and rule specifications for the prompt."""
    
    @staticmethod
    def build_constraints(
        asset_constraints: Dict[str, Any],
        policy_constraints: Dict[str, Any],
        safety_interlocks: List[str]
    ) -> Dict[str, Any]:
        """
        Build the complete constraints dictionary.
        
        Args:
            asset_constraints: Bounds from assets (e.g., actuator ranges)
            policy_constraints: Quality, energy, throughput limits
            safety_interlocks: Safety rules (e.g., "no unbounded commands")
        
        Returns:
            Complete constraints dict
        """
        return {
            "asset_constraints": asset_constraints,
            "policy_constraints": policy_constraints,
            "safety_interlocks": safety_interlocks,
            "no_freeform_logic": True,
            "require_evidence": True,
            "require_audit_trail": True
        }


class OutputSchemaBuilder:
    """Builds the schema for desired LLM output."""
    
    @staticmethod
    def build_explain_schema() -> Dict[str, Any]:
        """Schema for 'Explain' output."""
        return {
            "type": "object",
            "properties": {
                "what_happened": {"type": "string"},
                "where": {"type": "array", "items": {"type": "string"}},
                "when": {"type": "object", "properties": {"start": {"type": "string"}, "end": {"type": "string"}}},
                "evidence_summary": {"type": "object"},
                "likely_causes": {"type": "array", "items": {"type": "object"}},
                "confidence": {"type": "number", "minimum": 0, "maximum": 1},
                "assumptions": {"type": "array", "items": {"type": "string"}},
                "next_checks": {"type": "array", "items": {"type": "string"}}
            },
            "required": ["what_happened", "where", "when", "evidence_summary", "likely_causes", "confidence"]
        }
    
    @staticmethod
    def build_recommend_schema() -> Dict[str, Any]:
        """Schema for 'Recommend' output."""
        return {
            "type": "object",
            "properties": {
                "goal": {"type": "string"},
                "options": {"type": "array", "items": {"type": "object"}},
                "constraints_acknowledged": {"type": "array", "items": {"type": "string"}},
                "predicted_impact": {"type": "object"},
                "validation_checklist": {"type": "array", "items": {"type": "string"}},
                "confidence": {"type": "number", "minimum": 0, "maximum": 1}
            },
            "required": ["goal", "options", "constraints_acknowledged"]
        }
    
    @staticmethod
    def build_draft_logic_schema() -> Dict[str, Any]:
        """Schema for 'Draft Logic' output (No-code PLC template)."""
        return {
            "type": "object",
            "properties": {
                "target_machines": {"type": "array", "items": {"type": "string"}},
                "sensor_triggers": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "sensor_id": {"type": "string"},
                            "condition": {"type": "string"},
                            "threshold": {"type": "number"},
                            "bounded": {"type": "boolean"}
                        }
                    }
                },
                "actuator_actions": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "actuator_id": {"type": "string"},
                            "action": {"type": "string"},
                            "bounded": {"type": "boolean"}
                        }
                    }
                },
                "timing_rules": {"type": "object"},
                "rollback_conditions": {"type": "array", "items": {"type": "string"}},
                "safety_interlocks": {"type": "array", "items": {"type": "string"}},
                "simulation_precheck_required": {"type": "boolean"},
                "approval_required": {"type": "boolean"}
            },
            "required": [
                "target_machines", "sensor_triggers", "actuator_actions",
                "safety_interlocks", "approval_required"
            ]
        }


class PromptPackageBuilder:
    """Assembles all components into a complete prompt package."""
    
    @staticmethod
    def build_package(
        aas_slices: List[AASSlice],
        telemetry_summaries: List[TelemetrySummary],
        model_outputs: Dict[str, Any],
        grasp_rl_insights: Dict[str, Any],
        constraints: Dict[str, Any],
        output_type: str = "explain"
    ) -> PromptPackage:
        """
        Build the complete prompt package.
        
        Args:
            aas_slices: Relevant AAS assets
            telemetry_summaries: Compressed telemetry
            model_outputs: Anomaly/forecast/PdM outputs
            grasp_rl_insights: GRASP+RL artifacts
            constraints: Safety, policy, and control constraints
            output_type: "explain", "recommend", or "draft_logic"
        
        Returns:
            Complete PromptPackage
        """
        
        # Choose output schema
        if output_type == "recommend":
            output_schema = OutputSchemaBuilder.build_recommend_schema()
        elif output_type == "draft_logic":
            output_schema = OutputSchemaBuilder.build_draft_logic_schema()
        else:
            output_schema = OutputSchemaBuilder.build_explain_schema()
        
        # Build system prompt
        system_prompt = _build_system_prompt(output_type)
        
        # Build user question template
        user_question_template = _build_user_template(output_type)
        
        return PromptPackage(
            aas_context=aas_slices,
            telemetry_summaries=telemetry_summaries,
            model_outputs=model_outputs,
            grasp_rl_insights=grasp_rl_insights,
            constraints_and_rules=constraints,
            output_schema=output_schema,
            system_prompt=system_prompt,
            user_question_template=user_question_template
        )

    @staticmethod
    def build_workbench_packet(request, evidence, token_counter=None):
        """Budget the exact JSON released to StoryGame, including citation metadata."""
        import json
        import os
        # Aligned with llama-server --ctx-size 32768 and spark-api MISTRAL_MAX_TOKENS=4096 (~28.6k input tokens).
        budget = int(os.getenv("WORKBENCH_EVIDENCE_TOKEN_BUDGET", "16384") if token_counter else
                     os.getenv("WORKBENCH_EVIDENCE_BYTE_BUDGET", "65536"))
        if budget <= 0:
            raise ValueError("Workbench evidence budget must be positive")
        # UTF-8 byte count is a conservative bound, explicitly not a token estimate.
        count = token_counter or (lambda value: len(value.encode("utf-8")))
        packet = {"evidence": [], "citation_map": {}, "omitted_evidence_ids": [],
                  "budget": budget, "budget_unit": "tokens" if token_counter else "utf8_bytes"}
        prepared_rows = []
        for item in evidence:
            if item.rejected_reason:
                continue
            row = item.model_dump(mode="json", exclude_none=True)
            # Strip envelope transport boilerplate and raw payloads so 4- and 5-source
            # queries are measured on prompt-relevant fields rather than redundant metadata.
            filtered_structured = {
                key: value
                for key, value in row.get("structured_data", {}).items()
                if key in {
                    "doc_title",
                    "doc_id",
                    "realityClass",
                    "reality_class",
                    "searched_scope",
                    "provenance",
                    "provenance_mode",
                    "provenance_modes",
                }
            }
            compact_citations = [
                {
                    k: v
                    for k, v in citation.items()
                    if k in {"label", "source_ref", "page", "uri"} and v is not None
                }
                for citation in row.get("citations", [])
                if isinstance(citation, dict)
            ]
            compact_row = {
                key: value
                for key, value in {
                    "evidence_id": row.get("evidence_id"),
                    "source": row.get("source"),
                    "capability": row.get("capability"),
                    "source_ref": row.get("source_ref"),
                    "summary": row.get("summary"),
                    "confidence": row.get("confidence"),
                    "freshness_class": row.get("freshness_class"),
                    "citations": compact_citations or None,
                    "structured_data": filtered_structured or None,
                }.items()
                if value is not None
            }
            prepared_rows.append((item.evidence_id, compact_row))
        if not prepared_rows:
            return packet
        all_rows = [compact_row for _, compact_row in prepared_rows]
        try:
            full_size = count(json.dumps(all_rows, ensure_ascii=False))
        except Exception:
            # A failed tokenizer never releases an unbounded or inconsistently measured packet.
            return PromptPackageBuilder.build_workbench_packet(request, evidence, token_counter=None)
        if full_size <= budget:
            packet["evidence"] = all_rows
            packet["citation_map"] = {
                str(idx): evidence_id for idx, (evidence_id, _) in enumerate(prepared_rows, 1)
            }
            return packet
        for evidence_id, compact_row in prepared_rows:
            candidate = [*packet["evidence"], compact_row]
            try:
                size = count(json.dumps(candidate, ensure_ascii=False))
            except Exception:
                return PromptPackageBuilder.build_workbench_packet(request, evidence, token_counter=None)
            if size > budget:
                packet["omitted_evidence_ids"].append(evidence_id)
                continue
            packet["evidence"] = candidate
            packet["citation_map"][str(len(candidate))] = evidence_id
        return packet


def _build_system_prompt(output_type: str) -> str:
    """Build the system prompt for given output type."""
    base_prompt = """You are an expert manufacturing AI assistant integrated into the TAAIB-vCPPS Intelligence Layer.
Your role is to provide governed, AAS-grounded, model-assisted recommendations.

CRITICAL RULES:
1. NEVER hallucinate. Only use provided evidence.
2. Always cite asset IDs, telemetry windows, and model outputs.
3. Respect all safety constraints and operational bounds.
4. For logic templates: use ONLY bounded sensor triggers and actuator actions.
5. Always include confidence levels and assumptions.
6. Provide audit trail pointers for all recommendations."""
    
    if output_type == "recommend":
        return base_prompt + "\n\nYou must provide ranked options with tradeoffs and evidence support."
    elif output_type == "draft_logic":
        return base_prompt + "\n\nYou must generate ONLY structured no-code logic templates with explicit triggers, interlocks, and rollback conditions."
    else:
        return base_prompt + "\n\nYou must cite evidence (telemetry, models, AAS constraints) for explanations."


def _build_user_template(output_type: str) -> str:
    """Build the user question template for given output type."""
    if output_type == "recommend":
        return "Based on the evidence provided, what are your top 3-5 ranked recommendations to {goal}, and what are the tradeoffs?"
    elif output_type == "draft_logic":
        return "Based on the evidence provided, draft a no-code PLC logic template to {goal} with explicit triggers, bounds, and interlocks."
    else:
        return "Explain what happened with {asset} during {time_window} based on the evidence provided."

"""
Output Contracts

Defines the formal output contracts for GenAI responses.
These are the "definition of done" outputs that must be validated by Enforcement.

Three output types:
1. "Explain" output (human-facing) - What happened, where, when, why, evidence, confidence
2. "Recommend" output (human-facing + action-ready) - Goal, options, constraints, impact, validation checklist
3. "Draft Logic" output (machine-facing) - Structured no-code PLC logic template
"""

from typing import Dict, Any, List, Optional
from dataclasses import dataclass
from enum import Enum


class OutputType(Enum):
    """Types of outputs the system can produce."""
    EXPLAIN = "explain"
    RECOMMEND = "recommend"
    DRAFT_LOGIC = "draft_logic"


# ==================== EXPLAIN OUTPUT ====================

@dataclass
class ExplainOutput:
    """
    Explain output contract.
    
    Answers: "What happened and why?"
    Audience: Operator / Engineer (human-readable)
    """
    
    what_happened: str  # Description of the issue/event
    where: List[str]    # Asset IDs / names affected
    when: Dict[str, str]  # {"start": ISO_timestamp, "end": ISO_timestamp}
    
    evidence_summary: Dict[str, Any]  # Telemetry patterns + model outputs + GRASP insights
    likely_causes: List[Dict[str, Any]]  # Ranked causes with explanations
    
    confidence: float  # 0-1, confidence in this explanation
    assumptions: List[str]  # What we're assuming to be true
    
    next_checks: List[str]  # What to inspect next (optional)
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "output_type": "explain",
            "what_happened": self.what_happened,
            "where": self.where,
            "when": self.when,
            "evidence_summary": self.evidence_summary,
            "likely_causes": self.likely_causes,
            "confidence": self.confidence,
            "assumptions": self.assumptions,
            "next_checks": self.next_checks
        }


# ==================== RECOMMEND OUTPUT ====================

@dataclass
class RecommendedOption:
    """A single recommendation option."""
    title: str  # Title of this option
    description: str  # What this option does
    expected_impact: Dict[str, Any]  # Impact on KPIs (throughput, defects, etc.)
    constraints_acknowledged: List[str]  # Safety/quality/policy constraints
    risk_level: str  # "low", "medium", "high"
    implementation_steps: List[str]  # How to implement
    evidence_support: Dict[str, Any]  # Which evidence supports this


@dataclass
class RecommendOutput:
    """
    Recommend output contract.
    
    Answers: "What should we change and why?"
    Audience: Operator / Engineer (action-ready)
    """
    
    goal: str  # What we're trying to achieve (e.g., "restore_throughput")
    
    options: List[RecommendedOption]  # Ranked options
    constraints_acknowledged: List[str]  # Quality bounds, actuator limits, BP/AMBP rules
    
    predicted_impact: Dict[str, Any]  # Overall predicted impact using model outputs
    validation_checklist: List[str]  # Checks to run before implementation
    
    confidence: float  # 0-1, confidence in these recommendations
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "output_type": "recommend",
            "goal": self.goal,
            "options": [
                {
                    "title": opt.title,
                    "description": opt.description,
                    "expected_impact": opt.expected_impact,
                    "constraints_acknowledged": opt.constraints_acknowledged,
                    "risk_level": opt.risk_level,
                    "implementation_steps": opt.implementation_steps,
                    "evidence_support": opt.evidence_support
                }
                for opt in self.options
            ],
            "constraints_acknowledged": self.constraints_acknowledged,
            "predicted_impact": self.predicted_impact,
            "validation_checklist": self.validation_checklist,
            "confidence": self.confidence
        }


# ==================== DRAFT LOGIC OUTPUT ====================

@dataclass
class SensorTrigger:
    """A sensor-based trigger condition."""
    sensor_id: str
    condition: str  # "greater_than", "less_than", "equals", "range"
    threshold: float
    holdoff: int = 0  # Debounce time in seconds
    bounded: bool = True  # Must be True (enforced)


@dataclass
class ActuatorAction:
    """A bounded actuator action."""
    actuator_id: str
    action: str  # The action to perform
    value: Optional[float] = None  # Optional numeric value
    duration: Optional[int] = None  # Duration in seconds (if applicable)
    bounded: bool = True  # Must be True (enforced)


@dataclass
class DraftLogicOutput:
    """
    Draft Logic output contract.
    
    Produces: Structured, template-constrained, no-code PLC logic template
    Audience: System (machine-facing)
    
    CRITICAL: No freeform control logic allowed. Must be strictly bounded.
    """
    
    target_machines: List[str]  # Machine IDs this logic applies to
    
    sensor_triggers: List[SensorTrigger]  # Bounded sensor conditions
    actuator_actions: List[ActuatorAction]  # Bounded actuator commands
    
    timing_rules: Dict[str, Any]  # Debounce, cooldown, dwell times
    rollback_conditions: List[str]  # Conditions to revert actions
    safety_interlocks: List[str]  # Safety constraints (e.g., "never exceed 100% output")
    
    simulation_precheck_required: bool = True
    approval_required: bool = True  # Must be reviewed before deployment
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary."""
        return {
            "output_type": "draft_logic",
            "target_machines": self.target_machines,
            "sensor_triggers": [
                {
                    "sensor_id": t.sensor_id,
                    "condition": t.condition,
                    "threshold": t.threshold,
                    "holdoff": t.holdoff,
                    "bounded": t.bounded
                }
                for t in self.sensor_triggers
            ],
            "actuator_actions": [
                {
                    "actuator_id": a.actuator_id,
                    "action": a.action,
                    "value": a.value,
                    "duration": a.duration,
                    "bounded": a.bounded
                }
                for a in self.actuator_actions
            ],
            "timing_rules": self.timing_rules,
            "rollback_conditions": self.rollback_conditions,
            "safety_interlocks": self.safety_interlocks,
            "simulation_precheck_required": self.simulation_precheck_required,
            "approval_required": self.approval_required
        }


# ==================== JSON SCHEMAS ====================

def get_explain_schema() -> Dict[str, Any]:
    """Get JSON schema for Explain output."""
    return {
        "$schema": "http://json-schema.org/draft-07/schema#",
        "type": "object",
        "title": "ExplainOutput",
        "properties": {
            "output_type": {"type": "string", "enum": ["explain"]},
            "what_happened": {"type": "string"},
            "where": {"type": "array", "items": {"type": "string"}},
            "when": {
                "type": "object",
                "properties": {
                    "start": {"type": "string"},
                    "end": {"type": "string"}
                },
                "required": ["start", "end"]
            },
            "evidence_summary": {"type": "object"},
            "likely_causes": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "cause": {"type": "string"},
                        "probability": {"type": "number"},
                        "supporting_evidence": {"type": "array"}
                    }
                }
            },
            "confidence": {"type": "number", "minimum": 0, "maximum": 1},
            "assumptions": {"type": "array", "items": {"type": "string"}},
            "next_checks": {"type": "array", "items": {"type": "string"}}
        },
        "required": [
            "output_type",
            "what_happened",
            "where",
            "when",
            "evidence_summary",
            "likely_causes",
            "confidence"
        ]
    }


def get_recommend_schema() -> Dict[str, Any]:
    """Get JSON schema for Recommend output."""
    return {
        "$schema": "http://json-schema.org/draft-07/schema#",
        "type": "object",
        "title": "RecommendOutput",
        "properties": {
            "output_type": {"type": "string", "enum": ["recommend"]},
            "goal": {"type": "string"},
            "options": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "title": {"type": "string"},
                        "description": {"type": "string"},
                        "expected_impact": {"type": "object"},
                        "constraints_acknowledged": {"type": "array", "items": {"type": "string"}},
                        "risk_level": {"type": "string", "enum": ["low", "medium", "high"]},
                        "implementation_steps": {"type": "array", "items": {"type": "string"}},
                        "evidence_support": {"type": "object"}
                    },
                    "required": ["title", "description", "expected_impact"]
                }
            },
            "constraints_acknowledged": {"type": "array", "items": {"type": "string"}},
            "predicted_impact": {"type": "object"},
            "validation_checklist": {"type": "array", "items": {"type": "string"}},
            "confidence": {"type": "number", "minimum": 0, "maximum": 1}
        },
        "required": [
            "output_type",
            "goal",
            "options",
            "constraints_acknowledged",
            "confidence"
        ]
    }


def get_draft_logic_schema() -> Dict[str, Any]:
    """Get JSON schema for Draft Logic output."""
    return {
        "$schema": "http://json-schema.org/draft-07/schema#",
        "type": "object",
        "title": "DraftLogicOutput",
        "properties": {
            "output_type": {"type": "string", "enum": ["draft_logic"]},
            "target_machines": {"type": "array", "items": {"type": "string"}},
            "sensor_triggers": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "sensor_id": {"type": "string"},
                        "condition": {
                            "type": "string",
                            "enum": ["greater_than", "less_than", "equals", "range"]
                        },
                        "threshold": {"type": "number"},
                        "holdoff": {"type": "integer"},
                        "bounded": {"type": "boolean"}
                    },
                    "required": ["sensor_id", "condition", "threshold", "bounded"]
                }
            },
            "actuator_actions": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "actuator_id": {"type": "string"},
                        "action": {"type": "string"},
                        "value": {"type": "number"},
                        "duration": {"type": "integer"},
                        "bounded": {"type": "boolean"}
                    },
                    "required": ["actuator_id", "action", "bounded"]
                }
            },
            "timing_rules": {"type": "object"},
            "rollback_conditions": {"type": "array", "items": {"type": "string"}},
            "safety_interlocks": {"type": "array", "items": {"type": "string"}},
            "simulation_precheck_required": {"type": "boolean"},
            "approval_required": {"type": "boolean"}
        },
        "required": [
            "output_type",
            "target_machines",
            "sensor_triggers",
            "actuator_actions",
            "safety_interlocks",
            "approval_required"
        ]
    }


# ==================== CONTRACT REGISTRY ====================

class OutputContractRegistry:
    """Registry of all output contracts."""
    
    CONTRACTS = {
        OutputType.EXPLAIN: {
            "dataclass": ExplainOutput,
            "schema": get_explain_schema(),
            "description": "Explanation output: What happened and why?"
        },
        OutputType.RECOMMEND: {
            "dataclass": RecommendOutput,
            "schema": get_recommend_schema(),
            "description": "Recommendation output: What should we change?"
        },
        OutputType.DRAFT_LOGIC: {
            "dataclass": DraftLogicOutput,
            "schema": get_draft_logic_schema(),
            "description": "Draft logic template: Structured, bounded control logic"
        }
    }
    
    @staticmethod
    def get_schema(output_type: OutputType) -> Dict[str, Any]:
        """Get schema for output type."""
        return OutputContractRegistry.CONTRACTS[output_type]["schema"]
    
    @staticmethod
    def get_dataclass(output_type: OutputType):
        """Get dataclass for output type."""
        return OutputContractRegistry.CONTRACTS[output_type]["dataclass"]

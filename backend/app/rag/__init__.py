"""
RAG (Retrieval-Augmented Generation) module for intelligent query processing.

Implements the 7-module Agentic Orchestration Framework for governed, 
AAS-grounded GenAI capability in manufacturing environments.

Modules:
1. agentic_buckets - State & Memory Controller (MongoDB-based)
2. agentic_director - The Orchestrator / State Machine
3. agentic_booster - Context Builder + Evidence Compressor
4. agentic_enforcement - Governance, Safety, Output Contracts
5. agentic_helpers - Tool Layer / Plant Data Access
6. agentic_helpers_utils - Utilities (validation, formatting, logging)
7. agentic_storygame - Conversation UX + Clarification Strategy

Plus:
- output_contracts - Formal output schemas (Explain, Recommend, Draft Logic)
- context_builder - Legacy context building
- llm_integration - Legacy LLM integration
"""

# Legacy modules
from .context_builder import build_enriched_query_context
from .llm_integration import call_llm_with_context

# New agentic modules
from .agentic_buckets import (
    Job,
    JobScope,
    Evidence,
    CandidateOutput,
    BucketStore,
    InMemoryBucketStore,
)
from .agentic_director import (
    AgenticDirector,
    RequestType,
    WorkflowStage,
    StageInput,
    StageOutput,
)
from .agentic_booster import (
    TelemetryCompressor,
    AASSlicingEngine,
    GRASPRLIntegrator,
    ConstraintBuilder,
    OutputSchemaBuilder,
    PromptPackageBuilder,
    PromptPackage,
)
from .agentic_enforcement import (
    AgenticEnforcement,
    TenantValidator,
    EvidenceValidator,
    SchemaValidator,
    SafetyConstraintValidator,
    PolicyConstraintValidator,
    ComplianceLevel,
    ComplianceResult,
)
from .agentic_helpers import (
    HelpersRegistry,
    Helper,
    GetPlantHierarchy,
    GetAssetDetails,
    GetBPDefinitions,
    GetAMBPDefinitions,
    GetAllowedActuations,
    GetTelemetryWindow,
    SummarizeTelemetry,
    GetModelOutputs,
    RunInference,
    GetAnomalyExplanation,
    GetForecast,
    GetRegimeSegmentation,
    GetGRASPSelectedFeatures,
    GetRLPolicyInsights,
    GetWhatActionImprovesGoal,
    BuildLogicTemplateSkeleton,
    ValidateTemplateAgainstConstraints,
    PackageTemplateForWorkflow,
)
from .agentic_helpers_utils import (
    AgenticHelpersUtils,
    StructuredLogger,
    IDNormalizer,
    JSONValidator,
    SafeStringHandler,
    DataRedacter,
    TelemetryUtils,
    HashUtils,
)
from .agentic_storygame import (
    AgenticStoryGame,
    ClarificationStrategy,
    ConversationContext,
    ClarificationEngine,
    ResponseFormatter,
)
from .output_contracts import (
    ExplainOutput,
    RecommendOutput,
    RecommendedOption,
    DraftLogicOutput,
    SensorTrigger,
    ActuatorAction,
    OutputType,
    OutputContractRegistry,
    get_explain_schema,
    get_recommend_schema,
    get_draft_logic_schema,
)

__all__ = [
    # Legacy
    "build_enriched_query_context",
    "call_llm_with_context",
    
    # Buckets (Module 1)
    "Job",
    "JobScope",
    "Evidence",
    "CandidateOutput",
    "BucketStore",
    "InMemoryBucketStore",
    
    # Director (Module 2)
    "AgenticDirector",
    "RequestType",
    "WorkflowStage",
    "StageInput",
    "StageOutput",
    
    # Booster (Module 3)
    "TelemetryCompressor",
    "AASSlicingEngine",
    "GRASPRLIntegrator",
    "ConstraintBuilder",
    "OutputSchemaBuilder",
    "PromptPackageBuilder",
    "PromptPackage",
    
    # Enforcement (Module 4)
    "AgenticEnforcement",
    "TenantValidator",
    "EvidenceValidator",
    "SchemaValidator",
    "SafetyConstraintValidator",
    "PolicyConstraintValidator",
    "ComplianceLevel",
    "ComplianceResult",
    
    # Helpers (Module 5)
    "HelpersRegistry",
    "Helper",
    "GetPlantHierarchy",
    "GetAssetDetails",
    "GetBPDefinitions",
    "GetAMBPDefinitions",
    "GetAllowedActuations",
    "GetTelemetryWindow",
    "SummarizeTelemetry",
    "GetModelOutputs",
    "RunInference",
    "GetAnomalyExplanation",
    "GetForecast",
    "GetRegimeSegmentation",
    "GetGRASPSelectedFeatures",
    "GetRLPolicyInsights",
    "GetWhatActionImprovesGoal",
    "BuildLogicTemplateSkeleton",
    "ValidateTemplateAgainstConstraints",
    "PackageTemplateForWorkflow",
    
    # Utils (Module 6)
    "AgenticHelpersUtils",
    "StructuredLogger",
    "IDNormalizer",
    "JSONValidator",
    "SafeStringHandler",
    "DataRedacter",
    "TelemetryUtils",
    "HashUtils",
    
    # StoryGame (Module 7)
    "AgenticStoryGame",
    "ClarificationStrategy",
    "ConversationContext",
    "ClarificationEngine",
    "ResponseFormatter",
    
    # Output Contracts
    "ExplainOutput",
    "RecommendOutput",
    "RecommendedOption",
    "DraftLogicOutput",
    "SensorTrigger",
    "ActuatorAction",
    "OutputType",
    "OutputContractRegistry",
    "get_explain_schema",
    "get_recommend_schema",
    "get_draft_logic_schema",
]

"""
Module 5: AgenticHelpers (Tool Layer / Plant Data Access)

Helpers are callable "tools" the Director uses to fetch and compute facts.
They are deterministic and testable (NOT LLM logic).

Manufacturing tool categories:
A) AAS tools - getPlantHierarchy, getAssetDetails, getBPDefinitions, etc.
B) Telemetry tools - getTelemetryWindow, summarizeTelemetry
C) Model tools - getModelOutputs, runInference, getAnomalyExplanation, getForecast
D) GRASP+RL tools - getRegimeSegmentation, getGRASPSelectedFeatures, getRLPolicyInsights
E) Logic-template tools - buildLogicTemplateSkeleton, validateTemplateAgainstConstraints
"""

from typing import List, Dict, Any, Optional
from abc import ABC, abstractmethod
from datetime import datetime


class Helper(ABC):
    """Abstract base class for all helpers."""
    
    @abstractmethod
    async def call(self, **kwargs) -> Dict[str, Any]:
        """Execute the helper tool."""
        pass


# A) AAS TOOLS

class GetPlantHierarchy(Helper):
    """Retrieve plant organizational hierarchy."""
    
    async def call(self, tenant_id: str, plant_id: str) -> Dict[str, Any]:
        """
        Get complete plant hierarchy (lines, process areas, machines, sensors, actuators).
        
        Args:
            tenant_id: Tenant identifier
            plant_id: Plant identifier
        
        Returns:
            Hierarchical structure of plant assets
        """
        # Placeholder - would query actual AAS repository
        return {
            "plant_id": plant_id,
            "plant_name": f"Plant {plant_id}",
            "lines": [],
            "process_areas": [],
            "machines": []
        }


class GetAssetDetails(Helper):
    """Retrieve detailed information about a specific asset."""
    
    async def call(self, aas_id: str) -> Dict[str, Any]:
        """
        Get detailed AAS information for an asset.
        
        Args:
            aas_id: AAS identifier for the asset
        
        Returns:
            Asset details (properties, constraints, metadata)
        """
        return {
            "aas_id": aas_id,
            "name": f"Asset {aas_id}",
            "type": "machine",
            "properties": {},
            "constraints": {},
            "sensors": [],
            "actuators": []
        }


class GetBPDefinitions(Helper):
    """Retrieve Behavior Profile definitions."""
    
    async def call(self, machine_id: str) -> Dict[str, Any]:
        """
        Get Behavior Profile (BP) definitions for a machine.
        
        Args:
            machine_id: Machine identifier
        
        Returns:
            BP definitions including sensor/actuator mappings and rules
        """
        return {
            "machine_id": machine_id,
            "bp_rules": [],
            "sensor_profiles": {},
            "actuator_profiles": {}
        }


class GetAMBPDefinitions(Helper):
    """Retrieve Advanced Machine Behavior Profile definitions."""
    
    async def call(self, machine_id: str) -> Dict[str, Any]:
        """
        Get Advanced Machine Behavior Profile (AMBP) for composite behaviors.
        
        Args:
            machine_id: Machine identifier
        
        Returns:
            AMBP rules and patterns
        """
        return {
            "machine_id": machine_id,
            "ambp_patterns": [],
            "composite_behaviors": {}
        }


class GetAllowedActuations(Helper):
    """Retrieve allowed actuations and their bounds."""
    
    async def call(self, machine_id: str) -> Dict[str, Any]:
        """
        Get list of allowed actuations for a machine with bounds.
        
        Args:
            machine_id: Machine identifier
        
        Returns:
            Dict of actuator_id -> bounds
        """
        return {
            "machine_id": machine_id,
            "allowed_actuations": {
                "pump_speed": {"min": 0, "max": 100},
                "valve_position": {"min": 0, "max": 1},
                "heating_output": {"min": 0, "max": 100}
            }
        }


# B) TELEMETRY TOOLS

class GetTelemetryWindow(Helper):
    """Retrieve raw telemetry data for a time window."""
    
    async def call(
        self,
        machine_id: str,
        sensors: List[str],
        start_time: datetime,
        end_time: datetime
    ) -> Dict[str, Any]:
        """
        Get telemetry data for specific sensors over a time window.
        
        Args:
            machine_id: Machine identifier
            sensors: List of sensor IDs
            start_time: Start of time window
            end_time: End of time window
        
        Returns:
            Dict of sensor_id -> list of (timestamp, value) tuples
        """
        return {
            "machine_id": machine_id,
            "time_window": {
                "start": start_time.isoformat(),
                "end": end_time.isoformat()
            },
            "telemetry": {
                sensor: [] for sensor in sensors
            }
        }


class SummarizeTelemetry(Helper):
    """Summarize telemetry data into statistics."""
    
    async def call(
        self,
        telemetry_data: Dict[str, List[float]],
        method: str = "stats+events"
    ) -> Dict[str, Any]:
        """
        Summarize raw telemetry into statistics and events.
        
        Args:
            telemetry_data: Raw telemetry dict
            method: Summarization method ("stats+events", "percentiles", etc.)
        
        Returns:
            Summarized telemetry
        """
        return {
            "summary_method": method,
            "sensor_summaries": {},
            "events": []
        }


# C) MODEL TOOLS (Workstream A Integration)

class GetModelOutputs(Helper):
    """Retrieve model outputs (anomaly, forecast, maintenance)."""
    
    async def call(
        self,
        model_id: str,
        asset_id: str,
        time_window_start: datetime,
        time_window_end: datetime
    ) -> Dict[str, Any]:
        """
        Get outputs from descriptive models.
        
        Args:
            model_id: Model identifier (anomaly, forecast, pdm)
            asset_id: Asset to get predictions for
            time_window_start: Start of evaluation window
            time_window_end: End of evaluation window
        
        Returns:
            Model outputs with scores, predictions, confidence
        """
        return {
            "model_id": model_id,
            "asset_id": asset_id,
            "time_window": {
                "start": time_window_start.isoformat(),
                "end": time_window_end.isoformat()
            },
            "predictions": [],
            "scores": {},
            "confidence": None
        }


class RunInference(Helper):
    """Run inference on a model with given features."""
    
    async def call(
        self,
        model_id: str,
        features: Dict[str, float]
    ) -> Dict[str, Any]:
        """
        Run inference on a model.
        
        Args:
            model_id: Model identifier
            features: Feature values for inference
        
        Returns:
            Model output and score
        """
        return {
            "model_id": model_id,
            "output": None,
            "score": 0.0,
            "confidence": 0.0
        }


class GetAnomalyExplanation(Helper):
    """Get explanation of detected anomaly."""
    
    async def call(self, asset_id: str, anomaly_id: str) -> Dict[str, Any]:
        """
        Get detailed explanation of anomaly.
        
        Args:
            asset_id: Asset with anomaly
            anomaly_id: Anomaly identifier
        
        Returns:
            Anomaly explanation with contributing factors
        """
        return {
            "asset_id": asset_id,
            "anomaly_id": anomaly_id,
            "explanation": "",
            "contributing_factors": [],
            "severity": "medium"
        }


class GetForecast(Helper):
    """Get time-series forecast."""
    
    async def call(
        self,
        asset_id: str,
        forecast_horizon: int,
        target_metric: str = "throughput"
    ) -> Dict[str, Any]:
        """
        Get forecast for a metric.
        
        Args:
            asset_id: Asset to forecast
            forecast_horizon: Number of steps ahead
            target_metric: Metric to forecast
        
        Returns:
            Forecast values with confidence intervals
        """
        return {
            "asset_id": asset_id,
            "target_metric": target_metric,
            "forecast_horizon": forecast_horizon,
            "predictions": [],
            "lower_bound": [],
            "upper_bound": []
        }


# D) GRASP+RL TOOLS (Mandatory Upstream Integration)

class GetRegimeSegmentation(Helper):
    """Get regime segmentation (good vs bad operating modes)."""
    
    async def call(self, asset_id: str, time_window: Dict[str, str]) -> Dict[str, Any]:
        """
        Get regime segmentation results.
        
        Args:
            asset_id: Asset identifier
            time_window: Dict with "start" and "end" ISO timestamps
        
        Returns:
            Regime labels and characteristics
        """
        return {
            "asset_id": asset_id,
            "time_window": time_window,
            "regimes": {
                "good_run": {"confidence": 0.9, "characteristics": []},
                "bad_run": {"confidence": 0.1, "characteristics": []}
            }
        }


class GetGRASPSelectedFeatures(Helper):
    """Get important features selected by GRASP."""
    
    async def call(self, asset_id: str, model_id: str) -> Dict[str, Any]:
        """
        Get features selected as important by GRASP analysis.
        
        Args:
            asset_id: Asset identifier
            model_id: Model identifier
        
        Returns:
            List of important features with importance scores
        """
        return {
            "asset_id": asset_id,
            "model_id": model_id,
            "top_features": [],
            "feature_importance_scores": {}
        }


class GetRLPolicyInsights(Helper):
    """Get policy insights from reinforcement learning."""
    
    async def call(self, asset_id: str, goal: str) -> Dict[str, Any]:
        """
        Get RL policy recommendations.
        
        Args:
            asset_id: Asset identifier
            goal: Optimization goal (e.g., "maximize_throughput", "minimize_defects")
        
        Returns:
            Policy candidates with expected improvements
        """
        return {
            "asset_id": asset_id,
            "goal": goal,
            "policy_candidates": [
                {
                    "policy": {},
                    "expected_improvement": 0.0,
                    "constraints": []
                }
            ]
        }


class GetWhatActionImprovesGoal(Helper):
    """Get recommended actions to improve a goal under constraints."""
    
    async def call(
        self,
        asset_id: str,
        goal: str,
        constraints: List[str]
    ) -> Dict[str, Any]:
        """
        Get actions that improve goal while respecting constraints.
        
        Args:
            asset_id: Asset identifier
            goal: Goal to improve
            constraints: List of constraints to respect
        
        Returns:
            Ranked actions with predicted impact
        """
        return {
            "asset_id": asset_id,
            "goal": goal,
            "constraints": constraints,
            "recommended_actions": [],
            "predicted_impact": {}
        }


# E) LOGIC-TEMPLATE TOOLS

class BuildLogicTemplateSkeleton(Helper):
    """Build a skeleton logic template."""
    
    async def call(self, machine_id: str, category: str) -> Dict[str, Any]:
        """
        Build a skeleton logic template for a machine.
        
        Args:
            machine_id: Target machine
            category: Template category (e.g., "preventive_maintenance", "quality_control")
        
        Returns:
            Template skeleton
        """
        return {
            "machine_id": machine_id,
            "category": category,
            "target_machines": [machine_id],
            "sensor_triggers": [],
            "actuator_actions": [],
            "timing_rules": {},
            "rollback_conditions": [],
            "safety_interlocks": [],
            "simulation_precheck_required": True,
            "approval_required": True
        }


class ValidateTemplateAgainstConstraints(Helper):
    """Validate logic template against constraints."""
    
    async def call(
        self,
        template: Dict[str, Any],
        constraints: Dict[str, Any]
    ) -> Dict[str, Any]:
        """
        Validate template against constraints.
        
        Args:
            template: Logic template to validate
            constraints: Constraints to check against
        
        Returns:
            Validation results with any violations
        """
        return {
            "template_valid": True,
            "violations": [],
            "warnings": []
        }


class PackageTemplateForWorkflow(Helper):
    """Package template for export to workflow."""
    
    async def call(self, template: Dict[str, Any]) -> Dict[str, Any]:
        """
        Package template for export to next workflow stage.
        
        Args:
            template: Validated template
        
        Returns:
            Packaged template ready for publishing
        """
        return {
            "package_id": None,
            "template": template,
            "packaged_at": datetime.utcnow().isoformat(),
            "export_format": "json"
        }


class HelpersRegistry:
    """Registry and factory for all helpers."""
    
    def __init__(self):
        from .saved_telemetry import SavedTelemetryHelper

        self.helpers: Dict[str, Helper] = {
            # AAS tools
            "get_plant_hierarchy": GetPlantHierarchy(),
            "get_asset_details": GetAssetDetails(),
            "get_bp_definitions": GetBPDefinitions(),
            "get_ambp_definitions": GetAMBPDefinitions(),
            "get_allowed_actuations": GetAllowedActuations(),
            
            # Telemetry tools
            "get_telemetry_window": GetTelemetryWindow(),
            "get_saved_telemetry_window": SavedTelemetryHelper(),
            "summarize_telemetry": SummarizeTelemetry(),
            
            # Model tools
            "get_model_outputs": GetModelOutputs(),
            "run_inference": RunInference(),
            "get_anomaly_explanation": GetAnomalyExplanation(),
            "get_forecast": GetForecast(),
            
            # GRASP+RL tools
            "get_regime_segmentation": GetRegimeSegmentation(),
            "get_grasp_selected_features": GetGRASPSelectedFeatures(),
            "get_rl_policy_insights": GetRLPolicyInsights(),
            "get_what_action_improves_goal": GetWhatActionImprovesGoal(),
            
            # Logic template tools
            "build_logic_template_skeleton": BuildLogicTemplateSkeleton(),
            "validate_template_against_constraints": ValidateTemplateAgainstConstraints(),
            "package_template_for_workflow": PackageTemplateForWorkflow(),
        }
    
    def workbench_infrastructure(self):
        if not hasattr(self, "_workbench_infrastructure"):
            from ..workbench_runtime import build_workbench_infrastructure
            self._workbench_infrastructure = build_workbench_infrastructure()
        return self._workbench_infrastructure

    async def workbench_health(self, request):
        return await self.workbench_infrastructure().health.check_all(request.context, request.actor)

    async def retrieve_workbench(self, request, plan, correlation_id, utils):
        infrastructure = self.workbench_infrastructure()
        plan, evidence, trace, policies, gaps = await infrastructure.invocation.execute(
            plan, context=request.context, actor=request.actor, correlation_id=correlation_id)
        from taaib_workbench.domain.enums import SourceCode
        from taaib_workbench.integration.document_governance import check_documents
        governance_trace, governance_policy, governance_gaps = await check_documents(
            infrastructure.invocation.adapters.get(SourceCode.ERP), evidence=evidence,
            context=request.context, actor=request.actor, correlation_id=correlation_id, phase="retrieval")
        trace.extend(governance_trace)
        policies.extend(governance_policy)
        gaps.extend(governance_gaps)
        if governance_gaps:
            from taaib_workbench.domain.enums import EligibilityState, PolicyResultState, SourceLifecycleState
            for decision in plan.decisions:
                if decision.source == SourceCode.RAG_DOCUMENTS:
                    decision.eligible = EligibilityState.INELIGIBLE
                    decision.policy_result = PolicyResultState.BLOCKED
                    decision.state = SourceLifecycleState.BLOCKED
        evidence, redaction = await infrastructure.policy.apply_to_evidence(evidence)
        if not utils.validate_workbench_evidence(request.context, evidence):
            raise ValueError("EVIDENCE_SCOPE_MISMATCH")
        if any(item.context != request.context or item.correlation_id != correlation_id for item in evidence):
            raise ValueError("EVIDENCE_SCOPE_MISMATCH")
        for item in evidence:
            for key, expected in (("tenant_id", request.context.tenant_id), ("vcpps_id", request.context.vcpps_id)):
                if item.structured_data.get(key) not in (None, expected):
                    raise ValueError("SOURCE_SCOPE_MISMATCH")
        if any(item.correlation_id != correlation_id for item in trace):
            raise ValueError("TRACE_CORRELATION_MISMATCH")
        return plan, evidence, trace, policies + redaction, gaps

    def get_helper(self, helper_name: str) -> Optional[Helper]:
        """Get a helper by name."""
        return self.helpers.get(helper_name)
    
    def list_helpers(self) -> List[str]:
        """List all available helpers."""
        return list(self.helpers.keys())

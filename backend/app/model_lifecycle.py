from __future__ import annotations

from typing import Any, Dict

# Runtime policy aligned to Workstream A -> Workstream C handoff:
# - model training happens upstream in governed pipelines
# - dashboard/runtime requests perform inference/scoring only
RUNTIME_MODEL_EXECUTION_POLICY = "inference_only_runtime"
UPSTREAM_TRAINING_OWNERSHIP = "workstream_a"


def build_runtime_model_lifecycle_meta() -> Dict[str, Any]:
    """Return lifecycle metadata attached to run outputs for auditability."""
    return {
        "execution_policy": RUNTIME_MODEL_EXECUTION_POLICY,
        "upstream_training_ownership": UPSTREAM_TRAINING_OWNERSHIP,
        "runtime_behavior": "score_with_existing_artifacts_or_fallback",
        "retraining_trigger_behavior": "advisory_only_offline_retraining_recommended",
    }


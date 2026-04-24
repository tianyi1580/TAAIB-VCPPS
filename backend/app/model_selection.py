from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Sequence, Set

DESCRIPTIVE_MODEL_ORDER: Sequence[str] = (
    "anomaly_detection",
    "predictive_maintenance",
    "forecasting",
)
DESCRIPTIVE_MODEL_SET: Set[str] = set(DESCRIPTIVE_MODEL_ORDER)
GOAL_TO_MODELS: Dict[str, Sequence[str]] = {
    "restore_throughput": ("forecasting",),
    "reduce_defects": ("anomaly_detection",),
    "improve_energy": ("forecasting",),
    "validate_constraints": ("anomaly_detection", "predictive_maintenance"),
    "recommend_actions": ("anomaly_detection", "predictive_maintenance", "forecasting"),
}


def _normalize_model_values(values: Any) -> List[str]:
    if isinstance(values, str):
        raw_values = [values]
    elif isinstance(values, (list, tuple, set)):
        raw_values = list(values)
    else:
        raw_values = []

    normalized = []
    for item in raw_values:
        text = str(item or "").strip().lower()
        if text in DESCRIPTIVE_MODEL_SET and text not in normalized:
            normalized.append(text)
    return normalized


def parse_selected_models_hint_csv(raw_value: Any) -> List[str]:
    if raw_value is None:
        return []
    if isinstance(raw_value, str):
        tokens = [item.strip() for item in raw_value.split(",")]
        return _normalize_model_values(tokens)
    return _normalize_model_values(raw_value)


def normalize_selected_descriptive_models(
    context: Dict[str, Any] | None,
    *,
    default_to_all: bool = True,
) -> List[str]:
    ctx = context or {}

    selected = _normalize_model_values(
        ctx.get("selected_descriptive_models")
        or ctx.get("selectedDescriptiveModels")
    )
    if selected:
        return selected

    goal_tokens = []
    raw_goals = ctx.get("goals") or ctx.get("modelingGoals") or []
    if isinstance(raw_goals, str):
        raw_goals = [raw_goals]
    if isinstance(raw_goals, (list, tuple, set)):
        goal_tokens = [str(item or "").strip().lower() for item in raw_goals if str(item or "").strip()]
    derived_from_goals: List[str] = []
    for goal in goal_tokens:
        if goal in DESCRIPTIVE_MODEL_SET and goal not in derived_from_goals:
            derived_from_goals.append(goal)
            continue
        for model_id in GOAL_TO_MODELS.get(goal, ()):
            if model_id in DESCRIPTIVE_MODEL_SET and model_id not in derived_from_goals:
                derived_from_goals.append(model_id)
    if derived_from_goals:
        return derived_from_goals

    modeling_type = str(ctx.get("modeling_type") or ctx.get("modelingTypeId") or "").strip().lower()
    if modeling_type in {"descriptive_ai_ml", "descriptive-ai-ml", "descriptive ai/ml"}:
        return list(DESCRIPTIVE_MODEL_ORDER)

    if default_to_all:
        return list(DESCRIPTIVE_MODEL_ORDER)
    return []


def build_execution_status(selected_models: Iterable[str]) -> Dict[str, str]:
    selected = {str(item or "").strip().lower() for item in selected_models}
    return {
        model_id: ("executed" if model_id in selected else "skipped_not_selected")
        for model_id in DESCRIPTIVE_MODEL_ORDER
    }


def has_selection_mismatch(frontend_selected_models: Iterable[str], effective_selected_models: Iterable[str]) -> bool:
    frontend = set(_normalize_model_values(list(frontend_selected_models)))
    effective = set(_normalize_model_values(list(effective_selected_models)))
    return bool(frontend) and frontend != effective


def _default_insight_placeholder() -> Dict[str, Any]:
    return {
        "zoneId": "n/a",
        "zoneName": "Not selected",
        "timestampUtc": datetime.now(timezone.utc).isoformat(),
        "summary": "Anomaly Detection model not selected for this session.",
        "actual": 0.0,
        "predicted": 0.0,
        "residual": 0.0,
        "regime": "N/A",
        "anomalyScore": 0.0,
        "threshold": 0.0,
        "isAnomaly": False,
        "confidenceScore": 0.0,
        "evidenceUsed": [],
        "modelUsed": "DISABLED",
        "policyProfile": "session_selection",
        "dqi": 0.0,
    }


def _default_forecast_placeholder() -> Dict[str, Any]:
    return {
        "points": [],
        "summary": "Forecasting was not selected in Configuration.",
        "metricLabel": "Throughput forecast",
        "unit": "units/hr",
        "avgActual": 0.0,
        "avgPredicted": 0.0,
        "avgResidual": 0.0,
        "trend": "uncertain",
        "horizonLabel": "selected horizon",
        "confidenceScore": 0.0,
    }


def apply_descriptive_model_gating_to_payload(
    payload: Dict[str, Any],
    selected_models: Iterable[str],
) -> Dict[str, Any]:
    selected = {str(item or "").strip().lower() for item in selected_models}
    gated = dict(payload or {})

    if "anomaly_detection" not in selected:
        gated["zoneStatus"] = []
        insight = dict(gated.get("insight") or {})
        placeholder_insight = _default_insight_placeholder()
        if insight.get("timestampUtc"):
            placeholder_insight["timestampUtc"] = str(insight["timestampUtc"])
        gated["insight"] = placeholder_insight

    if "forecasting" not in selected:
        gated["forecast"] = _default_forecast_placeholder()

    if "predictive_maintenance" not in selected:
        gated["maintenance"] = []

    return gated

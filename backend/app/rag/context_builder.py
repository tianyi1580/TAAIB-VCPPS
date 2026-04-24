"""
Context Builder: Aggregates operational data from multiple backend services.

Gathers comprehensive context from dashboard, health monitoring, behavior profiles,
telemetry, and optimization services to create an enriched query context for the LLM.
"""

import logging
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)


def gather_dashboard_context(
    tenant_id: str, vcpps_id: str, stream_id: Optional[str] = None, sku: Optional[str] = None
) -> Dict[str, Any]:
    """
    Gather dashboard data (KPIs, zones, insights, forecasts).

    Imports services locally to avoid circular imports.
    Falls back gracefully if data unavailable.
    """
    from ..services import build_dashboard

    context = {}
    try:
        params = {
            "tenantId": tenant_id,
            "vcppsId": vcpps_id,
        }
        if stream_id:
            params["streamId"] = stream_id
        if sku:
            params["sku"] = sku

        dashboard = build_dashboard(params)

        context["kpis"] = [
            {
                "label": kpi.label,
                "value": kpi.value,
                "unit": kpi.unit,
                "deltaValue": kpi.deltaValue,
                "deltaLabel": kpi.deltaLabel,
                "status": kpi.status,
            }
            for kpi in dashboard.kpis
        ]

        context["zones"] = [
            {
                "zoneId": z.zoneId,
                "zoneName": z.zoneName,
                "statusLabel": z.statusLabel,
                "severity": z.severity,
                "throughput": z.throughput,
                "alertsCount": z.alertsCount,
                "bullets": z.bullets,
                "updatedAt": z.updatedAt,
            }
            for z in dashboard.zoneStatus
        ]

        if dashboard.insight:
            context["insight"] = {
                "zoneId": dashboard.insight.zoneId,
                "zoneName": dashboard.insight.zoneName,
                "summary": dashboard.insight.summary,
                "anomalyScore": dashboard.insight.anomalyScore,
                "isAnomaly": dashboard.insight.isAnomaly,
                "regime": dashboard.insight.regime,
            }

        if dashboard.forecast:
            context["forecast"] = {
                "summary": dashboard.forecast.summary,
                "trend": dashboard.forecast.trend,
                "avgActual": dashboard.forecast.avgActual,
                "avgPredicted": dashboard.forecast.avgPredicted,
            }

        if dashboard.maintenance:
            context["maintenance"] = [
                {
                    "assetId": m.assetId,
                    "assetName": m.assetName,
                    "nextMaintenanceUtc": m.nextMaintenanceUtc,
                    "healthScore": m.healthScore,
                    "recommendation": m.recommendation,
                }
                for m in dashboard.maintenance
            ]

    except Exception as e:
        logger.warning("Failed to gather dashboard context: %s", e)
        context["_error"] = str(e)

    return context


def gather_asset_context(plant_id: str) -> Dict[str, Any]:
    """
    Gather asset-level context: health monitoring and behavior profiles.
    """
    from ..services import build_health_monitoring, build_behavior_profiles

    context = {}

    try:
        health_response = build_health_monitoring()
        context["assets"] = [
            {
                "assetId": asset.assetId,
                "assetName": asset.assetName,
                "zoneId": asset.zoneId,
                "healthPercent": asset.healthPercent,
                "riskLevel": asset.riskLevel,
                "rulHours": asset.rulHours,
                "isAnomaly": asset.isAnomaly,
                "anomalyScore": asset.anomalyScore,
                "recommendation": asset.recommendation,
            }
            for asset in health_response.assets
        ]
        context["overallAssetHealth"] = health_response.overallScore
    except Exception as e:
        logger.warning("Failed to gather health monitoring context: %s", e)
        context["assets"] = []

    try:
        behavior_response = build_behavior_profiles()
        context["behaviorProfiles"] = [
            {
                "assetId": p.assetId,
                "assetName": p.assetName,
                "driftStatus": p.driftStatus,
                "driftScore": p.driftScore,
                "regimeDistribution": p.regimeDistribution,
                "normalRanges": p.normalRanges,
                "regimeThresholds": p.regimeThresholds,
            }
            for p in behavior_response.profiles
        ]
    except Exception as e:
        logger.warning("Failed to gather behavior profiles: %s", e)
        context["behaviorProfiles"] = []

    return context


def gather_telemetry_context(vcpps_id: str, lookback_hours: int = 24) -> Dict[str, Any]:
    """
    Gather telemetry availability info and window bounds.
    """
    from ..influx_adapter import get_telemetry_window

    context = {}
    try:
        telemetry_window = get_telemetry_window(vcpps_id, lookback_hours=lookback_hours)
        context["telemetry_info"] = {
            "source": telemetry_window.get("source", "unknown"),
            "vcppsId": telemetry_window.get("vcppsId", vcpps_id),
            "available_start_utc": telemetry_window.get("available_start_utc"),
            "available_end_utc": telemetry_window.get("available_end_utc"),
            "row_count": telemetry_window.get("row_count", 0),
        }
    except Exception as e:
        logger.warning("Failed to gather telemetry context: %s", e)
        context["telemetry_info"] = {}

    return context


def gather_optimization_context() -> Dict[str, Any]:
    """
    Gather optimization comparison data (baseline vs optimized).
    """
    from ..services import build_optimization_comparison

    context = {}
    try:
        opt_response = build_optimization_comparison()
        context["optimization"] = {
            "runId": opt_response.runId,
            "source": opt_response.source,
            "summary": {
                "projectedThroughput": opt_response.summary.projectedThroughput,
                "throughputChangePercent": opt_response.summary.throughputChangePercent,
                "projectedEnergyChangePercent": opt_response.summary.projectedEnergyChangePercent,
                "projectedQualityYield": opt_response.summary.projectedQualityYield,
                "riskScore": opt_response.summary.riskScore,
                "riskLabel": opt_response.summary.riskLabel,
                "modelConfidence": opt_response.summary.modelConfidence,
            },
            "metrics": [
                {
                    "metric": m.metric,
                    "unit": m.unit,
                    "baseline": m.baseline,
                    "optimized": m.optimized,
                }
                for m in opt_response.metrics
            ],
        }
    except Exception as e:
        logger.warning("Failed to gather optimization context: %s", e)
        context["optimization"] = {}

    return context


def gather_modeling_context(context_dict: Dict[str, Any]) -> Dict[str, Any]:
    """
    Extract modeling context from the incoming request context.
    """
    modeling = {}

    keys_mapping = {
        "tenant_id": "tenant_id",
        "tenantId": "tenant_id",
        "plant_id": "plant_id",
        "plantId": "plant_id",
        "vcpps_id": "plant_id",
        "vcppsId": "plant_id",
        "stream_id": "stream_id",
        "streamId": "stream_id",
        "horizon": "horizon",
        "sku": "sku",
        "modeling_goals": "modeling_goals",
        "modelingGoals": "modeling_goals",
        "time_range_start": "time_range_start",
        "timeRangeStartUtc": "time_range_start",
        "time_range_end": "time_range_end",
        "timeRangeEndUtc": "time_range_end",
        "run_id": "run_id",
        "runId": "run_id",
    }

    for key, mapped_key in keys_mapping.items():
        if key in context_dict and context_dict[key]:
            modeling[mapped_key] = context_dict[key]

    return modeling


def build_enriched_query_context(
    query: str,
    tenant_id: str,
    plant_id: str,
    asset_id: Optional[str] = None,
    **context_kwargs,
) -> Dict[str, Any]:
    """
    Build comprehensive enriched context from all available data sources.

    Aggregates dashboard, asset health, telemetry, optimization, and modeling context.
    Designed to be fault-tolerant - continues even if individual sources fail.

    Args:
        query: User's natural language question
        tenant_id: Tenant identifier
        plant_id: VCPPS/Plant identifier
        asset_id: Optional specific asset to focus on
        **context_kwargs: Additional context fields (streamId, horizon, sku, etc.)

    Returns:
        Comprehensive context dictionary for LLM
    """
    enriched = {
        "query": query,
        "kpis": [],
        "zones": [],
        "assets": [],
        "telemetry_info": {},
        "optimization": {},
        "modeling_context": {},
        "sources_queried": [],
    }

    # Gather dashboard context
    logger.info("Gathering dashboard context for tenant=%s, plant=%s", tenant_id, plant_id)
    stream_id = context_kwargs.get("streamId") or context_kwargs.get("stream_id")
    sku = context_kwargs.get("sku")
    dashboard_ctx = gather_dashboard_context(tenant_id, plant_id, stream_id, sku)
    enriched.update(dashboard_ctx)
    if dashboard_ctx and "kpis" in dashboard_ctx:
        enriched["sources_queried"].append("dashboard")

    # Gather asset context
    logger.info("Gathering asset health and behavior profile context")
    asset_ctx = gather_asset_context(plant_id)
    enriched.update(asset_ctx)
    if asset_ctx and ("assets" in asset_ctx or "behaviorProfiles" in asset_ctx):
        enriched["sources_queried"].append("asset_health")

    # Gather telemetry context
    logger.info("Gathering telemetry window context for plant=%s", plant_id)
    telemetry_ctx = gather_telemetry_context(plant_id, lookback_hours=24)
    enriched.update(telemetry_ctx)
    if telemetry_ctx and "telemetry_info" in telemetry_ctx:
        enriched["sources_queried"].append("telemetry")

    # Gather optimization context
    logger.info("Gathering optimization comparison context")
    optimization_ctx = gather_optimization_context()
    enriched.update(optimization_ctx)
    if optimization_ctx and "optimization" in optimization_ctx:
        enriched["sources_queried"].append("optimization")

    # Gather modeling context
    modeling_ctx = gather_modeling_context(context_kwargs)
    enriched["modeling_context"] = modeling_ctx
    if modeling_ctx:
        enriched["sources_queried"].append("modeling_context")

    logger.info(
        "Enriched context built with sources: %s (total items: kpis=%d, zones=%d, assets=%d)",
        enriched["sources_queried"],
        len(enriched.get("kpis", [])),
        len(enriched.get("zones", [])),
        len(enriched.get("assets", [])),
    )

    return enriched

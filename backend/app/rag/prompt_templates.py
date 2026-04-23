"""
Prompt templates for LLM context integration.

Provides structured system prompts and formatting utilities for sending
operational context to the LLM alongside user queries.
"""

from typing import Any, Dict, List


def format_kpi_section(kpis: List[Dict[str, Any]]) -> str:
    """Format KPI statistics into readable text section."""
    if not kpis:
        return "No KPI data available."

    lines = []
    for kpi in kpis:
        label = kpi.get("label", "Unknown")
        value = kpi.get("value", 0)
        unit = kpi.get("unit", "")
        delta = kpi.get("deltaValue", 0)
        delta_label = kpi.get("deltaLabel", "")
        status = kpi.get("status", "normal")

        value_str = f"{value} {unit}".strip()
        delta_str = f"{delta:+.1f} {delta_label}".strip() if delta else ""
        status_str = f"[{status.upper()}]" if status != "normal" else ""

        kpi_line = f"  • {label}: {value_str} {delta_str} {status_str}".strip()
        lines.append(kpi_line)

    return "\n".join(lines) if lines else "No KPI data available."


def format_zone_section(zones: List[Dict[str, Any]]) -> str:
    """Format zone status cards into readable text."""
    if not zones:
        return "No zone status data available."

    lines = []
    for zone in zones:
        zone_id = zone.get("zoneId", "Unknown")
        zone_name = zone.get("zoneName", zone_id)
        status = zone.get("statusLabel", "Unknown")
        severity = zone.get("severity", "NORMAL").upper()
        throughput = zone.get("throughput", 0)
        alerts = zone.get("alertsCount", 0)

        zone_line = f"  • {zone_name} (Zone {zone_id}): {status} [{severity}] | Throughput: {throughput} | Alerts: {alerts}"
        lines.append(zone_line)

        bullets = zone.get("bullets", [])
        for bullet in bullets:
            lines.append(f"      - {bullet}")

    return "\n".join(lines) if lines else "No zone status data available."


def format_asset_section(assets: List[Dict[str, Any]]) -> str:
    """Format health monitoring assets into readable text."""
    if not assets:
        return "No asset health data available."

    lines = []
    for asset in assets:
        asset_id = asset.get("assetId", "Unknown")
        asset_name = asset.get("assetName", asset_id)
        health = asset.get("healthPercent", 0)
        risk = asset.get("riskLevel", "normal").upper()
        rul = asset.get("rulHours", 0)
        is_anomaly = asset.get("isAnomaly", False)

        anomaly_marker = " ⚠️ ANOMALY DETECTED" if is_anomaly else ""
        asset_line = f"  • {asset_name} ({asset_id}): Health {health}% [{risk}] | RUL: {rul}h{anomaly_marker}"
        lines.append(asset_line)

        if asset.get("recommendation"):
            lines.append(f"      - Recommendation: {asset['recommendation']}")

    return "\n".join(lines) if lines else "No asset health data available."


def format_telemetry_section(telemetry_info: Dict[str, Any]) -> str:
    """Format telemetry availability info."""
    if not telemetry_info:
        return "No telemetry data available."

    source = telemetry_info.get("source", "unknown")
    vcpps = telemetry_info.get("vcppsId", "unknown")
    row_count = telemetry_info.get("row_count", 0)
    available_start = telemetry_info.get("available_start_utc", "N/A")
    available_end = telemetry_info.get("available_end_utc", "N/A")

    return (
        f"Live telemetry available from {source} for {vcpps}:\n"
        f"  • Records: {row_count}\n"
        f"  • Time window: {available_start} to {available_end}"
    )


def format_optimization_section(optimization: Dict[str, Any]) -> str:
    """Format optimization comparison data."""
    if not optimization:
        return "No optimization data available."

    summary = optimization.get("summary", {})
    metrics = optimization.get("metrics", [])

    lines = [
        f"Optimization Model Output (Run: {optimization.get('runId', 'unknown')}):",
        f"  • Projected Throughput Change: {summary.get('throughputChangePercent', 0):+.1f}%",
        f"  • Projected Quality Yield: {summary.get('projectedQualityYield', 0):.1f}%",
        f"  • Risk Level: {summary.get('riskLabel', 'Unknown')} (Score: {summary.get('riskScore', 0)})",
        f"  • Model Confidence: {summary.get('modelConfidence', 0)}%",
    ]

    if metrics:
        lines.append("  • Recommendations for key metrics:")
        for metric in metrics[:5]:  # Top 5 metrics
            metric_name = metric.get("metric", "Unknown")
            baseline = metric.get("baseline", 0)
            optimized = metric.get("optimized", 0)
            unit = metric.get("unit", "")
            change = ((optimized - baseline) / baseline * 100) if baseline != 0 else 0
            lines.append(f"      - {metric_name} ({unit}): {baseline} → {optimized} ({change:+.1f}%)")

    return "\n".join(lines)


def build_system_prompt(enriched_context: Dict[str, Any]) -> str:
    """
    Build comprehensive system prompt with operational context.

    Args:
        enriched_context: Dictionary containing aggregated operational data

    Returns:
        Formatted system prompt for LLM
    """

    kpis = enriched_context.get("kpis", [])
    zones = enriched_context.get("zones", [])
    assets = enriched_context.get("assets", [])
    telemetry_info = enriched_context.get("telemetry_info", {})
    optimization = enriched_context.get("optimization", {})
    modeling_context = enriched_context.get("modeling_context", {})

    prompt_parts = [
        "You are an expert manufacturing intelligence assistant for a smart connected production system.",
        "You have access to real-time operational data and should provide data-driven insights.",
        "",
        "=== CURRENT OPERATIONAL STATUS ===",
        "",
        "KPI Metrics (Key Performance Indicators):",
        format_kpi_section(kpis),
        "",
        "Zone Status:",
        format_zone_section(zones),
        "",
        "Asset Health Monitoring:",
        format_asset_section(assets),
        "",
        "Telemetry Data Availability:",
        format_telemetry_section(telemetry_info),
        "",
    ]

    if optimization:
        prompt_parts.extend([
            "=== OPTIMIZATION INSIGHTS ===",
            "",
            format_optimization_section(optimization),
            "",
        ])

    if modeling_context:
        prompt_parts.extend([
            "=== ANALYSIS CONTEXT ===",
            "",
            f"Tenant: {modeling_context.get('tenant_id', 'N/A')}",
            f"Plant/VCPPS: {modeling_context.get('plant_id', 'N/A')}",
            f"Time Window: {modeling_context.get('time_range_start', 'N/A')} to {modeling_context.get('time_range_end', 'N/A')}",
            f"SKU: {modeling_context.get('sku', 'N/A')}",
            f"Stream: {modeling_context.get('stream_id', 'N/A')}",
            "",
        ])

    prompt_parts.extend([
        "=== INSTRUCTIONS ===",
        "",
        "1. Answer user questions based ONLY on the operational data provided above.",
        "2. Be specific - reference actual values, asset names, and zones from the data.",
        "3. If asked about issues, identify root causes from the provided metrics.",
        "4. If asked for recommendations, base them on current asset health and optimization insights.",
        "5. Always mention which data sources support your answer.",
        "6. If you lack information to answer the question, say so explicitly.",
        "",
        "Provide clear, actionable insights focused on improving production performance.",
    ])

    return "\n".join(prompt_parts)

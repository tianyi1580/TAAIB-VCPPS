"""
RAG pipeline stubs: Director (primary anchor) + Helpers (InfluxDB telemetry, MongoDB contextual, AAS injection).
Wired into /api/rag/query so the RAG pipeline performs real retrieval flow with stubbed backends.
"""
from typing import Any, Dict, List, Optional


def director_stub(query: str, context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """
    Director stub: decides if RAG is needed (primary anchor for the pipeline).
    In production this would use the full Director module from ws-d-knowledge-rag.
    """
    ctx = context or {}
    q = (query or "").strip().lower()
    rag_needed = bool(
        q
        or any(
            k in q
            for k in (
                "why",
                "how",
                "explain",
                "procedure",
                "sop",
                "recommend",
                "anomaly",
                "fault",
                "incident",
            )
        )
    )
    strategy = "hybrid" if rag_needed else "none"
    return {
        "rag_needed": rag_needed,
        "strategy": strategy,
        "query": query,
        "scope": ctx.get("tenant_id") or "DEFAULT",
    }


def influx_telemetry_stub(query: str, context: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    """
    InfluxDB telemetry retrieval stub (primary anchor for time-series evidence).
    In production would query InfluxDB for metrics relevant to the query/scope.
    """
    ctx = context or {}
    return [
        {
            "source": "influx_telemetry_stub",
            "bucket": "metrics",
            "measurement": "throughput",
            "field": "value",
            "sample_time_utc": "2026-02-20T10:15:00Z",
            "value": 412.0,
            "tags": {"zone_id": "2", "asset_id": "mill-01"},
        },
        {
            "source": "influx_telemetry_stub",
            "bucket": "metrics",
            "measurement": "dqi",
            "field": "value",
            "sample_time_utc": "2026-02-20T10:15:00Z",
            "value": 0.72,
            "tags": {"zone_id": "2", "segment_id": "seg-002"},
        },
    ]


def mongo_contextual_stub(query: str, context: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    """
    MongoDB contextual retrieval stub (knowledge cards / SOPs).
    In production would run semantic or keyword search on MongoDB.
    """
    ctx = context or {}
    return [
        {
            "source": "mongo_contextual_stub",
            "doc_id": "SOP-MILL-001",
            "doc_type": "sop",
            "title": "Milling zone startup procedure",
            "snippet": "Verify humidity within operating range before starting mill.",
            "approval_status": "approved",
        },
        {
            "source": "mongo_contextual_stub",
            "doc_id": "INC-2025-042",
            "doc_type": "incident",
            "title": "Throughput drop during humidity spike",
            "snippet": "Similar incident resolved by adjusting feed rate and checking seals.",
            "approval_status": "approved",
        },
    ]


def aas_injection_stub(query: str, context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """
    AAS (Asset Administration Shell) injection stub: enriches context with AAS-derived metadata.
    In production would resolve asset IDs to AAS and inject submodel elements.
    Includes BehaviorProfile data for regime-aware context.
    """
    from .data_loader import load_behavior_profiles

    ctx = context or {}
    # Load behavior profiles to enrich RAG context
    bp_raw = load_behavior_profiles()
    profiles_summary = []
    for p in bp_raw.get("profiles", [])[:3]:  # top 3 most relevant
        profiles_summary.append({
            "assetId": p["assetId"],
            "assetName": p["assetName"],
            "driftStatus": p["driftStatus"],
            "dominantRegime": max(p["regimeDistribution"], key=p["regimeDistribution"].get),
            "normalThroughputRange": p["normalRanges"].get("throughput", {}),
        })

    return {
        "source": "aas_injection_stub",
        "aas_resolved": True,
        "asset_ids": ["mill-01", "seg-002"],
        "submodel_elements": [
            {"id_short": "OperatingState", "value": "Running"},
            {"id_short": "MaintenanceDue", "value": False},
        ],
        "behavior_profiles": profiles_summary,
    }


def rag_query(query: str, context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """
    Run Director stub then Helper stubs; return unified RAG response for /api/rag/query.

    This is a deterministic fallback used when primary paths (ws-d, LLM) fail.
    Attempts to use real data if possible, otherwise returns hardcoded stubs.
    """
    director_decision = director_stub(query, context)
    if not director_decision.get("rag_needed", False):
        return {
            "rag_triggered": False,
            "director": director_decision,
            "telemetry": [],
            "mongo_evidence": [],
            "aas_injected": None,
            "explanation": "Director determined RAG not required for this query.",
        }

    telemetry = influx_telemetry_stub(query, context)
    mongo_evidence = mongo_contextual_stub(query, context)
    aas_injected = aas_injection_stub(query, context)

    return {
        "rag_triggered": True,
        "director": director_decision,
        "telemetry": telemetry,
        "mongo_evidence": mongo_evidence,
        "aas_injected": aas_injected,
        "explanation": "Director triggered RAG; InfluxDB telemetry, MongoDB contextual, and AAS stubs returned [FALLBACK MODE].",
    }

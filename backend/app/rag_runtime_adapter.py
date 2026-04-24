"""Adapter that bridges active backend RAG routes to ws-d runtime orchestration.

This module prefers the existing ws-d RAGOrchestrator path and falls back to
backend rag_stubs deterministically if runtime initialization or processing fails.

Enhanced with context builder to inject enriched operational context before calling ws-d.
"""

from __future__ import annotations

import logging
from pathlib import Path
import sys
from typing import Any, Dict, Optional

from .rag_stubs import rag_query as rag_query_stub
from .rag.context_builder import build_enriched_query_context
from .rag.llm_integration import call_llm_with_context
from .rag.prompt_templates import build_system_prompt

logger = logging.getLogger(__name__)

_RUNTIME_ORCHESTRATOR = None
_RUNTIME_IMPORT_ERROR: Optional[str] = None


def _load_ws_d_runtime() -> Optional[Any]:
    global _RUNTIME_ORCHESTRATOR
    global _RUNTIME_IMPORT_ERROR

    if _RUNTIME_ORCHESTRATOR is not None:
        return _RUNTIME_ORCHESTRATOR

    ws_d_path = Path(__file__).resolve().parents[2] / "services" / "ws-d-knowledge-rag"
    try:
        if str(ws_d_path) not in sys.path:
            sys.path.insert(0, str(ws_d_path))

        from rag_orchestrator import RAGOrchestrator  # type: ignore

        _RUNTIME_ORCHESTRATOR = RAGOrchestrator()
        logger.warning("RAG runtime adapter initialized ws-d orchestrator from %s", ws_d_path)
        return _RUNTIME_ORCHESTRATOR
    except Exception as exc:
        _RUNTIME_IMPORT_ERROR = str(exc)
        logger.warning("RAG runtime adapter failed to initialize ws-d orchestrator: %s", exc)
        return None


def _to_director(query: str, context: Dict[str, Any], result: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "rag_needed": bool(result.get("rag_triggered", False)),
        "strategy": result.get("retrieval_strategy", "hybrid"),
        "query": query,
        "scope": context.get("tenant_id") or "DEFAULT",
    }


def _to_mongo_evidence(result: Dict[str, Any]) -> list[Dict[str, Any]]:
    cards = (result.get("evidence") or {}).get("cards") or []
    mapped: list[Dict[str, Any]] = []
    for card in cards:
        if not isinstance(card, dict):
            continue
        metadata = card.get("metadata") if isinstance(card.get("metadata"), dict) else {}
        mapped.append(
            {
                "source": "ws-d-adapter",
                "doc_id": str(card.get("card_id") or metadata.get("card_id") or "unknown"),
                "doc_type": str(card.get("doc_type") or metadata.get("doc_type") or "document"),
                "title": str(metadata.get("title") or card.get("title") or "Untitled"),
                "snippet": str(card.get("content") or metadata.get("summary") or "")[:280],
                "approval_status": str(
                    metadata.get("approval_status")
                    or card.get("approval_status")
                    or "unknown"
                ),
            }
        )
    return mapped


def _to_telemetry(result: Dict[str, Any]) -> list[Dict[str, Any]]:
    cards = (result.get("evidence") or {}).get("cards") or []
    telemetry: list[Dict[str, Any]] = []
    for card in cards:
        if not isinstance(card, dict):
            continue
        if str(card.get("doc_type", "")).lower() not in {"telemetry", "timeseries", "metric"}:
            continue
        telemetry.append(
            {
                "source": "ws-d-adapter",
                "bucket": "metrics",
                "measurement": str(card.get("title") or card.get("card_id") or "metric"),
                "field": "value",
                "sample_time_utc": "",
                "value": 0.0,
                "tags": {},
            }
        )
    return telemetry


def rag_query_adapted(query: str, context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    context = context or {}

    # Extract context parameters
    tenant_id = context.get("tenant_id") or context.get("tenantId") or "default"
    plant_id = context.get("plant_id") or context.get("plantId") or context.get("vcpps_id") or context.get("vcppsId") or "default"
    asset_id = context.get("asset_id") or context.get("assetId")

    # Build enriched context from all data sources
    logger.info("Building enriched query context for tenant=%s, plant=%s", tenant_id, plant_id)
    try:
        enriched_context = build_enriched_query_context(
            query=query,
            tenant_id=tenant_id,
            plant_id=plant_id,
            asset_id=asset_id,
            **context,
        )
    except Exception as e:
        logger.warning("Failed to build enriched context: %s (continuing with basic context)", e)
        enriched_context = {
            "query": query,
            "kpis": [],
            "zones": [],
            "assets": [],
            "sources_queried": [],
            "_error": str(e),
        }

    # Build system prompt with enriched context
    try:
        system_prompt = build_system_prompt(enriched_context)
    except Exception as e:
        logger.warning("Failed to build system prompt: %s", e)
        system_prompt = ""

    runtime = _load_ws_d_runtime()

    # PRIMARY PATH: Try ws-d runtime with enriched context
    if runtime is not None:
        try:
            logger.info("Attempting to process query with ws-d runtime (enriched)")
            # Inject enriched context into the user_context passed to ws-d
            ws_d_context = {**context, **enriched_context}
            result = runtime.process_request(user_query=query, user_context=ws_d_context)

            logger.info("ws-d runtime processing succeeded")
            response = {
                "rag_triggered": bool(result.get("rag_triggered", False)),
                "director": _to_director(query, context, result),
                "telemetry": _to_telemetry(result),
                "mongo_evidence": _to_mongo_evidence(result),
                "aas_injected": None,
                "explanation": (
                    result.get("clarification_question")
                    or f"ws-d runtime processed query using {result.get('retrieval_strategy', 'hybrid')} strategy."
                ),
                "session_id": result.get("session_id"),
                "runtime_source": "adapted_runtime",
                "runtime_note": None,
            }
            return response
        except Exception as exc:
            logger.warning("RAG runtime adapter failed during ws-d processing: %s (trying LLM fallback)", exc)

    # FALLBACK PATH: Direct LLM call with enriched context
    logger.info("Using LLM integration fallback (ws-d unavailable or failed)")
    try:
        llm_response = call_llm_with_context(query, system_prompt, enriched_context)
        logger.info("LLM fallback processing succeeded")
        return llm_response
    except Exception as exc:
        logger.error("LLM fallback also failed: %s (using rag_stubs)", exc)

    # FINAL FALLBACK: Use deterministic stubs
    logger.info("All paths failed, using deterministic rag_stubs fallback")
    fallback = rag_query_stub(query, context)
    fallback["runtime_source"] = "fallback"
    fallback["runtime_note"] = f"All primary paths failed: ws-d error={_RUNTIME_IMPORT_ERROR}, llm error={exc}"
    return fallback


def rag_runtime_status() -> Dict[str, Any]:
    runtime = _load_ws_d_runtime()
    if runtime is None:
        return {
            "runtime_available": False,
            "runtime_source": "fallback",
            "detail": _RUNTIME_IMPORT_ERROR or "ws-d runtime unavailable",
        }

    return {
        "runtime_available": True,
        "runtime_source": "adapted_runtime",
        "detail": "ws-d orchestrator loaded",
        "session_id": getattr(runtime, "session_id", None),
    }


def rag_session_summary() -> Dict[str, Any]:
    runtime = _load_ws_d_runtime()
    if runtime is None:
        return {
            "runtime_source": "fallback",
            "session_id": None,
            "summary": {
                "status": "fallback",
                "reason": _RUNTIME_IMPORT_ERROR or "ws-d runtime unavailable",
            },
        }

    try:
        summary = runtime.get_session_summary()
        return {
            "runtime_source": "adapted_runtime",
            "session_id": summary.get("session_id") or getattr(runtime, "session_id", None),
            "summary": summary,
        }
    except Exception as exc:
        logger.warning("RAG session summary failed from ws-d runtime: %s", exc)
        return {
            "runtime_source": "fallback",
            "session_id": getattr(runtime, "session_id", None),
            "summary": {
                "status": "fallback",
                "reason": f"summary failure: {exc}",
            },
        }

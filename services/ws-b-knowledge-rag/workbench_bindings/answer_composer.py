from __future__ import annotations

import logging
import os
from typing import Any, Dict, List, Optional, Sequence

import httpx

from taaib_workbench.domain.models import AnswerRecord, EvidenceEnvelope, GapRecord, QueryRequest

logger = logging.getLogger(__name__)

WS_C_BASE_URL = (os.getenv("WS_C_BASE_URL") or "http://ws-c:8002").strip().rstrip("/")
COMPOSE_PATH = "/internal/workbench/compose"
# ws-c waits up to 120 s for the LLM.
COMPOSE_TIMEOUT_SECONDS = 130.0


class WsCAnswerComposer:
    """AnswerComposerPort bound to the StoryGame answer path on ws-c.

    The LLM call, citation check and fallbacks all run in ws-c. This adapter only selects the
    evidence Booster released and reports what came back.
    """

    def __init__(self, *, base_url: Optional[str] = None, client: Optional[httpx.AsyncClient] = None):
        self.base_url = (base_url or WS_C_BASE_URL).rstrip("/")
        self._client = client

    async def compose(
        self,
        request: QueryRequest,
        grounded_packet: Dict[str, Any],
        evidence: Sequence[EvidenceEnvelope],
        gaps: Sequence[GapRecord],
    ) -> AnswerRecord:
        released = self._released(grounded_packet, evidence)
        missing = {item.source for item in evidence if not item.rejected_reason} - {item.source for item in released}
        if isinstance(gaps, list):
            for source in missing:
                gaps.append(GapRecord(code="PACKET_SOURCE_OMITTED", source=source, required=True, severity="error",
                    message="The bounded packet cannot include a selected source; narrow the question."))
        body = {
            "question": request.question,
            "tenant_id": request.context.tenant_id,
            "vcpps_id": request.context.vcpps_id,
            "evidence": [self._evidence_item(item) for item in released],
            "gaps": [gap.model_dump(mode="json", exclude_none=True) for gap in gaps],
        }
        headers = {
            "X-TAAIB-Tenant-ID": request.context.tenant_id or "",
            "X-TAAIB-User-ID": request.actor.user_id or "",
        }
        try:
            data = await self._post(body, headers)
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("Answer path on ws-c failed: %s", type(exc).__name__)
            return self._unavailable(gaps)

        self._report_gaps(data.get("gaps") or [], gaps)
        return AnswerRecord(
            text=data.get("text", ""),
            cited_evidence_ids=data.get("cited_evidence_ids") or [],
            uncertainty=data.get("uncertainty"),
            safe_next_step=data.get("safe_next_step"),
            outcome=data.get("outcome"),
            prompt_version=data.get("prompt_version"),
        )

    async def _post(self, body: Dict[str, Any], headers: Dict[str, str]) -> Dict[str, Any]:
        url = f"{self.base_url}{COMPOSE_PATH}"
        if self._client is not None:
            response = await self._client.post(url, json=body, headers=headers)
        else:
            async with httpx.AsyncClient(timeout=COMPOSE_TIMEOUT_SECONDS, follow_redirects=False, trust_env=False) as client:
                response = await client.post(url, json=body, headers=headers)
        response.raise_for_status()
        return response.json()

    @staticmethod
    def _released(grounded_packet: Dict[str, Any], evidence: Sequence[EvidenceEnvelope]) -> List[EvidenceEnvelope]:
        """Keep Booster's selection and order; only permitted evidence reaches the prompt."""
        permitted = {item.evidence_id: item for item in evidence if not item.rejected_reason}
        packet_items = grounded_packet.get("evidence") if isinstance(grounded_packet, dict) else None
        if not isinstance(packet_items, list):
            return []
        released = []
        for row in packet_items:
            if isinstance(row, dict) and row.get("evidence_id") in permitted:
                original = permitted[row["evidence_id"]]
                # Booster owns selection and truncation; metadata remains typed.
                released.append(original.model_copy(update={"summary": row.get("summary", ""),
                    "structured_data": row.get("structured_data", {})}))
        return released

    @staticmethod
    def _evidence_item(item: EvidenceEnvelope) -> Dict[str, Any]:
        data = item.structured_data or {}
        citations = [citation.model_dump(mode="json", exclude_none=True) for citation in item.citations]
        return {
            "evidence_id": item.evidence_id,
            "source": item.source.value,
            "source_ref": item.source_ref,
            "summary": item.summary,
            "citations": citations,
            "document_title": data.get("doc_title"),
            "confidence": item.confidence,
            "freshness_class": item.freshness_class.value,
            "reality_class": data.get("realityClass") or data.get("reality_class"),
        }

    @staticmethod
    def _report_gaps(returned: Sequence[Dict[str, Any]], gaps: Sequence[GapRecord]) -> None:
        if not isinstance(gaps, list):
            return
        for gap in returned:
            gaps.append(GapRecord(**{key: gap[key] for key in ("code", "message", "source", "required", "severity") if key in gap}))

    @staticmethod
    def _unavailable(gaps: Sequence[GapRecord]) -> AnswerRecord:
        message = "The answer service is unavailable, so no answer was generated."
        if isinstance(gaps, list):
            gaps.append(GapRecord(code="ANSWER_PATH_UNAVAILABLE", message=message, required=True, severity="error"))
        return AnswerRecord(text=message, uncertainty=message, safe_next_step="Review the evidence below, or try again later.")

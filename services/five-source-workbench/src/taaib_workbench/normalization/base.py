from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional

from taaib_workbench.core.ids import new_evidence_id
from taaib_workbench.domain.enums import EligibilityState, FreshnessClass, PolicyResultState, SourceCode
from taaib_workbench.domain.models import Citation, ContextSpine, EvidenceEnvelope


def _parse_dt(value: Any) -> Optional[datetime]:
    if value is None or isinstance(value, datetime):
        return value
    if isinstance(value, (int, float)):
        try:
            return datetime.fromtimestamp(value, tz=timezone.utc)
        except Exception:
            return None
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    return None


def _as_records(payload: Any) -> List[Any]:
    if payload is None:
        return []
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for key in ("items", "records", "results", "data", "documents", "cards", "evidence"):
            value = payload.get(key)
            if isinstance(value, list):
                return value
        return [payload]
    return [{"value": payload}]


class EvidenceNormalizer(ABC):
    source: SourceCode

    @abstractmethod
    def normalize(
        self,
        *,
        payload: Any,
        capability: str,
        context: ContextSpine,
        correlation_id: str,
        source_ref: str,
    ) -> List[EvidenceEnvelope]:
        raise NotImplementedError


class FlexibleEvidenceNormalizer(EvidenceNormalizer):
    """Normalizes common JSON shapes without making endpoint-specific assumptions.

    Students should replace/extend source-specific hooks when the baseline audit reveals
    the exact production schemas. Unknown fields remain in structured_data.
    """

    source: SourceCode
    default_freshness: FreshnessClass = FreshnessClass.UNKNOWN

    summary_keys = ("summary", "text", "message", "description", "name", "title")
    id_keys = ("id", "record_id", "recordId", "card_id", "cardId", "asset_id", "assetId")
    observed_keys = ("observed_at", "observedAt", "timestamp", "time", "updated_at", "updatedAt")
    confidence_keys = ("confidence", "score", "probability")

    def _summary(self, record: Dict[str, Any], capability: str) -> str:
        for key in self.summary_keys:
            value = record.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()[:4000]
        return f"{self.source.name} evidence returned for {capability}"

    def _record_id(self, record: Dict[str, Any]) -> Optional[str]:
        for key in self.id_keys:
            value = record.get(key)
            if value is not None:
                return str(value)
        return None

    def _observed_at(self, record: Dict[str, Any]) -> Optional[datetime]:
        for key in self.observed_keys:
            value = _parse_dt(record.get(key))
            if value:
                return value
        return None

    def _confidence(self, record: Dict[str, Any]) -> Optional[float]:
        for key in self.confidence_keys:
            value = record.get(key)
            if isinstance(value, (int, float)):
                return max(0.0, min(1.0, float(value))) if float(value) <= 1 else None
        return None

    def _citations(self, record: Dict[str, Any], source_ref: str) -> List[Citation]:
        raw = record.get("citations")
        if not isinstance(raw, list):
            page = record.get("page") or record.get("page_number")
            return [Citation(label="source", source_ref=source_ref, page=int(page) if isinstance(page, int) else None)] if page else []
        citations: List[Citation] = []
        for i, value in enumerate(raw):
            if isinstance(value, dict):
                citations.append(Citation(
                    label=str(value.get("label") or f"citation-{i+1}"),
                    source_ref=str(value.get("source_ref") or value.get("sourceRef") or source_ref),
                    page=value.get("page") if isinstance(value.get("page"), int) else None,
                    bbox=value.get("bbox") if isinstance(value.get("bbox"), list) else None,
                    uri=value.get("uri") if isinstance(value.get("uri"), str) else None,
                ))
            elif isinstance(value, str):
                citations.append(Citation(label=f"citation-{i+1}", source_ref=value))
        return citations

    def normalize(self, *, payload: Any, capability: str, context: ContextSpine, correlation_id: str, source_ref: str) -> List[EvidenceEnvelope]:
        now = datetime.now(timezone.utc)
        output: List[EvidenceEnvelope] = []
        for item in _as_records(payload):
            record = item if isinstance(item, dict) else {"value": item}
            observed = self._observed_at(record)
            age = (now - observed).total_seconds() if observed and observed.tzinfo else None
            output.append(EvidenceEnvelope(
                evidence_id=new_evidence_id(),
                correlation_id=correlation_id,
                source=self.source,
                capability=capability,
                source_ref=source_ref,
                source_record_id=self._record_id(record),
                context=context,
                freshness_class=self.default_freshness,
                observed_at=observed,
                data_age_seconds=age,
                eligibility=EligibilityState.ELIGIBLE,
                policy_result=PolicyResultState.NOT_EVALUATED,
                approval_status=str(record.get("approval_status")) if record.get("approval_status") is not None else None,
                summary=self._summary(record, capability),
                structured_data=record,
                citations=self._citations(record, source_ref),
                confidence=self._confidence(record),
                selected=True,
                invoked=True,
                returned=True,
            ))
        return output

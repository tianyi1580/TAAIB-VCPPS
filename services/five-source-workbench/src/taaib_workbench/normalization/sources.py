from __future__ import annotations

import re
from typing import Any
from urllib.parse import quote, urlencode

from taaib_workbench.domain.enums import FreshnessClass, SourceCode
from .base import FlexibleEvidenceNormalizer


class AASNormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.AAS
    default_freshness = FreshnessClass.CACHED

    def normalize(self, *, payload, capability, context, correlation_id, source_ref):
        return super().normalize(
            payload=self._describe(payload),
            capability=capability,
            context=context,
            correlation_id=correlation_id,
            source_ref=source_ref,
        )

    @classmethod
    def _describe(cls, payload):
        """Turn ws-a context and hierarchy responses into readable, citable records.

        `/api/vcpps-context` returns one plant; `/api/plant-hierarchy/v2` returns process areas
        with their machines. Any other shape is left to the generic rules.
        """
        if not isinstance(payload, dict):
            return payload
        if payload.get("vcpps_id") and "available_skus" in payload:
            return cls._plant(payload)
        if isinstance(payload.get("process_areas"), list):
            return {"items": [cls._process_area(area) for area in payload["process_areas"] if isinstance(area, dict)]}
        return payload

    @staticmethod
    def _plant(payload):
        name = str(payload.get("display_name") or payload["vcpps_id"])
        parts = [f"{name} (vCPPS {payload['vcpps_id']}), status {payload.get('status') or 'unknown'}"]
        if payload.get("active_sku"):
            parts.append(f"active SKU {payload['active_sku']}")
        if payload.get("available_skus"):
            parts.append("SKUs " + ", ".join(map(str, payload["available_skus"])))
        if payload.get("production_horizon_options"):
            parts.append("production horizons " + ", ".join(map(str, payload["production_horizon_options"])))
        return {
            **payload,
            "id": payload["vcpps_id"],
            "summary": "; ".join(parts) + ".",
            "citations": [{"label": f"vCPPS context: {name}", "source_ref": f"vcpps:{payload['vcpps_id']}"}],
        }

    @staticmethod
    def _process_area(area):
        label = str(area.get("label") or area.get("id") or "process area")
        machines = [m for m in area.get("machines") or [] if isinstance(m, dict)]
        described = []
        for machine in machines:
            counts = [f"{machine[key]} {noun}" for key, noun in (("sensor_count", "sensors"), ("actuator_count", "actuators"))
                      if isinstance(machine.get(key), int)]
            described.append(f"{machine.get('label') or machine.get('id')}" + (f" ({', '.join(counts)})" if counts else ""))
        summary = f"{label}, status {area.get('status') or 'unknown'}: {len(machines)} machine(s)"
        if described:
            summary += ": " + "; ".join(described)
        return {
            **area,
            "summary": summary + ".",
            "citations": [{"label": f"Plant hierarchy: {label}", "source_ref": f"process-area:{area.get('id')}"}],
        }


class TelemetryNormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.TELEMETRY
    default_freshness = FreshnessClass.LIVE


class DescriptiveAINormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.DESCRIPTIVE_AI
    default_freshness = FreshnessClass.NEAR_REAL_TIME


_DOC_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$")


def _document_citation_uri(doc_id: Any, vcpps_id: str | None, page: Any) -> str | None:
    raw_doc = str(doc_id or "").strip()
    raw_vcpps = str(vcpps_id or "").strip()
    if not raw_doc or not raw_vcpps or not _DOC_ID_RE.match(raw_doc):
        return None
    query = urlencode({"vcpps_id": raw_vcpps})
    anchor = f"#page={page}" if isinstance(page, int) and not isinstance(page, bool) and page > 0 else ""
    return f"/intelligence/rag/documents/{quote(raw_doc, safe='')}/file?{query}{anchor}"


class RAGDocumentNormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.RAG_DOCUMENTS
    default_freshness = FreshnessClass.INDEXED

    def normalize(self, *, payload, capability, context, correlation_id, source_ref):
        vcpps_id = getattr(context, "vcpps_id", None)
        return super().normalize(
            payload=self._flatten_passages(payload, vcpps_id=vcpps_id),
            capability=capability,
            context=context,
            correlation_id=correlation_id,
            source_ref=source_ref,
        )

    @classmethod
    def _flatten_passages(cls, payload, *, vcpps_id: str | None = None):
        """Lift passage text, score and page citations out of the retrieval response.

        `/rag/search` nests each passage under `card`; `/rag/cards` returns the cards directly.
        """
        if not isinstance(payload, dict):
            return payload
        flattened = dict(payload)
        if isinstance(payload.get("results"), list):
            flattened["results"] = [cls._flatten_hit(hit, vcpps_id=vcpps_id) for hit in payload["results"]]
        if isinstance(payload.get("cards"), list):
            flattened["cards"] = [
                cls._passage(card, vcpps_id=vcpps_id) if isinstance(card, dict) else card
                for card in payload["cards"]
            ]
        return flattened

    @classmethod
    def _flatten_hit(cls, hit, *, vcpps_id: str | None = None):
        if not isinstance(hit, dict) or not isinstance(hit.get("card"), dict):
            return hit
        return cls._passage(
            hit["card"],
            chunk_id=hit.get("chunk_id"),
            score=hit.get("score"),
            vcpps_id=vcpps_id,
        )

    @staticmethod
    def _passage(card, *, chunk_id=None, score=None, vcpps_id: str | None = None):
        title = str(card.get("doc_title") or card.get("filename") or "document")
        version = card.get("doc_version")
        label = f"{title} {version}" if version else title
        raw_doc_id = card.get("doc_id")
        source_ref = str(raw_doc_id or title)
        citations = []
        for location in card.get("locations") or []:
            if not isinstance(location, dict):
                continue
            page = location.get("page")
            uri = _document_citation_uri(raw_doc_id, vcpps_id, page)
            entry = {"label": label, "source_ref": source_ref, "page": page, "bbox": location.get("bbox")}
            if uri:
                entry["uri"] = uri
            citations.append(entry)
        if not citations:
            uri = _document_citation_uri(raw_doc_id, vcpps_id, None)
            fallback = {"label": label, "source_ref": source_ref}
            if uri:
                fallback["uri"] = uri
            citations = [fallback]
        passage = {**card, "citations": citations, "id": chunk_id or card.get("_id") or card.get("chunk_id")}
        if score is not None:
            passage["score"] = score
        return passage


class ERPNormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.ERP
    default_freshness = FreshnessClass.NEAR_REAL_TIME

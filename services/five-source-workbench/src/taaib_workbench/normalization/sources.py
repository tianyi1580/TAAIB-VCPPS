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


class RAGDocumentNormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.RAG_DOCUMENTS
    default_freshness = FreshnessClass.INDEXED

    def normalize(self, *, payload, capability, context, correlation_id, source_ref):
        return super().normalize(
            payload=self._flatten_passages(payload),
            capability=capability,
            context=context,
            correlation_id=correlation_id,
            source_ref=source_ref,
        )

    @classmethod
    def _flatten_passages(cls, payload):
        """Lift passage text, score and page citations out of the retrieval response.

        `/rag/search` nests each passage under `card`; `/rag/cards` returns the cards directly.
        """
        if not isinstance(payload, dict):
            return payload
        flattened = dict(payload)
        if isinstance(payload.get("results"), list):
            flattened["results"] = [cls._flatten_hit(hit) for hit in payload["results"]]
        if isinstance(payload.get("cards"), list):
            flattened["cards"] = [cls._passage(card) if isinstance(card, dict) else card for card in payload["cards"]]
        return flattened

    @classmethod
    def _flatten_hit(cls, hit):
        if not isinstance(hit, dict) or not isinstance(hit.get("card"), dict):
            return hit
        return cls._passage(hit["card"], chunk_id=hit.get("chunk_id"), score=hit.get("score"))

    @staticmethod
    def _passage(card, *, chunk_id=None, score=None):
        title = str(card.get("doc_title") or card.get("filename") or "document")
        version = card.get("doc_version")
        label = f"{title} {version}" if version else title
        source_ref = str(card.get("doc_id") or title)
        citations = [
            {"label": label, "source_ref": source_ref, "page": location.get("page"), "bbox": location.get("bbox")}
            for location in card.get("locations") or []
            if isinstance(location, dict)
        ] or [{"label": label, "source_ref": source_ref}]
        passage = {**card, "citations": citations, "id": chunk_id or card.get("_id") or card.get("chunk_id")}
        if score is not None:
            passage["score"] = score
        return passage


class ERPNormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.ERP
    default_freshness = FreshnessClass.NEAR_REAL_TIME

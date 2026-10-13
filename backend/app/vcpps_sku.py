"""SKU ids stored on a vCPPS document.

The plant document is the source. Keys live on ``data.processAreas``,
root ``processAreas``, and ``skuProduction``. Telemetry is not scanned here.
"""

from __future__ import annotations

from typing import Any, Dict, Iterable, List, Optional


def merge_sku_ids(*groups: Iterable[Any], active_sku: Optional[str] = None) -> List[str]:
    found: List[str] = []
    for group in groups:
        for key in group or []:
            text = str(key or "").strip()
            if text and text not in found:
                found.append(text)
    active = str(active_sku or "").strip()
    if active and active not in found:
        found.append(active)
    return found


def _dict_keys(value: Any) -> List[str]:
    if isinstance(value, dict):
        return [str(key) for key in value.keys()]
    return []


def process_area_sku_ids(payload: Optional[Dict[str, Any]]) -> List[str]:
    if not isinstance(payload, dict):
        return []
    data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
    return merge_sku_ids(
        _dict_keys(data.get("processAreas")),
        _dict_keys(payload.get("processAreas")),
    )


def sku_ids_from_vcpps_payload(payload: Optional[Dict[str, Any]]) -> List[str]:
    if not isinstance(payload, dict):
        return []
    return merge_sku_ids(
        process_area_sku_ids(payload),
        _dict_keys(payload.get("skuProduction")),
        active_sku=payload.get("activeSku"),
    )

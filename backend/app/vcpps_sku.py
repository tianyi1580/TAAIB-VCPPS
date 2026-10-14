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


def process_areas_by_sku_from_payload(payload: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """SKU-keyed process areas from the vCPPS document.

    ``data.processAreas`` is the stored shape. A pack that still has the
    map at the payload root is accepted so the scope tree does not fall
    through to a full Timescale scan.
    """
    if not isinstance(payload, dict):
        return {}
    data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
    areas = data.get("processAreas")
    if isinstance(areas, dict) and areas:
        return areas
    root = payload.get("processAreas")
    if isinstance(root, dict) and root:
        return root
    return {}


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


_DAY_SECONDS = 86400.0


def _finite_number(value: Any) -> Optional[float]:
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number in (float("inf"), float("-inf")):
        return None
    return number


def _daily_units(entry: Any) -> Optional[float]:
    """``dailyTarget`` when present, otherwise ``dailyVolume``."""
    if not isinstance(entry, dict):
        return None
    daily_target = _finite_number(entry.get("dailyTarget"))
    if daily_target is not None:
        return daily_target
    return _finite_number(entry.get("dailyVolume"))


def sku_production_window_units(
    sku_production: Optional[Dict[str, Any]],
    sku_ids: Optional[Iterable[str]],
    window_seconds: float,
) -> Optional[float]:
    """Target units for the selected run window.

    Sums ``dailyTarget`` (else ``dailyVolume``) and scales by
    ``window_seconds / 86400``. An empty SKU list means every key.
    A SKU with neither daily field is skipped. ``volume`` is not used.
    Returns None when the window is not positive or no selected SKU
    has a daily figure.
    """
    if not isinstance(sku_production, dict) or not sku_production:
        return None
    window = _finite_number(window_seconds)
    if window is None or window <= 0:
        return None

    requested = [str(item).strip() for item in (sku_ids or []) if str(item or "").strip()]
    keys = requested or [str(key) for key in sku_production.keys()]
    daily_total = 0.0
    found = False
    for key in keys:
        daily = _daily_units(sku_production.get(key))
        if daily is None:
            continue
        daily_total += daily
        found = True
    if not found:
        return None
    return daily_total * (window / _DAY_SECONDS)


_NOT_ON_DOCUMENT = "Not on the vCPPS document"
_PROXY_KPI_IDS = {"oee", "downtime", "quality-yield"}


def apply_document_production_kpis(
    cards: List[Dict[str, Any]],
    document_window_units: Optional[float],
) -> List[Dict[str, Any]]:
    """Use the plant document for throughput.

    OEE, downtime, and quality yield are not stored on ``skuProduction``.
    When the document supplies throughput, those cards must not keep the
    telemetry placeholder scores.
    """
    if document_window_units is None:
        return cards
    updated: List[Dict[str, Any]] = []
    for card in cards:
        kpi_id = str(card.get("id") or "")
        if kpi_id == "throughput":
            updated.append(
                {
                    **card,
                    "value": round(float(document_window_units), 2),
                    "unit": "units",
                    "deltaValue": 0.0,
                    "deltaLabel": "From vCPPS skuProduction",
                    "status": "neutral",
                    "sourceMode": "measured",
                }
            )
            continue
        if kpi_id in _PROXY_KPI_IDS:
            updated.append(
                {
                    **card,
                    "value": 0.0,
                    "unit": "",
                    "deltaValue": 0.0,
                    "deltaLabel": _NOT_ON_DOCUMENT,
                    "status": "neutral",
                    "sourceMode": "unavailable",
                }
            )
            continue
        updated.append(card)
    return updated


def document_throughput_cards(document_window_units: Optional[float]) -> List[Dict[str, Any]]:
    """Throughput from the plant document, before the telemetry read finishes.

    An empty list means the document has no daily figure, so the overview
    waits instead of showing a telemetry placeholder.
    """
    if document_window_units is None:
        return []
    shells: List[Dict[str, Any]] = [
        {"id": "oee", "label": "Overall Equipment Effectiveness", "value": 0.0, "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
        {"id": "throughput", "label": "Throughput", "value": 0.0, "unit": "units/hr", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
        {"id": "downtime", "label": "Downtime", "value": 0.0, "unit": "min", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
        {"id": "quality-yield", "label": "Quality Yield", "value": 0.0, "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
    ]
    return apply_document_production_kpis(shells, document_window_units)


def _signal_id(item: Any) -> str:
    if isinstance(item, dict):
        return str(item.get("id") or item.get("idShort") or "").strip()
    return str(item or "").strip()


def document_signal_ids(
    payload: Optional[Dict[str, Any]],
    sku_ids: Optional[Iterable[str]] = None,
    machine_ids: Optional[Iterable[str]] = None,
) -> List[Dict[str, str]]:
    """Sensor and actuator ids on the vCPPS document.

    An empty SKU list uses every SKU key. An empty machine list uses every
    machine. Ids are unique; the same signal on two SKUs is kept once.
    """
    areas_by_sku = process_areas_by_sku_from_payload(payload)
    requested_skus = [str(item).strip() for item in (sku_ids or []) if str(item or "").strip()]
    sku_keys = requested_skus or [str(key) for key in areas_by_sku.keys()]
    machines = {str(item).strip() for item in (machine_ids or []) if str(item or "").strip()}
    found: List[Dict[str, str]] = []
    seen: set[str] = set()
    for sku in sku_keys:
        areas = areas_by_sku.get(sku) or []
        if not isinstance(areas, list):
            continue
        for area in areas:
            if not isinstance(area, dict):
                continue
            area_id = str(area.get("id") or area.get("name") or "").strip()
            for machine in area.get("machineries") or []:
                if not isinstance(machine, dict):
                    continue
                machine_id = str(machine.get("id") or "").strip()
                if machines and machine_id not in machines:
                    continue
                for kind, key in (("sensor", "sensors"), ("actuator", "actuators")):
                    signals = machine.get(key) or []
                    if not isinstance(signals, list):
                        continue
                    for item in signals:
                        signal_id = _signal_id(item)
                        if not signal_id or signal_id in seen:
                            continue
                        seen.add(signal_id)
                        found.append(
                            {
                                "signalId": signal_id,
                                "kind": kind,
                                "machineId": machine_id,
                                "areaId": area_id,
                            }
                        )
    return found


def signals_with_zero_rows(
    document_signals: List[Dict[str, str]],
    observed_ids: Iterable[str],
) -> Dict[str, Any]:
    """Document signals that do not appear in the rows the run read."""
    observed = {str(item).strip() for item in observed_ids if str(item or "").strip() and str(item).strip().lower() != "nan"}
    missing = [item["signalId"] for item in document_signals if item.get("signalId") not in observed]
    return {
        "documentSignalCount": len(document_signals),
        "signalsWithRows": len(document_signals) - len(missing),
        "signalsWithZeroRows": len(missing),
        "missingSignalIds": missing,
    }

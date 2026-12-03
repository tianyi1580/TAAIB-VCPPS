"""SKU ids and scoped throughput helpers stored on vCPPS / vcpps_states documents.

The plant document supplies ``data.processAreas``, root ``processAreas``, and
``skuProduction``. ``aggregate_vcpps_states_throughput`` derives window-scoped
machine production throughput from MongoDB ``vcpps_states`` sensor histories.
"""

from __future__ import annotations

from datetime import datetime, timezone
import math
import re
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


def has_configured_daily_target(
    sku_production: Optional[Dict[str, Any]],
    sku_ids: Optional[Iterable[str]] = None,
) -> bool:
    """Return True iff any selected SKU defines an explicit dailyTarget or a positive dailyVolume.

    In ``skuSwitchingMode == 'total'``, ``dailyVolume`` defaults to ``0`` with no
    ``dailyTarget``, which is an unconfigured placeholder rather than a 0-unit rate.
    """
    if not isinstance(sku_production, dict) or not sku_production:
        return False
    requested = [str(item).strip() for item in (sku_ids or []) if str(item or "").strip()]
    keys = requested or [str(key) for key in sku_production.keys()]
    for key in keys:
        entry = sku_production.get(key)
        if not isinstance(entry, dict):
            continue
        daily_target = _finite_number(entry.get("dailyTarget"))
        if daily_target is not None and daily_target > 0:
            return True
        daily_vol = _finite_number(entry.get("dailyVolume"))
        if daily_vol is not None and daily_vol > 0:
            return True
    return False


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


def _parse_utc_timestamp(raw: Any) -> Optional[datetime]:
    if raw is None:
        return None
    if isinstance(raw, datetime):
        return raw.astimezone(timezone.utc) if raw.tzinfo else raw.replace(tzinfo=timezone.utc)
    if hasattr(raw, "to_pydatetime"):
        try:
            dt = raw.to_pydatetime()
            return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except Exception:
            pass
    text = str(raw).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
        return dt.astimezone(timezone.utc) if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def format_kpi_window_label(
    start_ts: Any,
    end_ts: Any,
    window_seconds: Optional[float] = None,
) -> Optional[str]:
    """Format a compact UTC window string identifying the KPI query bounds."""
    start_dt = _parse_utc_timestamp(start_ts)
    end_dt = _parse_utc_timestamp(end_ts)
    if start_dt is None or end_dt is None:
        return None
    duration_sec = _finite_number(window_seconds)
    if duration_sec is None or duration_sec <= 0:
        duration_sec = max((end_dt - start_dt).total_seconds(), 0.0)
    hours = duration_sec / 3600.0
    if hours >= 24 and abs(hours / 24.0 - round(hours / 24.0)) < 0.05:
        span_tag = f"{int(round(hours / 24.0))}d"
    elif hours >= 1 and abs(hours - round(hours)) < 0.05:
        span_tag = f"{int(round(hours))}h"
    elif duration_sec >= 60:
        span_tag = f"{int(round(duration_sec / 60.0))}m"
    else:
        span_tag = f"{int(round(duration_sec))}s"
    return f"{start_dt.strftime('%Y-%m-%d %H:%M')} – {end_dt.strftime('%Y-%m-%d %H:%M')} UTC ({span_tag})"


_PRODUCTION_COUNTER_PATTERN = re.compile(
    r"(produced[_\-\s]?units|good[_\-\s]?units|completed[_\-\s]?units|part[_\-\s]?count(?:er)?|"
    r"unit[_\-\s]?count(?:er)?|bottle[_\-\s]?count(?:er)?|pack[_\-\s]?count(?:er)?|throughput[_\-\s]?count(?:er)?)",
    re.IGNORECASE,
)


def _counter_delta_and_resets(values: List[float]) -> tuple[float, int]:
    if len(values) < 2:
        return 0.0, 0
    total = 0.0
    resets = 0
    prev = values[0]
    for cur in values[1:]:
        diff = cur - prev
        if diff >= 0:
            total += diff
        elif cur >= 0 and prev > 0 and cur < prev * 0.5:
            # Counter rollover / batch reset: count observations accrued after reset
            resets += 1
            total += cur
        prev = cur
    return total, resets


def aggregate_vcpps_states_throughput(
    states_doc: Optional[Dict[str, Any]],
    *,
    start_ts: Any,
    end_ts: Any,
    window_seconds: float,
    process_area_ids: Optional[Iterable[str]] = None,
    machine_ids: Optional[Iterable[str]] = None,
) -> Dict[str, Any]:
    """Aggregate factory-machine production counter throughput from MongoDB ``vcpps_states``.

    Filters ``sensorStates[pa][machine][sensor].history`` strictly to ``[start_ts, end_ts]``
    and optional ``process_area_ids`` / ``machine_ids``. Returns ``signal_status='no_data'``
    when no observations exist in the window, ``'unavailable'`` when observations exist
    without a cumulative production counter, or ``'ok'`` with ``throughput_units_per_hour``.
    """
    start_dt = _parse_utc_timestamp(start_ts)
    end_dt = _parse_utc_timestamp(end_ts)
    runtime_hours = max(float(_finite_number(window_seconds) or 0.0), 1.0) / 3600.0
    pa_filter = {str(x).strip() for x in (process_area_ids or []) if str(x or "").strip()}
    machine_filter = {str(x).strip() for x in (machine_ids or []) if str(x or "").strip()}

    empty_result: Dict[str, Any] = {
        "throughput_units_per_hour": None,
        "produced_units_total": 0.0,
        "throughput_by_process_area": {},
        "throughput_by_machine_scope": {},
        "signal_name": None,
        "signal_status": "no_data",
        "signal_note": "No machine observations found in MongoDB vcpps_states for the selected window.",
        "counter_resets": 0,
        "observation_count": 0,
        "latest_timestamp_utc": None,
    }
    if not isinstance(states_doc, dict):
        return empty_result
    sensor_states = states_doc.get("sensorStates")
    if not isinstance(sensor_states, dict) or not sensor_states:
        return empty_result

    observation_count = 0
    latest_dt: Optional[datetime] = None
    per_sensor: Dict[str, Dict[str, List[tuple[datetime, float]]]] = {}

    for pa_id, machines_map in sensor_states.items():
        pa_key = str(pa_id or "").strip()
        if pa_filter and pa_key not in pa_filter:
            continue
        if not isinstance(machines_map, dict):
            continue
        for machine_key_raw, sensors_map in machines_map.items():
            machine_key = str(machine_key_raw or "").strip()
            if machine_filter and machine_key not in machine_filter:
                continue
            if not isinstance(sensors_map, dict):
                continue
            for sensor_id_raw, sensor_entry in sensors_map.items():
                sensor_id = str(sensor_id_raw or "").strip()
                if not sensor_id or not isinstance(sensor_entry, dict):
                    continue
                history = sensor_entry.get("history")
                points: List[tuple[datetime, float]] = []
                if isinstance(history, list):
                    for row in history:
                        if not isinstance(row, dict):
                            continue
                        ts = _parse_utc_timestamp(row.get("timestamp"))
                        val = _finite_number(row.get("value"))
                        if ts is None or val is None:
                            continue
                        if start_dt is not None and ts < start_dt:
                            continue
                        if end_dt is not None and ts > end_dt:
                            continue
                        points.append((ts, val))
                if points:
                    points.sort(key=lambda item: item[0])
                    observation_count += len(points)
                    if latest_dt is None or points[-1][0] > latest_dt:
                        latest_dt = points[-1][0]
                    scope_key = f"{pa_key}::{machine_key}"
                    per_sensor.setdefault(sensor_id, {})[scope_key] = points

    latest_iso = latest_dt.isoformat().replace("+00:00", "Z") if latest_dt is not None else None
    if observation_count == 0:
        return empty_result

    best: Optional[Dict[str, Any]] = None
    for sensor_id, scoped_points in sorted(per_sensor.items()):
        if not _PRODUCTION_COUNTER_PATTERN.search(sensor_id):
            continue
        pa_units: Dict[str, float] = {}
        machine_units: Dict[str, float] = {}
        total_units = 0.0
        total_resets = 0
        for scope_key, pts in scoped_points.items():
            pa_key = scope_key.split("::", 1)[0]
            units, resets = _counter_delta_and_resets([v for _, v in pts])
            if units <= 0:
                continue
            pa_units[pa_key] = pa_units.get(pa_key, 0.0) + units
            machine_units[scope_key] = machine_units.get(scope_key, 0.0) + units
            total_units += units
            total_resets += resets
        if total_units <= 0:
            continue
        score = math.log10(total_units + 1.0)
        candidate = {
            "throughput_units_per_hour": round(total_units / runtime_hours, 3),
            "produced_units_total": round(total_units, 3),
            "throughput_by_process_area": {k: round(v / runtime_hours, 3) for k, v in pa_units.items()},
            "throughput_by_machine_scope": {k: round(v / runtime_hours, 3) for k, v in machine_units.items()},
            "signal_name": sensor_id,
            "signal_status": "ok",
            "signal_note": f"Measured from MongoDB vcpps_states counter '{sensor_id}'.",
            "counter_resets": total_resets,
            "observation_count": observation_count,
            "latest_timestamp_utc": latest_iso,
            "_score": score,
        }
        if best is None or float(candidate["_score"]) > float(best["_score"]):
            best = candidate

    if best is not None:
        best.pop("_score", None)
        return best

    return {
        **empty_result,
        "signal_status": "unavailable",
        "signal_note": "Machine observations found in vcpps_states, but no production-counter sensor matched.",
        "observation_count": observation_count,
        "latest_timestamp_utc": latest_iso,
    }


_NOT_ON_DOCUMENT = "Not on the vCPPS document"
_NO_WINDOW_DATA = "No data in selected time window"
_NO_COUNTER_OR_TARGET = "No production counter or daily target in window"
_PROXY_KPI_IDS = {"oee", "downtime", "quality-yield"}


def _with_provenance_meta(
    card: Dict[str, Any],
    *,
    source_label: Optional[str] = None,
    window_label: Optional[str] = None,
    timestamp_utc: Optional[str] = None,
) -> Dict[str, Any]:
    out = dict(card)
    if source_label is not None:
        out["sourceLabel"] = source_label
    if window_label is not None:
        out["windowLabel"] = window_label
    if timestamp_utc is not None:
        out["timestampUtc"] = timestamp_utc
    return out


def build_empty_window_kpi_cards(
    *,
    window_label: Optional[str] = None,
    timestamp_utc: Optional[str] = None,
    source_label: str = "No machine observations in window",
) -> List[Dict[str, Any]]:
    """Explicit ``no_data`` throughput card and ``unavailable`` sibling cards for an empty window."""
    return [
        _with_provenance_meta(
            {
                "id": "oee",
                "label": "Overall Equipment Effectiveness",
                "value": 0.0,
                "unit": "",
                "deltaValue": 0.0,
                "deltaLabel": _NO_WINDOW_DATA,
                "status": "neutral",
                "sourceMode": "unavailable",
            },
            source_label=source_label,
            window_label=window_label,
            timestamp_utc=timestamp_utc,
        ),
        _with_provenance_meta(
            {
                "id": "throughput",
                "label": "Throughput",
                "value": 0.0,
                "unit": "units/hr",
                "deltaValue": 0.0,
                "deltaLabel": _NO_WINDOW_DATA,
                "status": "neutral",
                "sourceMode": "no_data",
            },
            source_label=source_label,
            window_label=window_label,
            timestamp_utc=timestamp_utc,
        ),
        _with_provenance_meta(
            {
                "id": "downtime",
                "label": "Downtime",
                "value": 0.0,
                "unit": "",
                "deltaValue": 0.0,
                "deltaLabel": _NO_WINDOW_DATA,
                "status": "neutral",
                "sourceMode": "unavailable",
            },
            source_label=source_label,
            window_label=window_label,
            timestamp_utc=timestamp_utc,
        ),
        _with_provenance_meta(
            {
                "id": "quality-yield",
                "label": "Quality Yield",
                "value": 0.0,
                "unit": "",
                "deltaValue": 0.0,
                "deltaLabel": _NO_WINDOW_DATA,
                "status": "neutral",
                "sourceMode": "unavailable",
            },
            source_label=source_label,
            window_label=window_label,
            timestamp_utc=timestamp_utc,
        ),
    ]


def apply_document_production_kpis(
    cards: List[Dict[str, Any]],
    document_window_units: Optional[float],
    *,
    configured_daily_target: bool = True,
    measured_machine_throughput: Optional[float] = None,
    measured_machine_source: Optional[str] = None,
    window_label: Optional[str] = None,
    timestamp_utc: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Resolve throughput from measured machine counters or ``skuProduction``.

    - When ``measured_machine_throughput`` (> 0) is supplied from TimescaleDB or
      MongoDB ``vcpps_states``, throughput uses that real machine measurement.
    - Otherwise, when ``document_window_units`` comes from a positive configured
      ``skuProduction`` target, throughput reports ``From vCPPS skuProduction``.
    - When ``document_window_units == 0`` solely because ``dailyVolume == 0`` with
      no ``dailyTarget`` (``configured_daily_target=False``) and no machine counter
      exists, throughput reports ``sourceMode='no_data'`` instead of a misleading
      ``0 units``.
    - OEE, downtime, and quality yield remain ``unavailable`` whenever proxy scores
      would otherwise masquerade as document/counter measurements.
    """
    measured_rate = _finite_number(measured_machine_throughput)
    has_measured_machine = measured_rate is not None and measured_rate > 0.0

    if document_window_units is None and not has_measured_machine:
        if window_label is None and timestamp_utc is None:
            return cards
        return [
            _with_provenance_meta(
                card,
                source_label=card.get("sourceLabel"),
                window_label=window_label,
                timestamp_utc=timestamp_utc,
            )
            for card in cards
        ]

    updated: List[Dict[str, Any]] = []
    for card in cards:
        kpi_id = str(card.get("id") or "")
        if kpi_id == "throughput":
            if has_measured_machine:
                src = measured_machine_source or "Factory machine counter telemetry"
                updated.append(
                    _with_provenance_meta(
                        {
                            **card,
                            "value": round(float(measured_rate), 2),
                            "unit": "units/hr",
                            "deltaValue": 0.0,
                            "deltaLabel": f"Measured ({src})",
                            "status": "neutral",
                            "sourceMode": "measured",
                        },
                        source_label=src,
                        window_label=window_label,
                        timestamp_utc=timestamp_utc,
                    )
                )
            elif not configured_daily_target and float(document_window_units or 0.0) <= 0.0:
                updated.append(
                    _with_provenance_meta(
                        {
                            **card,
                            "value": 0.0,
                            "unit": "units/hr",
                            "deltaValue": 0.0,
                            "deltaLabel": _NO_COUNTER_OR_TARGET,
                            "status": "neutral",
                            "sourceMode": "no_data",
                        },
                        source_label="vCPPS skuProduction (no daily target)",
                        window_label=window_label,
                        timestamp_utc=timestamp_utc,
                    )
                )
            else:
                updated.append(
                    _with_provenance_meta(
                        {
                            **card,
                            "value": round(float(document_window_units or 0.0), 2),
                            "unit": "units",
                            "deltaValue": 0.0,
                            "deltaLabel": "From vCPPS skuProduction",
                            "status": "neutral",
                            "sourceMode": "measured",
                        },
                        source_label="MongoDB vCPPS skuProduction" if (window_label or timestamp_utc) else None,
                        window_label=window_label,
                        timestamp_utc=timestamp_utc,
                    )
                )
            continue
        if kpi_id in _PROXY_KPI_IDS:
            updated.append(
                _with_provenance_meta(
                    {
                        **card,
                        "value": 0.0,
                        "unit": "",
                        "deltaValue": 0.0,
                        "deltaLabel": _NOT_ON_DOCUMENT,
                        "status": "neutral",
                        "sourceMode": "unavailable",
                    },
                    source_label="vCPPS document" if (window_label or timestamp_utc) else None,
                    window_label=window_label,
                    timestamp_utc=timestamp_utc,
                )
            )
            continue
        updated.append(
            _with_provenance_meta(
                card,
                window_label=window_label,
                timestamp_utc=timestamp_utc,
            )
        )
    return updated


def document_throughput_cards(
    document_window_units: Optional[float],
    *,
    configured_daily_target: bool = True,
    window_label: Optional[str] = None,
    timestamp_utc: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Throughput from the plant document, before the telemetry read finishes.

    An empty list means the document has no positive daily figure, so the overview
    waits for telemetry instead of flashing ``0 units`` during compute.
    """
    if document_window_units is None:
        return []
    if not configured_daily_target and float(document_window_units) <= 0.0:
        return []
    shells: List[Dict[str, Any]] = [
        {"id": "oee", "label": "Overall Equipment Effectiveness", "value": 0.0, "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
        {"id": "throughput", "label": "Throughput", "value": 0.0, "unit": "units/hr", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
        {"id": "downtime", "label": "Downtime", "value": 0.0, "unit": "min", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
        {"id": "quality-yield", "label": "Quality Yield", "value": 0.0, "unit": "%", "deltaValue": 0.0, "deltaLabel": "", "status": "neutral", "sourceMode": "estimated"},
    ]
    return apply_document_production_kpis(
        shells,
        document_window_units,
        configured_daily_target=configured_daily_target,
        window_label=window_label,
        timestamp_utc=timestamp_utc,
    )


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

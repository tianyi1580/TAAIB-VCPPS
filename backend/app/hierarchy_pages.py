"""Plant manifest and paged equipment.

Slide 22 SCL-01: the first response describes the plant without the sensor tree.
Slide 22 SCL-02: machines arrive in pages. A plant with 4 machines or fewer
keeps the existing full hierarchy.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from .vcpps_sku import process_areas_by_sku_from_payload

SMALL_PLANT_MACHINE_LIMIT = 4
DEFAULT_PAGE_SIZE = 20
MAX_PAGE_SIZE = 100


def clamp_page_size(page_size: Optional[int]) -> int:
    try:
        size = int(page_size or DEFAULT_PAGE_SIZE)
    except (TypeError, ValueError):
        size = DEFAULT_PAGE_SIZE
    return max(1, min(size, MAX_PAGE_SIZE))


def decode_cursor(cursor: Optional[str]) -> int:
    raw = str(cursor or "").strip()
    if not raw:
        return 0
    if not raw.isdigit():
        raise ValueError("cursor")
    return int(raw)


def _areas(payload: Optional[Dict[str, Any]], sku: str) -> List[Dict[str, Any]]:
    grouped = process_areas_by_sku_from_payload(payload)
    areas = grouped.get(sku) or []
    if not isinstance(areas, list):
        return []
    return [area for area in areas if isinstance(area, dict)]


def _counts(machine: Dict[str, Any]) -> tuple[int, int]:
    sensors = machine.get("sensors") or []
    actuators = machine.get("actuators") or []
    return (
        len(sensors) if isinstance(sensors, list) else 0,
        len(actuators) if isinstance(actuators, list) else 0,
    )


def _machine_id(area_id: str, machine: Dict[str, Any], index: int) -> str:
    raw = machine.get("id")
    token = str(raw) if raw not in (None, "") else f"{index + 1}"
    return f"{area_id}::{token}"


def _machine_label(machine: Dict[str, Any], index: int) -> str:
    return str(machine.get("name") or f"Machine {index + 1}").strip() or f"Machine {index + 1}"


def build_plant_manifest(payload: Optional[Dict[str, Any]], sku: str) -> Dict[str, Any]:
    """Area counts only. No machine cards and no signal lists."""
    areas_out: List[Dict[str, Any]] = []
    total_machines = 0
    total_sensors = 0
    total_actuators = 0
    for area in _areas(payload, sku):
        area_id = str(area.get("id") or area.get("name") or "area")
        machines = [item for item in (area.get("machineries") or []) if isinstance(item, dict)]
        sensor_count = 0
        actuator_count = 0
        for machine in machines:
            sensors, actuators = _counts(machine)
            sensor_count += sensors
            actuator_count += actuators
        total_machines += len(machines)
        total_sensors += sensor_count
        total_actuators += actuator_count
        areas_out.append(
            {
                "id": area_id,
                "label": str(area.get("name") or area_id),
                "machineCount": len(machines),
                "sensorCount": sensor_count,
                "actuatorCount": actuator_count,
            }
        )
    updated = str((payload or {}).get("updatedAt") or (payload or {}).get("revision") or "")
    revision = f"{sku}:{len(areas_out)}:{total_machines}:{updated}"
    return {
        "sku": sku,
        "revision": revision,
        "totalAreas": len(areas_out),
        "totalMachines": total_machines,
        "totalSensors": total_sensors,
        "totalActuators": total_actuators,
        "smallPlant": total_machines <= SMALL_PLANT_MACHINE_LIMIT,
        "areas": areas_out,
    }


def _find_area(payload: Optional[Dict[str, Any]], sku: str, area_id: str) -> Optional[Dict[str, Any]]:
    wanted = str(area_id or "").strip()
    for area in _areas(payload, sku):
        if str(area.get("id") or area.get("name") or "") == wanted:
            return area
    return None


def page_area_machines(
    payload: Optional[Dict[str, Any]],
    sku: str,
    area_id: str,
    *,
    cursor: Optional[str] = None,
    page_size: Optional[int] = None,
    paused_machines: Optional[set[str]] = None,
) -> Dict[str, Any]:
    area = _find_area(payload, sku, area_id)
    if area is None:
        raise KeyError(area_id)
    offset = decode_cursor(cursor)
    size = clamp_page_size(page_size)
    machines = [item for item in (area.get("machineries") or []) if isinstance(item, dict)]
    window = machines[offset : offset + size]
    paused = paused_machines or set()
    area_name = str(area.get("name") or area_id)
    cards: List[Dict[str, Any]] = []
    for index, machine in enumerate(window, start=offset):
        label = _machine_label(machine, index)
        sensors, actuators = _counts(machine)
        paused_key = f"{area_name}.{label}"
        cards.append(
            {
                "id": _machine_id(str(area.get("id") or area_id), machine, index),
                "label": label,
                "status": "paused" if paused_key in paused else "ready",
                "kind": str(machine.get("machineKind") or machine.get("type") or "Machine asset"),
                "sensorCount": sensors,
                "actuatorCount": actuators,
            }
        )
    next_offset = offset + size
    return {
        "areaId": str(area.get("id") or area_id),
        "revision": build_plant_manifest(payload, sku)["revision"],
        "offset": offset,
        "pageSize": size,
        "totalMachines": len(machines),
        "nextCursor": str(next_offset) if next_offset < len(machines) else None,
        "machines": cards,
    }


def page_scope_keys(
    payload: Optional[Dict[str, Any]],
    sku: str,
    *,
    cursor: Optional[str] = None,
    page_size: Optional[int] = None,
) -> Dict[str, Any]:
    """Selection keys only. Select all does not download sensor lists."""
    offset = decode_cursor(cursor)
    size = clamp_page_size(page_size)
    keys: List[str] = []
    for area in _areas(payload, sku):
        area_id = str(area.get("id") or area.get("name") or "area")
        machines = [item for item in (area.get("machineries") or []) if isinstance(item, dict)]
        for index, machine in enumerate(machines):
            machine_id = _machine_id(area_id, machine, index)
            keys.append(f"{area_id}::{machine_id}")
    next_offset = offset + size
    return {
        "revision": build_plant_manifest(payload, sku)["revision"],
        "offset": offset,
        "pageSize": size,
        "totalMachines": len(keys),
        "nextCursor": str(next_offset) if next_offset < len(keys) else None,
        "scopeKeys": keys[offset:next_offset],
    }


def _detail_items(values: Any, fallback: str) -> List[Dict[str, Optional[str]]]:
    if isinstance(values, list):
        items: List[Dict[str, Optional[str]]] = []
        for entry in values:
            if isinstance(entry, dict):
                label = str(entry.get("name") or entry.get("id") or fallback)
                value = entry.get("id") or entry.get("unit") or entry.get("value")
                items.append({"label": label, "value": None if value is None else str(value)})
            else:
                text = str(entry or "").strip()
                if text:
                    items.append({"label": text, "value": None})
        return items
    if isinstance(values, dict):
        return [{"label": str(key), "value": str(val)} for key, val in values.items()]
    return []


def machine_signal_detail(
    payload: Optional[Dict[str, Any]],
    sku: str,
    scope_key: str,
) -> Dict[str, Any]:
    """Sensors and actuators for one machine. The manifest does not carry this list."""
    raw = str(scope_key or "").strip()
    if "::" not in raw:
        raise KeyError(scope_key)
    area_id, machine_token = raw.split("::", 1)
    area = _find_area(payload, sku, area_id)
    if area is None:
        raise KeyError(scope_key)
    machines = [item for item in (area.get("machineries") or []) if isinstance(item, dict)]
    for index, machine in enumerate(machines):
        if _machine_id(area_id, machine, index) == raw or str(machine.get("id") or "") == machine_token:
            sensors = _detail_items(machine.get("sensors") or [], "Sensor")
            actuators = _detail_items(machine.get("actuators") or [], "Actuator")
            return {
                "id": _machine_id(area_id, machine, index),
                "label": _machine_label(machine, index),
                "areaId": area_id,
                "summary": f"{len(sensors)} sensor signals and {len(actuators)} actuator signals.",
                "sensors": sensors,
                "actuators": actuators,
            }
    raise KeyError(scope_key)

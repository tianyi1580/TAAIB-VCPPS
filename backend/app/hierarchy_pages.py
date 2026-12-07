"""Plant manifest and paged equipment.

Slide 22 SCL-01: the first response describes the plant without the sensor tree.
Slide 22 SCL-02: machines arrive in pages. A plant with 4 machines or fewer
keeps the existing full hierarchy.
Slide 22 SCL-03: continuation tokens carry the plant revision so a later page
still belongs to the same document snapshot the operator started paging.
Slide 23 SCL-06: pages re-read the live vCPPS document. There is no second
cached tree; revision mismatch rejects a stale continuation.
"""

from __future__ import annotations

import base64
import hashlib
from typing import Any, Dict, List, Optional

from .asset_labels import asset_display_label
from .vcpps_sku import process_areas_by_sku_from_payload

SMALL_PLANT_MACHINE_LIMIT = 4
DEFAULT_PAGE_SIZE = 20
MAX_PAGE_SIZE = 100
# Slide 22 SCL-04: clients should not open more than this many page fetches at once.
# Enforced in the Intelligence UI fetch gate; pageSize is also capped above.
MAX_HIERARCHY_FETCH_CONCURRENCY = 2
_TOKEN_PREFIX = "v1"


class RevisionMismatchError(ValueError):
    """The plant document no longer matches the page the client started from."""

    def __init__(self, current_revision: str, token_revision: str = ""):
        self.current_revision = current_revision
        self.token_revision = token_revision
        super().__init__("revision")


def clamp_page_size(page_size: Optional[int]) -> int:
    try:
        size = int(page_size or DEFAULT_PAGE_SIZE)
    except (TypeError, ValueError):
        size = DEFAULT_PAGE_SIZE
    return max(1, min(size, MAX_PAGE_SIZE))


def encode_continuation(revision: str, offset: int) -> str:
    """Opaque token: revision + offset. Not a bare page number."""
    raw = f"{_TOKEN_PREFIX}|{revision}|{int(offset)}".encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def decode_continuation(cursor: Optional[str], current_revision: str) -> int:
    """Return the offset for the next page, or raise if the snapshot moved."""
    raw = str(cursor or "").strip()
    if not raw:
        return 0
    # Legacy bare digits from Part 2: still work only for the current revision
    # when the caller also passes that revision (see page helpers).
    if raw.isdigit():
        return int(raw)
    padded = raw + ("=" * (-len(raw) % 4))
    try:
        decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
    except Exception as exc:
        raise ValueError("cursor") from exc
    parts = decoded.split("|", 2)
    if len(parts) != 3 or parts[0] != _TOKEN_PREFIX:
        raise ValueError("cursor")
    _prefix, token_revision, offset_raw = parts
    if not offset_raw.isdigit():
        raise ValueError("cursor")
    if token_revision != current_revision:
        raise RevisionMismatchError(current_revision, token_revision)
    return int(offset_raw)


# Back-compat name used by older tests / callers.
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


def _ordered_machine_fingerprint(payload: Optional[Dict[str, Any]], sku: str) -> str:
    """Short digest of the real ordered equipment list (the live document state)."""
    parts: List[str] = []
    for area in _areas(payload, sku):
        area_id = str(area.get("id") or area.get("name") or "area")
        machines = [item for item in (area.get("machineries") or []) if isinstance(item, dict)]
        for index, machine in enumerate(machines):
            parts.append(_machine_id(area_id, machine, index))
    digest = hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()
    return digest[:12]


def _plant_revision(payload: Optional[Dict[str, Any]], sku: str, area_count: int, machine_count: int) -> str:
    updated = str((payload or {}).get("updatedAt") or (payload or {}).get("revision") or "")
    fingerprint = _ordered_machine_fingerprint(payload, sku)
    return f"{sku}:{area_count}:{machine_count}:{updated}:{fingerprint}"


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
    revision = _plant_revision(payload, sku, len(areas_out), total_machines)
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


def _resolve_page_offset(
    cursor: Optional[str],
    *,
    current_revision: str,
    requested_revision: Optional[str],
) -> int:
    """First page needs no token. Later pages must match the live document revision."""
    raw = str(cursor or "").strip()
    if not raw:
        # Opening "Show machines" establishes the live revision in the response.
        return 0
    if requested_revision and requested_revision != current_revision:
        raise RevisionMismatchError(current_revision, requested_revision)
    if raw.isdigit():
        # Part 2 clients: only allow a bare offset when they also send the live revision.
        if not requested_revision:
            raise ValueError("cursor")
        return int(raw)
    return decode_continuation(raw, current_revision)


def page_area_machines(
    payload: Optional[Dict[str, Any]],
    sku: str,
    area_id: str,
    *,
    cursor: Optional[str] = None,
    page_size: Optional[int] = None,
    paused_machines: Optional[set[str]] = None,
    revision: Optional[str] = None,
) -> Dict[str, Any]:
    area = _find_area(payload, sku, area_id)
    if area is None:
        raise KeyError(area_id)
    current_revision = build_plant_manifest(payload, sku)["revision"]
    offset = _resolve_page_offset(cursor, current_revision=current_revision, requested_revision=revision)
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
                "label": asset_display_label(label, machine.get("id")),
                "status": "paused" if paused_key in paused else "ready",
                "kind": str(machine.get("machineKind") or machine.get("type") or "Machine asset"),
                "sensorCount": sensors,
                "actuatorCount": actuators,
            }
        )
    next_offset = offset + size
    return {
        "areaId": str(area.get("id") or area_id),
        "revision": current_revision,
        "offset": offset,
        "pageSize": size,
        "totalMachines": len(machines),
        "nextCursor": encode_continuation(current_revision, next_offset) if next_offset < len(machines) else None,
        "machines": cards,
    }


def page_scope_keys(
    payload: Optional[Dict[str, Any]],
    sku: str,
    *,
    cursor: Optional[str] = None,
    page_size: Optional[int] = None,
    revision: Optional[str] = None,
) -> Dict[str, Any]:
    """Selection keys only. Select all does not download sensor lists."""
    current_revision = build_plant_manifest(payload, sku)["revision"]
    offset = _resolve_page_offset(cursor, current_revision=current_revision, requested_revision=revision)
    size = clamp_page_size(page_size)
    keys: List[str] = []
    for area in _areas(payload, sku):
        area_id = str(area.get("id") or area.get("name") or "area")
        machines = [item for item in (area.get("machineries") or []) if isinstance(item, dict)]
        for index, machine in enumerate(machines):
            keys.append(_machine_id(area_id, machine, index))
    next_offset = offset + size
    return {
        "revision": current_revision,
        "offset": offset,
        "pageSize": size,
        "totalMachines": len(keys),
        "nextCursor": encode_continuation(current_revision, next_offset) if next_offset < len(keys) else None,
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
                "label": asset_display_label(_machine_label(machine, index), machine.get("id")),
                "areaId": area_id,
                "summary": f"{len(sensors)} sensor signals and {len(actuators)} actuator signals.",
                "sensors": sensors,
                "actuators": actuators,
            }
    raise KeyError(scope_key)

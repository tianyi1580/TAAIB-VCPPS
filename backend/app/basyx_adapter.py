"""BaSyx adapter for the active backend runtime path.

This mirrors normalization patterns from services/ws-b-knowledge-rag/basyx/basyx_service.py,
while keeping active-backend-specific fallback behavior and response contracts.
"""

from __future__ import annotations

import json
import logging
import os
from typing import Any, Dict, List, Optional, Tuple
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

from .schemas import (
    BasyxShellSummary,
    BasyxShellsResponse,
    BasyxSubmodelSummary,
    BasyxSubmodelDetailResponse,
    BasyxZoneDetailResponse,
    BasyxZoneSummary,
    BasyxZonesResponse,
)

logger = logging.getLogger(__name__)


def _emit_basyx_debug(message: str) -> None:
    logger.warning(message)
    print(message)


_FALLBACK_SUBMODELS: List[BasyxSubmodelSummary] = [
    BasyxSubmodelSummary(
        id="submodel-milling-process",
        idShort="MillingProcess",
        kind="Instance",
        description="Fallback milling process parameters",
        semanticIds=["urn:tiemac:semantic:milling:process"],
        elementCount=3,
        elementIdShorts=["ThroughputSetpoint", "FeedRate", "MoistureTarget"],
        elementSummaries=[
            {"idShort": "ThroughputSetpoint", "modelType": "Property", "value": "420"},
            {"idShort": "FeedRate", "modelType": "Property", "value": "1.8"},
            {"idShort": "MoistureTarget", "modelType": "Property", "value": "12.0"},
        ],
    ),
    BasyxSubmodelSummary(
        id="submodel-packaging-quality",
        idShort="PackagingQuality",
        kind="Instance",
        description="Fallback packaging quality configuration",
        semanticIds=["urn:tiemac:semantic:packaging:quality"],
        elementCount=2,
        elementIdShorts=["SealTemperature", "RejectThreshold"],
        elementSummaries=[
            {"idShort": "SealTemperature", "modelType": "Property", "value": "178"},
            {"idShort": "RejectThreshold", "modelType": "Property", "value": "0.03"},
        ],
    ),
]

_FALLBACK_SUBMODEL_MAP: Dict[str, BasyxSubmodelSummary] = {item.id: item for item in _FALLBACK_SUBMODELS}

_FALLBACK_SHELLS: List[BasyxShellSummary] = [
    BasyxShellSummary(
        id="zone-milling",
        idShort="MillingZone",
        displayName="Milling Zone",
        assetKind="Instance",
        globalAssetId="urn:tiemac:asset:zone:milling",
        submodelIds=["submodel-milling-process"],
        submodelCount=1,
        assetRef={
            "assetId": "zone-milling",
            "assetName": "Milling Zone",
            "assetType": "Instance",
        },
    ),
    BasyxShellSummary(
        id="zone-packaging",
        idShort="PackagingZone",
        displayName="Packaging Zone",
        assetKind="Instance",
        globalAssetId="urn:tiemac:asset:zone:packaging",
        submodelIds=["submodel-packaging-quality"],
        submodelCount=1,
        assetRef={
            "assetId": "zone-packaging",
            "assetName": "Packaging Zone",
            "assetType": "Instance",
        },
    ),
]


def _pick_display_name(display_name_list: Any) -> Optional[str]:
    if not isinstance(display_name_list, list):
        return None

    for item in display_name_list:
        if isinstance(item, dict) and item.get("language") == "en":
            return item.get("text")

    if display_name_list and isinstance(display_name_list[0], dict):
        return display_name_list[0].get("text")
    return None


def _pick_description(description_list: Any) -> Optional[str]:
    if not isinstance(description_list, list):
        return None

    for item in description_list:
        if isinstance(item, dict) and item.get("language") == "en":
            return item.get("text")

    if description_list and isinstance(description_list[0], dict):
        return description_list[0].get("text")
    return None


def _extract_submodel_ids(submodel_refs: Any) -> List[str]:
    submodel_ids: List[str] = []
    if not isinstance(submodel_refs, list):
        return submodel_ids

    for submodel_ref in submodel_refs:
        if not isinstance(submodel_ref, dict):
            continue
        keys = submodel_ref.get("keys", [])
        if not isinstance(keys, list):
            continue
        for key in keys:
            if isinstance(key, dict) and key.get("type") == "Submodel" and key.get("value"):
                submodel_ids.append(str(key.get("value")))

    return submodel_ids


def _extract_semantic_values(semantic_id: Any) -> List[str]:
    values: List[str] = []
    if not isinstance(semantic_id, dict):
        return values

    keys = semantic_id.get("keys", [])
    if not isinstance(keys, list):
        return values

    for key in keys:
        if isinstance(key, dict) and key.get("value"):
            values.append(str(key.get("value")))

    return values


def _normalize_shell(shell: Dict[str, Any]) -> BasyxShellSummary:
    submodel_ids = _extract_submodel_ids(shell.get("submodels", []))
    display_name = _pick_display_name(shell.get("displayName"))
    return BasyxShellSummary(
        id=str(shell.get("id") or ""),
        idShort=shell.get("idShort"),
        displayName=display_name,
        assetKind=shell.get("assetInformation", {}).get("assetKind") if isinstance(shell.get("assetInformation"), dict) else None,
        globalAssetId=shell.get("assetInformation", {}).get("globalAssetId") if isinstance(shell.get("assetInformation"), dict) else None,
        submodelIds=submodel_ids,
        submodelCount=len(submodel_ids),
        assetRef={
            "assetId": str(shell.get("id") or ""),
            "assetName": display_name or shell.get("idShort") or shell.get("id") or "unknown",
            "assetType": shell.get("assetInformation", {}).get("assetKind") if isinstance(shell.get("assetInformation"), dict) else None,
        },
    )


def _normalize_submodel(submodel: Dict[str, Any]) -> BasyxSubmodelSummary:
    elements = submodel.get("submodelElements", [])
    if not isinstance(elements, list):
        elements = []

    element_summaries: List[Dict[str, Any]] = []
    for element in elements[:10]:
        if isinstance(element, dict):
            element_summaries.append(
                {
                    "idShort": element.get("idShort"),
                    "modelType": element.get("modelType"),
                    "value": element.get("value"),
                }
            )

    return BasyxSubmodelSummary(
        id=str(submodel.get("id") or ""),
        idShort=submodel.get("idShort"),
        kind=submodel.get("kind"),
        description=_pick_description(submodel.get("description")),
        semanticIds=_extract_semantic_values(submodel.get("semanticId")),
        elementCount=len(elements),
        elementIdShorts=[
            str(element.get("idShort"))
            for element in elements
            if isinstance(element, dict) and element.get("idShort")
        ],
        elementSummaries=element_summaries,
    )


def _basyx_config() -> Tuple[str, str, float]:
    base_url = (os.getenv("BASYX_BASE_URL") or "https://basyx.tiemac.com").strip().rstrip("/")
    api_token = (os.getenv("BASYX_API_TOKEN") or "").strip()
    timeout = float((os.getenv("BASYX_TIMEOUT") or "20").strip())
    return base_url, api_token, timeout


def _get_json(path: str) -> Any:
    base_url, api_token, timeout = _basyx_config()
    _emit_basyx_debug(
        "BaSyx env presence: "
        f"BASYX_BASE_URL={'present' if bool(base_url) else 'missing'} "
        f"BASYX_API_TOKEN={'present' if bool(api_token) else 'missing'}"
    )

    url = f"{base_url}{path}"
    _emit_basyx_debug(f"BaSyx upstream URL: {url}")

    headers = {"accept": "application/json"}
    if api_token:
        headers["Authorization"] = f"Bearer {api_token}"

    req = Request(url=url, headers=headers, method="GET")

    try:
        with urlopen(req, timeout=timeout) as resp:
            status_code = getattr(resp, "status", None) or resp.getcode()
            _emit_basyx_debug(f"BaSyx upstream status: {status_code}")
            payload = json.loads(resp.read().decode("utf-8"))
    except HTTPError as exc:
        raise RuntimeError(f"BaSyx HTTP error: {exc.code} {exc}") from exc
    except URLError as exc:
        raise RuntimeError(f"BaSyx transport error: {exc}") from exc
    except TimeoutError as exc:
        raise RuntimeError(f"BaSyx timeout: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"BaSyx JSON parse error: {exc}") from exc

    top_type = type(payload).__name__
    top_keys = list(payload.keys()) if isinstance(payload, dict) else []
    _emit_basyx_debug(f"BaSyx parse success: top_level_type={top_type} keys={top_keys}")
    return payload


def _extract_items(payload: Any) -> List[Dict[str, Any]]:
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]

    if isinstance(payload, dict):
        for key in ("result", "items", "data", "list"):
            value = payload.get(key)
            if isinstance(value, list):
                return [item for item in value if isinstance(item, dict)]

    return []


def _live_shells() -> List[BasyxShellSummary]:
    payload = _get_json("/shells")
    shells_raw = _extract_items(payload)
    shells = [_normalize_shell(shell) for shell in shells_raw if isinstance(shell, dict)]
    _emit_basyx_debug(f"BaSyx shells normalized count={len(shells)}")
    return shells


def _live_submodels() -> List[BasyxSubmodelSummary]:
    payload = _get_json("/submodels")
    submodels_raw = _extract_items(payload)
    submodels = [_normalize_submodel(item) for item in submodels_raw if isinstance(item, dict)]
    _emit_basyx_debug(f"BaSyx submodels normalized count={len(submodels)}")
    return submodels


def _live_submodel_by_id(submodel_id: str) -> BasyxSubmodelSummary:
    payload = _get_json(f"/submodels/{quote(submodel_id, safe='')}")
    if isinstance(payload, dict) and any(k in payload for k in ("result", "data", "items")):
        items = _extract_items(payload)
        if items:
            return _normalize_submodel(items[0])
    if isinstance(payload, dict):
        return _normalize_submodel(payload)
    raise RuntimeError("Unexpected submodel response shape")


def _fallback_shells_response() -> BasyxShellsResponse:
    return BasyxShellsResponse(items=_FALLBACK_SHELLS, count=len(_FALLBACK_SHELLS), source="fallback")


def _fallback_zones_response() -> BasyxZonesResponse:
    zones: List[BasyxZoneSummary] = []
    for shell in _FALLBACK_SHELLS:
        submodels = [_FALLBACK_SUBMODEL_MAP[sid] for sid in shell.submodelIds if sid in _FALLBACK_SUBMODEL_MAP]
        zones.append(
            BasyxZoneSummary(
                zoneId=shell.id,
                zoneName=shell.displayName or shell.idShort or shell.id,
                idShort=shell.idShort,
                assetKind=shell.assetKind,
                globalAssetId=shell.globalAssetId,
                submodelCount=shell.submodelCount,
                submodels=submodels,
            )
        )
    return BasyxZonesResponse(items=zones, count=len(zones), source="fallback")


def get_basyx_shells() -> BasyxShellsResponse:
    try:
        shells = _live_shells()
        if not shells:
            _emit_basyx_debug("BaSyx fallback triggered: live /shells returned empty")
            return _fallback_shells_response()
        return BasyxShellsResponse(items=shells, count=len(shells), source="live")
    except Exception as exc:
        _emit_basyx_debug(f"BaSyx fallback triggered for /shells: {exc}")
        return _fallback_shells_response()


def get_basyx_zones() -> BasyxZonesResponse:
    try:
        shells = _live_shells()
        submodel_map = {item.id: item for item in _live_submodels()}
        zones: List[BasyxZoneSummary] = []

        for shell in shells:
            linked_submodels: List[BasyxSubmodelSummary] = []
            for submodel_id in shell.submodelIds:
                linked_submodels.append(
                    submodel_map.get(
                        submodel_id,
                        BasyxSubmodelSummary(
                            id=submodel_id,
                            idShort=None,
                            kind=None,
                            description=None,
                            semanticIds=[],
                            elementCount=0,
                            elementIdShorts=[],
                            elementSummaries=[],
                        ),
                    )
                )

            zones.append(
                BasyxZoneSummary(
                    zoneId=shell.id,
                    zoneName=shell.displayName or shell.idShort or shell.id,
                    idShort=shell.idShort,
                    assetKind=shell.assetKind,
                    globalAssetId=shell.globalAssetId,
                    submodelCount=shell.submodelCount,
                    submodels=linked_submodels,
                )
            )

        if not zones:
            _emit_basyx_debug("BaSyx fallback triggered: live /zones computed zero items")
            return _fallback_zones_response()

        return BasyxZonesResponse(items=zones, count=len(zones), source="live")
    except Exception as exc:
        _emit_basyx_debug(f"BaSyx fallback triggered for /zones: {exc}")
        return _fallback_zones_response()


def get_basyx_zone_detail(zone_id: str) -> Optional[BasyxZoneDetailResponse]:
    zones = get_basyx_zones()
    for zone in zones.items:
        if zone.zoneId == zone_id:
            shell = next((item for item in get_basyx_shells().items if item.id == zone_id), None)
            if shell is None:
                shell = BasyxShellSummary(
                    id=zone.zoneId,
                    idShort=zone.idShort,
                    displayName=zone.zoneName,
                    assetKind=zone.assetKind,
                    globalAssetId=zone.globalAssetId,
                    submodelIds=[submodel.id for submodel in zone.submodels],
                    submodelCount=zone.submodelCount,
                    assetRef={
                        "assetId": zone.zoneId,
                        "assetName": zone.zoneName,
                        "assetType": zone.assetKind,
                    },
                )

            return BasyxZoneDetailResponse(
                zoneId=zone.zoneId,
                zoneName=zone.zoneName,
                shell=shell,
                submodels=zone.submodels,
                submodelCount=zone.submodelCount,
                source=zones.source,
            )
    return None


def get_basyx_submodel_detail(submodel_id: str) -> Optional[BasyxSubmodelDetailResponse]:
    try:
        item = _live_submodel_by_id(submodel_id)
        return BasyxSubmodelDetailResponse(item=item, source="live")
    except Exception as exc:
        _emit_basyx_debug(f"BaSyx submodel live lookup failed for {submodel_id}: {exc}")

    try:
        for item in _live_submodels():
            if item.id == submodel_id:
                return BasyxSubmodelDetailResponse(item=item, source="live")
    except Exception as exc:
        _emit_basyx_debug(f"BaSyx submodel list fallback lookup failed for {submodel_id}: {exc}")

        fallback_item = _FALLBACK_SUBMODEL_MAP.get(submodel_id)
        if fallback_item is None:
            return None
        return BasyxSubmodelDetailResponse(item=fallback_item, source="fallback")

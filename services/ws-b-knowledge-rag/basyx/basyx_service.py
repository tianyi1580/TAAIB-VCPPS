import requests
from urllib.parse import quote

import os

# BASE_URL = "https://basyx.tiemac.com"
# DEFAULT_TIMEOUT = 20

BASE_URL = os.getenv("BASYX_BASE_URL", "https://basyx.tiemac.com")
DEFAULT_TIMEOUT = int(os.getenv("BASYX_TIMEOUT", "20"))
BASYX_API_TOKEN = os.getenv("BASYX_API_TOKEN", "")

def _build_headers() -> dict:
    headers = {
        "accept": "application/json"
    }

    if BASYX_API_TOKEN:
        headers["Authorization"] = "Bearer " + BASYX_API_TOKEN

    return headers

def _get_json(path: str, params: dict | None = None) -> dict:
    url = BASE_URL + path

    response = requests.get(
        url,
        params = params,
        headers = _build_headers(), 
        # headers = {
            # "accept": "application/json"
        # },
        timeout = DEFAULT_TIMEOUT
    )

    response.raise_for_status()
    return response.json()


def _pick_display_name(display_name_list):
    if not isinstance(display_name_list, list):
        return None

    for item in display_name_list:
        if isinstance(item, dict) and item.get("language") == "en":
            return item.get("text")

    if len(display_name_list) > 0 and isinstance(display_name_list[0], dict):
        return display_name_list[0].get("text")

    return None


def _pick_description(description_list):
    if not isinstance(description_list, list):
        return None

    for item in description_list:
        if isinstance(item, dict) and item.get("language") == "en":
            return item.get("text")

    if len(description_list) > 0 and isinstance(description_list[0], dict):
        return description_list[0].get("text")

    return None


def _extract_submodel_ids(submodel_refs):
    submodel_ids = []

    if not isinstance(submodel_refs, list):
        return submodel_ids

    for submodel_ref in submodel_refs:
        keys = submodel_ref.get("keys", [])

        for key in keys:
            if key.get("type") == "Submodel":
                value = key.get("value")
                if value:
                    submodel_ids.append(value)

    return submodel_ids


def normalize_shell(shell: dict) -> dict:
    submodel_ids = _extract_submodel_ids(shell.get("submodels", []))

    return {
        "id": shell.get("id"),
        "idShort": shell.get("idShort"),
        "displayName": _pick_display_name(shell.get("displayName")),
        "assetKind": shell.get("assetInformation", {}).get("assetKind"),
        "globalAssetId": shell.get("assetInformation", {}).get("globalAssetId"),
        "submodelIds": submodel_ids,
        "submodelCount": len(submodel_ids),
        "assetRef": {
            "assetId": shell.get("id"),
            "assetName": _pick_display_name(shell.get("displayName")) or shell.get("idShort") or shell.get("id"),
            "assetType": shell.get("assetInformation", {}).get("assetKind")
        }
    }


def _extract_semantic_values(semantic_id):
    values = []

    if not isinstance(semantic_id, dict):
        return values

    keys = semantic_id.get("keys", [])

    for key in keys:
        value = key.get("value")
        if value:
            values.append(value)

    return values


def get_submodel_local_by_id(submodel_id: str) -> dict | None:
    submodels = get_submodels()

    for submodel in submodels:
        if submodel.get("id") == submodel_id:
            return submodel

    return None


def normalize_submodel(submodel: dict) -> dict:
    elements = submodel.get("submodelElements", [])
    element_summaries = []

    for element in elements[:10]:
        if isinstance(element, dict):
            element_summaries.append(
                {
                    "idShort": element.get("idShort"),
                    "modelType": element.get("modelType"),
                    "value": element.get("value")
                }
            )

    return {
        "id": submodel.get("id"),
        "idShort": submodel.get("idShort"),
        "kind": submodel.get("kind"),
        "description": _pick_description(submodel.get("description")),
        "semanticIds": _extract_semantic_values(submodel.get("semanticId")),
        "elementCount": len(elements),
        "elementIdShorts": [
            element.get("idShort")
            for element in elements
            if isinstance(element, dict) and element.get("idShort")
        ],
        "elementSummaries": element_summaries
    }


def get_shells_raw() -> dict:
    return _get_json("/shells")


def get_submodels_raw() -> dict:
    return _get_json("/submodels")


def get_shells() -> list[dict]:
    payload = get_shells_raw()
    shell_list = payload.get("result", [])
    return [normalize_shell(shell) for shell in shell_list]


def get_submodels() -> list[dict]:
    payload = get_submodels_raw()
    submodel_list = payload.get("result", [])
    return [normalize_submodel(submodel) for submodel in submodel_list]


def get_shell_map_by_id() -> dict:
    shells = get_shells()
    shell_map = {}

    for shell in shells:
        shell_id = shell.get("id")
        if shell_id:
            shell_map[shell_id] = shell

    return shell_map


def get_submodel_map_by_id() -> dict:
    submodels = get_submodels()
    submodel_map = {}

    for submodel in submodels:
        submodel_id = submodel.get("id")
        if submodel_id:
            submodel_map[submodel_id] = submodel

    return submodel_map


def get_zone_view() -> list[dict]:
    shells = get_shells()
    submodel_map = get_submodel_map_by_id()

    zones = []

    for shell in shells:
        submodels = []

        for submodel_id in shell.get("submodelIds", []):
            submodels.append(
                submodel_map.get(
                    submodel_id,
                    {
                        "id": submodel_id,
                        "idShort": None,
                        "kind": None,
                        "description": None,
                        "elementCount": 0,
                        "elementIdShorts": []
                    }
                )
            )

        zones.append(
            {
                "zoneId": shell.get("id"),
                "zoneName": shell.get("displayName") or shell.get("idShort") or shell.get("id"),
                "idShort": shell.get("idShort"),
                "assetKind": shell.get("assetKind"),
                "globalAssetId": shell.get("globalAssetId"),
                "submodelCount": shell.get("submodelCount"),
                "submodels": submodels
            }
        )

    return zones


def get_submodel_by_id_raw(submodel_id: str) -> dict:
    encoded_id = quote(submodel_id, safe = "")
    return _get_json("/submodels/" + encoded_id)


def get_submodel_by_id(submodel_id: str) -> dict:
    raw_submodel = get_submodel_by_id_raw(submodel_id)
    return normalize_submodel(raw_submodel)


def get_shell_by_id(shell_id: str) -> dict | None:
    shells = get_shells()

    for shell in shells:
        if shell.get("id") == shell_id:
            return shell

    return None


def get_zone_detail_by_id(zone_id: str) -> dict | None:
    shells = get_shells()
    submodel_map = get_submodel_map_by_id()

    matching_shell = None

    for shell in shells:
        if shell.get("id") == zone_id:
            matching_shell = shell
            break

    if matching_shell is None:
        return None

    linked_submodels = []

    for submodel_id in matching_shell.get("submodelIds", []):
        linked_submodels.append(
            submodel_map.get(
                submodel_id,
                {
                    "id": submodel_id,
                    "idShort": None,
                    "kind": None,
                    "description": None,
                    "elementCount": 0,
                    "elementIdShorts": []
                }
            )
        )

    return {
        "zoneId": matching_shell.get("id"),
        "zoneName": matching_shell.get("displayName") or matching_shell.get("idShort") or matching_shell.get("id"),
        "shell": matching_shell,
        "submodels": linked_submodels,
        "submodelCount": len(linked_submodels)
    }
    
def get_asset_summaries() -> list[dict]:
    shells = get_shells()

    assets = []

    for shell in shells:
        assets.append(
            {
                "assetId": shell.get("id"),
                "assetName": shell.get("displayName") or shell.get("idShort") or shell.get("id"),
                "assetType": shell.get("assetKind"),
                "idShort": shell.get("idShort"),
                "submodelCount": shell.get("submodelCount"),
                "submodelIds": shell.get("submodelIds", [])
            }
        )

    return assets


def get_asset_detail(asset_id: str) -> dict | None:
    zone_detail = get_zone_detail_by_id(asset_id)

    if zone_detail is None:
        return None

    shell = zone_detail.get("shell", {})
    submodels = zone_detail.get("submodels", [])

    return {
        "assetId": shell.get("id"),
        "assetName": shell.get("displayName") or shell.get("idShort") or shell.get("id"),
        "assetType": shell.get("assetKind"),
        "idShort": shell.get("idShort"),
        "globalAssetId": shell.get("globalAssetId"),
        "submodelCount": len(submodels),
        "submodels": submodels
    }


def get_plant_hierarchy() -> dict:
    assets = get_asset_summaries()

    return {
        "nodeType": "PlantHierarchy",
        "assetCount": len(assets),
        "assets": assets
    }
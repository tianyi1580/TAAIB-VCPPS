"""Write a Tenant Admin's AI approval of a vCPPS document back to the platform.

Internal route for the Workbench (ws-b). ws-a resolves the session itself from the forwarded
identity headers, so the acting user, the tenant and the Admin role never come from the
request body. The platform keeps the approval record; Intelligence only mirrors it.
"""
from __future__ import annotations

import json
import re
from typing import Any, Callable, Mapping
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from fastapi import HTTPException

from .session_proxy import _session_api_base_url, _session_api_key
from .workbench_run_access import resolve_session

# Register kind → vcpps-api document route.
ROUTES = {"machinery": "machinery", "maintenance": "maintenance", "process_area": "process-area", "bom": "bom"}
_ID_SHORT = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,99}$")
_SKU = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$")
APPROVAL_FIELDS = ("approvedForAi", "approverRole", "approverUserId", "approverName", "approvedAt")


def _error(status: int, code: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code})


def _post_json(url: str, body: dict[str, Any], headers: dict[str, str]) -> tuple[int, Any]:
    request = Request(url, data=json.dumps(body).encode(), method="POST",
                      headers={**headers, "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urlopen(request, timeout=8.0) as response:
            return response.status, json.loads(response.read(64 * 1024).decode("utf-8"))
    except HTTPError as exc:
        return exc.code, None
    except (URLError, OSError, ValueError):
        return 0, None


def validate_request(body: Any) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise _error(400, "INVALID_REQUEST")
    vcpps, kind, id_short = body.get("vcppsId"), body.get("submodelKind"), body.get("idShort")
    sku, approved = body.get("skuId"), body.get("approvedForAi")
    if (not isinstance(vcpps, str) or not vcpps.strip() or len(vcpps) > 200 or kind not in ROUTES
            or not isinstance(id_short, str) or not _ID_SHORT.match(id_short) or id_short.endswith("_Meta")
            or type(approved) is not bool):
        raise _error(400, "INVALID_REQUEST")
    if kind == "bom":
        if not isinstance(sku, str) or not _SKU.match(sku):
            raise _error(400, "INVALID_REQUEST")
    elif sku not in (None, ""):
        raise _error(400, "INVALID_REQUEST")
    return {"vcpps": vcpps.strip(), "kind": kind, "id_short": id_short, "sku": sku or None, "approved": approved}


def write_approval(
    session_builder: Callable[..., dict[str, Any]],
    listing_builder: Callable[[str], Any],
    headers: Mapping[str, str],
    body: Any,
    post: Callable[[str, dict[str, Any], dict[str, str]], tuple[int, Any]] = _post_json,
) -> dict[str, Any]:
    request = validate_request(body)
    tenant, _user, session = resolve_session(session_builder, headers)
    platform_user = session.get("platformUserId")
    # The role is trusted only from the platform's subscription-tenant answer.
    if (session.get("tenantSource") != "vcpps_api_subscription_tenant" or session.get("role") != "Admin"
            or not isinstance(platform_user, str) or not platform_user.strip()):
        raise _error(403, "APPROVAL_FORBIDDEN")
    listing = listing_builder(tenant)
    listing = listing.model_dump() if hasattr(listing, "model_dump") else listing
    if not isinstance(listing, dict) or listing.get("source") != "live" or not isinstance(listing.get("items"), list):
        raise _error(503, "APPROVAL_UNAVAILABLE")
    if not any(isinstance(row, dict) and row.get("id") == request["vcpps"] and row.get("tenant_id") == tenant
               for row in listing["items"]):
        raise _error(403, "CONTEXT_UNAUTHORIZED")
    key = _session_api_key()
    if not key:
        raise _error(503, "APPROVAL_UNAVAILABLE")
    url = (f"{_session_api_base_url()}/vcpps/{quote(request['vcpps'], safe='')}/documents/"
           f"{ROUTES[request['kind']]}/{quote(request['id_short'], safe='')}/ai-approval")
    if request["sku"]:
        url += "?" + urlencode({"skuId": request["sku"]})
    status, data = post(url, {"approvedForAi": request["approved"], "userId": platform_user.strip()},
                        {"X-API-Key": key})
    if status == 403:
        raise _error(403, "APPROVAL_FORBIDDEN")
    if status == 404:
        raise _error(404, "DOCUMENT_NOT_FOUND")
    if status != 200 or not isinstance(data, dict) or data.get("approvedForAi") is not request["approved"]:
        raise _error(502, "APPROVAL_NOT_RECORDED")
    result = {field: data.get(field) if field == "approvedForAi" else
              (data.get(field) if isinstance(data.get(field), str) else "") for field in APPROVAL_FIELDS}
    if request["approved"] and (result["approverRole"] != "Admin" or not result["approverUserId"]):
        raise _error(502, "APPROVAL_NOT_RECORDED")
    return result

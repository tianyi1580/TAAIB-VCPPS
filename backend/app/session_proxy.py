import base64
import json
import os
from typing import Any, Optional
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from fastapi import HTTPException

# Same allow-list and env var as the dashboard (jwtVerifyService.assertAuthorizedParty).
# Tokens from other TAAIBRealm clients (e.g. the *-dev test bed clients) are refused.
_DEFAULT_ALLOWED_AZP = "taaib-vcpps-public,taaib-vcpps"


def _allowed_azp() -> list[str]:
    raw = os.getenv("KEYCLOAK_ALLOWED_AZP") or _DEFAULT_ALLOWED_AZP
    return [s.strip() for s in raw.split(",") if s.strip()]


def _is_allowed_client(payload: dict[str, Any]) -> bool:
    azp = payload.get("azp") or payload.get("client_id")
    if not azp:
        return True
    allowed = _allowed_azp()
    return not allowed or str(azp) in allowed


def _first_nonempty(*values: Optional[str]) -> Optional[str]:
    for value in values:
        if value is not None and str(value).strip():
            return str(value).strip()
    return None


def _decode_jwt_payload(token: str) -> Optional[dict[str, Any]]:
    try:
        parts = token.split(".")
        if len(parts) < 2:
            return None
        payload_part = parts[1]
        payload_part = payload_part.replace("-", "+").replace("_", "/")
        payload_part = payload_part + "=" * ((4 - len(payload_part) % 4) % 4)
        decoded = base64.b64decode(payload_part).decode("utf-8")
        parsed = json.loads(decoded)
        if isinstance(parsed, dict):
            return parsed
        return None
    except Exception:
        return None


def _session_api_base_url() -> str:
    base_url = (
        os.getenv("VCPPS_API_URL")
        or os.getenv("TIEMAC_API_BASE_URL")
        or "https://api.tiemac.com/"
    )
    return str(base_url).rstrip("/")


def _session_api_key() -> str:
    return str(
        os.getenv("API_KEY")
        or os.getenv("TIEMAC_API_KEY")
        or ""
    ).strip()


def build_session_payload(
    *,
    authorization: Optional[str],
    x_forwarded_user: Optional[str],
    x_forwarded_email: Optional[str],
    x_forwarded_preferred_username: Optional[str],
    x_taaib_tenant_id: Optional[str],
    x_taaib_user_id: Optional[str],
) -> dict[str, Any]:
    auth = authorization or ""
    token = auth[7:] if auth.startswith("Bearer ") else ""
    payload = _decode_jwt_payload(token) if token else None
    if payload and not _is_allowed_client(payload):
        raise HTTPException(status_code=403, detail="Token client not allowed")

    user_id = _first_nonempty(
        payload.get("sub") if payload else None,
        x_forwarded_user,
        x_taaib_user_id,
    )
    email = _first_nonempty(
        payload.get("email") if payload else None,
        x_forwarded_email,
    )
    username = _first_nonempty(
        payload.get("preferred_username") if payload else None,
        payload.get("username") if payload else None,
        x_forwarded_preferred_username,
        x_forwarded_user,
        x_taaib_user_id,
    )

    tenant_id = None
    tenant_name = None
    company_id = None
    company_name = None
    user_name = None
    user_username = None
    logo = None
    logo_content_type = None
    tenant_source = "none"
    platform_user_id = None
    platform_role = None

    api_key = _session_api_key()
    api_base_url = _session_api_base_url()

    if api_key and (user_id or email or username):
        try:
            query = {}
            if user_id:
                query["userId"] = user_id
            if email:
                query["email"] = email
            if username:
                query["userUsername"] = username

            request = Request(
                api_base_url + "/user-context?" + urlencode(query),
                headers={"X-API-Key": api_key},
                method="GET",
            )

            with urlopen(request, timeout=4.0) as response:
                body = response.read().decode("utf-8")
                data = json.loads(body)

            if isinstance(data, dict):
                if data.get("user_name"):
                    user_name = str(data["user_name"])
                if data.get("user_username"):
                    user_username = str(data["user_username"])
                if data.get("company_id"):
                    company_id = str(data["company_id"])
                    if data.get("company_name"):
                        company_name = str(data["company_name"])
                # Prefer SubscriptionTenant._id for Intelligence/Timescale tenancy.
                if data.get("subscription_tenant_id"):
                    tenant_id = str(data["subscription_tenant_id"])
                    tenant_name = (
                        str(data["subscription_tenant_name"])
                        if data.get("subscription_tenant_name")
                        else (company_name or tenant_name)
                    )
                    tenant_source = "vcpps_api_subscription_tenant"
                elif company_id:
                    tenant_id = company_id
                    tenant_name = company_name
                    tenant_source = "vcpps_api_company"
                if data.get("user_id"):
                    platform_user_id = str(data["user_id"])
                # Only the platform's own answer can make a user a Tenant Admin.
                if data.get("role") == "Admin":
                    platform_role = "Admin"
                if data.get("logo"):
                    logo = str(data["logo"])
                if data.get("logo_content_type"):
                    logo_content_type = str(data["logo_content_type"])
        except HTTPError:
            tenant_source = "vcpps_api_not_found"
        except URLError:
            tenant_source = "vcpps_api_error"
        except Exception:
            tenant_source = "vcpps_api_error"

    if not tenant_id:
        tenant_id = _first_nonempty(
            payload.get("tenantId") if payload else None,
            payload.get("tenant_id") if payload else None,
            payload.get("companyID") if payload else None,
            payload.get("company_id") if payload else None,
            x_taaib_tenant_id,
        )
        if tenant_id:
            if payload and _first_nonempty(
                payload.get("tenantId"),
                payload.get("tenant_id"),
                payload.get("companyID"),
                payload.get("company_id"),
            ):
                tenant_source = "token_claim"
            elif x_taaib_tenant_id:
                tenant_source = "trusted_header"

    if not company_id:
        company_id = _first_nonempty(
            payload.get("companyID") if payload else None,
            payload.get("company_id") if payload else None,
        )

    if not user_username and username:
        user_username = username

    if not user_name and user_username:
        user_name = user_username

    logo_data_url = None
    if logo and logo_content_type:
        logo_data_url = "data:" + logo_content_type + ";base64," + logo

    return {
        "authenticated": bool(user_id or email or username),
        "userId": user_id,
        "userName": user_name,
        "userUsername": user_username,
        "tenantId": tenant_id,
        "tenantName": tenant_name,
        "companyId": company_id,
        "companyName": company_name,
        "tenantSource": tenant_source,
        # Set only when vcpps-api resolved the subscription tenant; never from a token or header.
        "role": platform_role if tenant_source == "vcpps_api_subscription_tenant" else None,
        "platformUserId": platform_user_id if tenant_source == "vcpps_api_subscription_tenant" else None,
        "email": email,
        "logo": logo,
        "logoContentType": logo_content_type,
        "logoDataUrl": logo_data_url,
        "claimsAvailable": bool(payload),
    }
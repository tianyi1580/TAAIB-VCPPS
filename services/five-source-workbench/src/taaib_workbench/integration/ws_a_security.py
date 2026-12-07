"""Host identity and tenant/vCPPS access, without a second identity store.

These bindings require ws-a to be reachable only through the trusted service
network. Forwarded identity headers must be set by the authenticated ingress.
"""
from __future__ import annotations

import math
import os
from dataclasses import replace
from typing import Any
from urllib.parse import urlsplit

import httpx
from pydantic import ConfigDict, Field, PrivateAttr

from taaib_workbench.domain.models import ActorContext, ContextSpine
from taaib_workbench.services.container import WorkbenchServices


class HostAccessError(Exception):
    """Safe, structured failure that the API can return without upstream details."""

    def __init__(self, status_code: int, code: str):
        super().__init__(code)
        self.status_code = status_code
        self.code = code


class SessionActor(ActorContext):
    """Tenant is server-resolved and excluded from actor/audit serialization."""

    model_config = ConfigDict(frozen=True)
    tenant_id: str = Field(min_length=1, exclude=True)
    # Request lifetime only. Never part of model_dump, schema, repr or audit data.
    _identity_headers: dict[str, str] = PrivateAttr(default_factory=dict)


def _identifier(value: Any) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    return value.strip()


class WsASecurity:
    """Implements both IdentityPort and ContextAuthorizerPort.

    No cache: membership and session are checked again on each request, including
    replay. The optional client is caller-owned and supports isolated HTTP tests.
    """

    IDENTITY_HEADERS = frozenset({
        "authorization", "x-forwarded-email", "x-forwarded-preferred-username",
    })
    TENANT_SOURCES = frozenset({
        "vcpps_api_subscription_tenant", "vcpps_api_company", "token_claim",
    })

    def __init__(
        self, base_url: str | None = None, *,
        timeout_seconds: float | None = None, client: httpx.AsyncClient | None = None,
    ):
        if base_url is None:
            base_url = os.getenv("WS_A_BASE_URL", "http://ws-a:8000")
        if timeout_seconds is None:
            timeout_seconds = float(os.getenv("WS_A_AUTH_TIMEOUT_SECONDS", "5"))
        parsed = urlsplit(base_url)
        if (parsed.scheme not in {"http", "https"} or not parsed.hostname
                or parsed.username or parsed.password or parsed.query or parsed.fragment):
            raise ValueError("WS_A_BASE_URL must be an HTTP(S) service URL without credentials")
        if not math.isfinite(timeout_seconds) or timeout_seconds <= 0:
            raise ValueError("WS_A_AUTH_TIMEOUT_SECONDS must be positive and finite")
        self.base_url = base_url.rstrip("/")
        self.timeout_seconds = timeout_seconds
        self.client = client

    async def _get(self, path: str, **kwargs: Any) -> dict[str, Any]:
        try:
            if self.client is None:
                async with httpx.AsyncClient(follow_redirects=False, trust_env=False) as client:
                    response = await client.get(
                        self.base_url + path, timeout=self.timeout_seconds, **kwargs,
                    )
            else:
                response = await self.client.get(
                    self.base_url + path, timeout=self.timeout_seconds,
                    follow_redirects=False, **kwargs,
                )
            if response.status_code in {401, 403}:
                code = "IDENTITY_UNAUTHORIZED" if path == "/api/session" else "CONTEXT_UNAUTHORIZED"
                raise HostAccessError(response.status_code, code)
            if response.status_code != 200:
                raise HostAccessError(503, "CONTEXT_CHECK_UNAVAILABLE")
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError("Invalid host response")
            return data
        except (httpx.HTTPError, ValueError) as exc:
            raise HostAccessError(503, "CONTEXT_CHECK_UNAVAILABLE") from exc

    async def actor_from_headers(self, headers: dict[str, str]) -> ActorContext:
        forwarded = {
            key.lower(): value for key, value in headers.items()
            if key.lower() in self.IDENTITY_HEADERS and value.strip()
        }
        if not forwarded:
            raise HostAccessError(401, "IDENTITY_UNAUTHORIZED")
        session = await self._get("/api/session", headers=forwarded)
        if session.get("authenticated") is not True:
            raise HostAccessError(401, "IDENTITY_UNAUTHORIZED")
        tenant = _identifier(session.get("tenantId")) or _identifier(session.get("companyId"))
        user = (_identifier(session.get("userId"))
                or _identifier(session.get("userUsername")) or _identifier(session.get("email")))
        if session.get("tenantSource") not in self.TENANT_SOURCES or not tenant or not user:
            raise HostAccessError(403, "CONTEXT_UNAUTHORIZED")
        actor = SessionActor(
            user_id=user, display_name=_identifier(session.get("userName")),
            tenant_id=tenant, roles=[],
        )
        actor._identity_headers.update(forwarded)
        return actor

    async def telemetry_evidence(self, actor: ActorContext, context: ContextSpine) -> dict[str, Any]:
        """Read-semantic POST with original ingress identity, never planner headers."""
        if not isinstance(actor, SessionActor) or not actor._identity_headers:
            raise HostAccessError(401, "IDENTITY_UNAUTHORIZED")
        await self.assert_context_access(actor, context, "telemetry.read")
        kwargs = dict(
            headers=actor._identity_headers,
            json={"context": context.model_dump(mode="json", exclude_none=True)},
            timeout=15.0, follow_redirects=False,
        )
        try:
            if self.client is None:
                async with httpx.AsyncClient(trust_env=False) as client:
                    response = await client.post(self.base_url + "/api/telemetry-evidence", **kwargs)
            else:
                response = await self.client.post(self.base_url + "/api/telemetry-evidence", **kwargs)
            if response.status_code != 200:
                raise HostAccessError(response.status_code, f"TELEMETRY_HTTP_{response.status_code}")
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError("Invalid telemetry response")
            return data
        except (httpx.HTTPError, ValueError) as exc:
            raise HostAccessError(503, "TELEMETRY_READ_UNAVAILABLE") from exc

    async def assert_context_access(
        self, actor: ActorContext, context: ContextSpine, operation: str,
    ) -> None:
        if (not isinstance(actor, SessionActor) or not actor.user_id
                or context.tenant_id != actor.tenant_id or not context.vcpps_id.strip()):
            raise HostAccessError(403, "CONTEXT_UNAUTHORIZED")
        # ws-a in gateway mode reads the tenant only from this header; the value is the
        # tenant ws-a itself resolved from the session above, never one from the browser.
        listing = await self._get(
            "/api/vcpps-list", params={"tenantId": actor.tenant_id},
            headers={"X-TAAIB-Tenant-ID": actor.tenant_id},
        )
        items = listing.get("items")
        if listing.get("source") != "live" or not isinstance(items, list):
            raise HostAccessError(503, "CONTEXT_CHECK_UNAVAILABLE")
        # Validate the whole list, not just an early matching entry. An unknown
        # response shape cannot serve as an authorization decision.
        if any(not isinstance(item, dict) or not _identifier(item.get("id"))
               or not _identifier(item.get("tenant_id")) for item in items):
            raise HostAccessError(503, "CONTEXT_CHECK_UNAVAILABLE")
        if not any(item["id"] == context.vcpps_id and item["tenant_id"] == actor.tenant_id
                   for item in items):
            raise HostAccessError(403, "CONTEXT_UNAUTHORIZED")


def bind_ws_a_security(
    services: WorkbenchServices, *, client: httpx.AsyncClient | None = None,
) -> WsASecurity:
    """Host security composition hook; never mounts a router or changes legacy APIs.

    The host bindings always require both checks, even when permissive Seed
    development defaults or environment flags would otherwise disable them.
    """
    binding = WsASecurity(
        os.getenv("WS_A_BASE_URL", "http://ws-a:8000"),
        timeout_seconds=float(os.getenv("WS_A_AUTH_TIMEOUT_SECONDS", "5")), client=client,
    )
    services.settings = replace(
        services.settings, require_host_identity=True, require_context_authorizer=True,
    )
    services.identity = binding
    services.context_authorizer = binding
    return binding

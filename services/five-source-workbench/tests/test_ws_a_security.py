from __future__ import annotations

from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from fastapi import FastAPI

from taaib_workbench.core.settings import AppSettings
from taaib_workbench.domain.models import ActorContext, ContextSpine
from taaib_workbench.integration.mount import mount_workbench
from taaib_workbench.integration.ws_a_security import (
    HostAccessError, WsASecurity, bind_ws_a_security,
)
from taaib_workbench.services.factory import build_seed_services


# Synthetic contract fixtures: two tenants and three vCPPS, never client data.
ITEMS = [
    {"id": "line-01", "tenant_id": "tenant-a", "name": "Line 01", "status": "active"},
    {"id": "line-02", "tenant_id": "tenant-a", "name": "Line 02", "status": "active"},
    {"id": "line-03", "tenant_id": "tenant-b", "name": "Line 03", "status": "active"},
]


def session(tenant="tenant-a", **changes):
    return {
        "authenticated": True, "userId": "user-" + tenant,
        "tenantId": tenant, "companyId": "company-" + tenant,
        "tenantSource": "vcpps_api_subscription_tenant", **changes,
    }


@pytest.fixture
async def harness():
    calls = []
    state = {"session": session(), "listing": {"items": ITEMS[:2], "source": "live"}}

    def host(request):
        calls.append(request)
        key = "session" if request.url.path == "/api/session" else "listing"
        value = state[key]
        if isinstance(value, Exception):
            raise value
        if isinstance(value, httpx.Response):
            return value
        return httpx.Response(200, json=value)

    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as upstream:
        services = build_seed_services(AppSettings())
        bind_ws_a_security(services, client=upstream)
        # Any planning or health/source call on a denied request is a test failure.
        services.director = AsyncMock()
        app = FastAPI()
        mount_workbench(app, services, prefix="/rag/workbench")
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test",
            headers={"X-Forwarded-Email": "synthetic@example.invalid"},
        ) as api:
            yield api, services, state, calls


def query(tenant="tenant-a", line="line-01"):
    return {
        "question": "Find the startup manual",
        "context": {"tenant_id": tenant, "vcpps_id": line},
        "actor": {"user_id": "spoofed-admin", "roles": ["workbench-admin"], "tenant_id": tenant},
    }


@pytest.mark.parametrize("tenant,line", [
    ("tenant-a", "line-01"), ("tenant-a", "line-02"), ("tenant-b", "line-03"),
])
async def test_own_vcpps_allowed_and_actor_replaced(harness, tenant, line):
    api, services, state, calls = harness
    state["session"] = session(tenant)
    state["listing"]["items"] = [item for item in ITEMS if item["tenant_id"] == tenant]
    response = await api.get("/rag/workbench/sources/health", params={
        "tenant_id": tenant, "vcpps_id": line,
    })
    assert response.status_code == 200
    actor = await services.identity.actor_from_headers({"x-forwarded-email": "synthetic@example.invalid"})
    assert actor.user_id == "user-" + tenant
    assert actor.roles == []
    assert "tenant_id" not in actor.model_dump()
    assert dict(calls[1].url.params) == {"tenantId": tenant}
    assert calls[1].headers["X-TAAIB-Tenant-ID"] == tenant


@pytest.mark.parametrize("tenant,line", [
    ("tenant-b", "line-03"), ("tenant-a", "line-03"), ("tenant-a", "unknown"),
])
@pytest.mark.parametrize("route", ["query/plan", "query/execute", "sources/R/test"])
async def test_denied_context_touches_no_planner_or_source(harness, tenant, line, route):
    api, services, state, calls = harness
    services.health_service = Mock(side_effect=AssertionError("Authorization must precede source health"))
    services.invocation_manager = Mock(side_effect=AssertionError("Authorization must precede source calls"))
    # Deliberately return another tenant's entry as well: matching ID alone is insufficient.
    state["listing"]["items"] = ITEMS
    payload = query(tenant, line)
    response = await api.post("/rag/workbench/" + route, json=payload)
    assert response.status_code == 403
    detail = response.json()["detail"]
    assert detail["code"] == "CONTEXT_UNAUTHORIZED" and detail["state"] == "BLOCKED"
    assert detail["correlation_id"].startswith("corr-") and detail["message"]
    services.director.plan.assert_not_called()
    services.health_service.assert_not_called()
    services.invocation_manager.assert_not_called()
    assert len(calls) == (1 if tenant != "tenant-a" else 2)


@pytest.mark.parametrize("bad_listing", [
    {"source": "fallback", "items": ITEMS},
    {"items": ITEMS}, {"source": "live", "items": None},
    {"source": "live", "items": [ITEMS[0], {"id": "broken"}]},
    {"source": "live", "items": "not-a-list"},
    httpx.Response(500, text="sensitive upstream details"),
    httpx.Response(302, headers={"location": "https://untrusted.invalid"}),
    httpx.Response(200, text="not json"),
    httpx.ConnectError("sensitive connection failure"), httpx.ReadTimeout("timeout"),
])
async def test_membership_unavailable_fails_closed(harness, bad_listing):
    api, services, state, _ = harness
    state["listing"] = bad_listing
    response = await api.post("/rag/workbench/query/execute", json=query())
    assert response.status_code == 503
    detail = response.json()["detail"]
    assert detail["code"] == "CONTEXT_CHECK_UNAVAILABLE" and detail["state"] == "UNAVAILABLE"
    assert detail["correlation_id"].startswith("corr-") and detail["message"]
    services.director.plan.assert_not_called()
    assert "sensitive" not in response.text


@pytest.mark.parametrize("bad_session,status,code", [
    (session(authenticated=False), 401, "IDENTITY_UNAUTHORIZED"),
    (session(tenantSource="trusted_header"), 403, "CONTEXT_UNAUTHORIZED"),
    (session(tenantSource="none"), 403, "CONTEXT_UNAUTHORIZED"),
    (session(tenantId=None, companyId=None), 403, "CONTEXT_UNAUTHORIZED"),
    (session(userId=None), 403, "CONTEXT_UNAUTHORIZED"),
    (session(authenticated="true"), 401, "IDENTITY_UNAUTHORIZED"),
    (httpx.Response(401), 401, "IDENTITY_UNAUTHORIZED"),
    (httpx.ConnectError("ws-a down"), 503, "CONTEXT_CHECK_UNAVAILABLE"),
    (httpx.Response(200, json=[]), 503, "CONTEXT_CHECK_UNAVAILABLE"),
    (httpx.Response(200, text="broken json"), 503, "CONTEXT_CHECK_UNAVAILABLE"),
])
async def test_session_failures_stop_before_membership(harness, bad_session, status, code):
    api, services, state, calls = harness
    state["session"] = bad_session
    response = await api.post("/rag/workbench/query/plan", json=query())
    assert response.status_code == status
    assert response.json()["detail"]["code"] == code
    assert len(calls) == 1
    services.director.plan.assert_not_called()


async def test_header_allowlist_and_body_actor_override(harness):
    api, services, _, calls = harness
    from taaib_workbench.development.stubs import DevelopmentDirector
    services.director = DevelopmentDirector(services.registry)
    spy = AsyncMock(wraps=services.director.plan)
    services.director.plan = spy
    response = await api.post("/rag/workbench/query/plan", json=query(), headers={
        "Authorization": "Bearer synthetic-test-token",
        "X-Forwarded-Preferred-Username": "synthetic-user",
        "X-TAAIB-Tenant-ID": "tenant-b", "X-TAAIB-User-ID": "spoofed-admin",
        "X-Forwarded-User": "spoofed-admin", "Cookie": "untrusted=test",
    })
    assert response.status_code == 200
    actor = spy.call_args.args[0].actor
    assert actor.user_id == "user-tenant-a" and actor.roles == []
    host_headers = calls[0].headers
    assert host_headers["authorization"] == "Bearer synthetic-test-token"
    assert host_headers["x-forwarded-preferred-username"] == "synthetic-user"
    assert "x-taaib-tenant-id" not in host_headers
    assert "x-taaib-user-id" not in host_headers
    assert "x-forwarded-user" not in host_headers
    assert "cookie" not in host_headers
    assert "authorization" not in calls[1].headers
    assert "synthetic-test-token" not in response.text


async def test_browser_tenant_and_body_actor_cannot_create_identity(harness):
    api, _, _, calls = harness
    api.headers.pop("X-Forwarded-Email")
    response = await api.post("/rag/workbench/query/execute", json=query(), headers={
        "X-TAAIB-Tenant-ID": "tenant-a", "X-TAAIB-User-ID": "user-tenant-a",
    })
    assert response.status_code == 401
    assert calls == []


@pytest.mark.parametrize("tenant_source", ["vcpps_api_company", "token_claim"])
async def test_documented_session_sources_and_company_fallback(harness, tenant_source):
    api, _, state, _ = harness
    state["session"] = session(tenantId=None, companyId="tenant-a", tenantSource=tenant_source)
    response = await api.get("/rag/workbench/sources/health", params={
        "tenant_id": "tenant-a", "vcpps_id": "line-01",
    })
    assert response.status_code == 200


async def test_replay_checks_stored_context_and_rechecks_revoked_membership(harness):
    api, services, state, calls = harness
    from taaib_workbench.development.stubs import (
        DevelopmentAnswerComposer, DevelopmentBooster, DevelopmentBuckets,
        DevelopmentDirector, DevelopmentEnforcement,
    )
    services.director = DevelopmentDirector(services.registry)
    services.buckets = DevelopmentBuckets()
    services.booster = DevelopmentBooster()
    services.enforcement = DevelopmentEnforcement()
    services.answer_composer = DevelopmentAnswerComposer()
    result = await api.post("/rag/workbench/query/execute", json=query())
    assert result.status_code == 200
    url = "/rag/workbench/evidence/" + result.json()["correlation_id"]
    assert (await api.get(url)).status_code == 200
    state["session"] = session("tenant-b")
    denied = await api.get(url, params={"tenant_id": "tenant-b", "vcpps_id": "line-03"})
    assert denied.status_code == 403
    assert denied.json()["detail"]["code"] == "CONTEXT_UNAUTHORIZED"
    state["session"] = session()
    state["listing"]["items"] = []  # Permission revoked after the original answer.
    assert (await api.get(url)).status_code == 403


async def test_unresolved_scope_rejected_by_schema_before_any_host_call(harness):
    api, _, _, calls = harness
    payload = query()
    del payload["context"]["vcpps_id"]
    assert (await api.post("/rag/workbench/query/plan", json=payload)).status_code == 422
    assert calls == []


async def test_plain_actor_cannot_skip_identity_resolution():
    with pytest.raises(HostAccessError) as error:
        await WsASecurity().assert_context_access(
            ActorContext(user_id="spoofed"), ContextSpine(tenant_id="tenant-a", vcpps_id="line-01"),
            "query.execute",
        )
    assert error.value.code == "CONTEXT_UNAUTHORIZED"


def test_binding_enforces_required_flags_even_if_environment_disables_them(monkeypatch):
    monkeypatch.setenv("TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY", "false")
    monkeypatch.setenv("TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER", "false")
    services = build_seed_services()
    binding = bind_ws_a_security(services)
    assert services.identity is binding and services.context_authorizer is binding
    assert services.settings.require_host_identity and services.settings.require_context_authorizer


@pytest.mark.parametrize("url", ["file:///tmp/session", "https://user:password@ws-a", "http://ws-a?token=x"])
def test_bad_service_url_rejected(url):
    with pytest.raises(ValueError):
        WsASecurity(url)


@pytest.mark.parametrize("timeout", [0, -1, float("inf"), float("nan")])
def test_bad_timeout_rejected(timeout):
    with pytest.raises(ValueError):
        WsASecurity(timeout_seconds=timeout)


@pytest.mark.parametrize("selected", ITEMS, ids=lambda item: item["id"])
@pytest.mark.parametrize("caller_tenant", ["tenant-a", "tenant-b"])
async def test_full_two_tenant_three_vcpps_membership_matrix(harness, selected, caller_tenant):
    api, _, state, _ = harness
    state["session"] = session(caller_tenant)
    state["listing"]["items"] = [item for item in ITEMS if item["tenant_id"] == caller_tenant]
    response = await api.get("/rag/workbench/sources/health", params={
        "tenant_id": selected["tenant_id"], "vcpps_id": selected["id"],
    })
    assert response.status_code == (200 if selected["tenant_id"] == caller_tenant else 403)

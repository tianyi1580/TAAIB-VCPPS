"""Workbench write-back of a document's AI approval: identity, role and scope come from the session."""
import pytest
from fastapi import HTTPException

from app import document_approval
from app.document_approval import write_approval

HEADERS = {"Authorization": "Bearer session-token"}
VCPPS = "VCPPS-tenant-a-line-01"


def session(**changes):
    value = {"authenticated": True, "tenantId": "tenant-a", "userId": "kc-1",
             "tenantSource": "vcpps_api_subscription_tenant", "role": "Admin", "platformUserId": "user-1"}
    value.update(changes)
    return lambda **_: value


def listing(_tenant):
    return {"source": "live", "items": [{"id": VCPPS, "tenant_id": "tenant-a"}]}


def body(**changes):
    value = {"vcppsId": VCPPS, "submodelKind": "machinery", "idShort": "OperatingManual", "approvedForAi": True}
    value.update(changes)
    return value


class Platform:
    def __init__(self, status=200, data=None):
        self.status, self.data, self.calls = status, data, []

    def __call__(self, url, payload, headers):
        self.calls.append((url, payload, headers))
        if self.data is not None:
            return self.status, self.data
        approved = payload["approvedForAi"]
        return self.status, {"ok": True, "approvedForAi": approved, "approverRole": "Admin" if approved else "",
                             "approverUserId": payload["userId"] if approved else "",
                             "approverName": "Tenant Admin" if approved else "",
                             "approvedAt": "2026-11-23T10:00:00.000Z" if approved else ""}


@pytest.fixture(autouse=True)
def platform_key(monkeypatch):
    monkeypatch.setenv("API_KEY", "test-key")
    monkeypatch.setenv("VCPPS_API_URL", "https://platform.test")


def test_admin_approval_is_written_as_the_session_user():
    platform = Platform()
    result = write_approval(session(), listing, HEADERS, body(), post=platform)
    url, payload, headers = platform.calls[0]
    assert url == f"https://platform.test/vcpps/{VCPPS}/documents/machinery/OperatingManual/ai-approval"
    assert payload == {"approvedForAi": True, "userId": "user-1"}
    assert headers == {"X-API-Key": "test-key"}
    assert result["approvedForAi"] is True and result["approverUserId"] == "user-1"


def test_body_cannot_choose_the_acting_user_or_tenant():
    platform = Platform()
    write_approval(session(), listing, HEADERS, body(userId="someone-else", email="x@test", tenantId="tenant-b"),
                   post=platform)
    assert platform.calls[0][1]["userId"] == "user-1"


def test_withdrawal_and_bom_route():
    platform = Platform()
    result = write_approval(session(), listing, HEADERS,
                            body(submodelKind="bom", idShort="SourceFile", skuId="SKU1", approvedForAi=False),
                            post=platform)
    assert platform.calls[0][0].endswith("/documents/bom/SourceFile/ai-approval?skuId=SKU1")
    assert result == {"approvedForAi": False, "approverRole": "", "approverUserId": "", "approverName": "",
                      "approvedAt": ""}


def test_process_area_route_name():
    platform = Platform()
    write_approval(session(), listing, HEADERS, body(submodelKind="process_area"), post=platform)
    assert "/documents/process-area/OperatingManual/" in platform.calls[0][0]


@pytest.mark.parametrize("changes", [
    {"role": None}, {"role": "admin"}, {"platformUserId": None}, {"platformUserId": " "},
    {"tenantSource": "token_claim"}, {"tenantSource": "vcpps_api_company"},
])
def test_only_a_platform_resolved_admin_may_write(changes):
    platform = Platform()
    with pytest.raises(HTTPException) as caught:
        write_approval(session(**changes), listing, HEADERS, body(), post=platform)
    assert caught.value.status_code in {403}
    assert not platform.calls


def test_vcpps_of_another_tenant_is_refused():
    platform = Platform()
    with pytest.raises(HTTPException) as caught:
        write_approval(session(), listing, HEADERS, body(vcppsId="VCPPS-tenant-b-line-03"), post=platform)
    assert caught.value.status_code == 403 and caught.value.detail["code"] == "CONTEXT_UNAUTHORIZED"
    assert not platform.calls


def test_unavailable_membership_fails_closed():
    platform = Platform()
    with pytest.raises(HTTPException) as caught:
        write_approval(session(), lambda _t: {"source": "fallback", "items": []}, HEADERS, body(), post=platform)
    assert caught.value.status_code == 503 and not platform.calls


def test_no_session_headers_is_unauthorized():
    with pytest.raises(HTTPException) as caught:
        write_approval(session(), listing, {}, body(), post=Platform())
    assert caught.value.status_code == 401


@pytest.mark.parametrize("bad", [
    {"approvedForAi": "true"}, {"submodelKind": "shell"}, {"idShort": "../x"}, {"idShort": "Manual_Meta"},
    {"submodelKind": "bom", "skuId": None}, {"skuId": "SKU1"}, {"vcppsId": ""},
])
def test_invalid_requests(bad):
    with pytest.raises(HTTPException) as caught:
        write_approval(session(), listing, HEADERS, body(**bad), post=Platform())
    assert caught.value.status_code == 400


@pytest.mark.parametrize("status,data,expected", [
    (403, None, 403), (404, None, 404), (500, None, 502), (0, None, 502),
    (200, {"approvedForAi": False}, 502),                       # platform did not record the request
    (200, {"approvedForAi": True, "approverRole": "", "approverUserId": "user-1"}, 502),
])
def test_platform_failures_are_not_reported_as_success(status, data, expected):
    with pytest.raises(HTTPException) as caught:
        write_approval(session(), listing, HEADERS, body(), post=Platform(status, data))
    assert caught.value.status_code == expected


def test_missing_platform_key_fails_closed(monkeypatch):
    monkeypatch.delenv("API_KEY")
    monkeypatch.delenv("TIEMAC_API_KEY", raising=False)
    platform = Platform()
    with pytest.raises(HTTPException) as caught:
        write_approval(session(), listing, HEADERS, body(), post=platform)
    assert caught.value.status_code == 503 and not platform.calls


def test_route_is_internal_only():
    assert document_approval.ROUTES["process_area"] == "process-area"
    from app.main import app
    paths = {getattr(route, "path", "") for route in app.routes}
    assert "/internal/workbench/documents/ai-approval" in paths
    assert not any(path.startswith("/api/") and "ai-approval" in path for path in paths)


class _Response:
    def __init__(self, data):
        import json
        self.body = json.dumps(data).encode()

    def read(self):
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


@pytest.mark.parametrize("context,role,user", [
    ({"subscription_tenant_id": "tenant-a", "user_id": "user-1", "role": "Admin"}, "Admin", "user-1"),
    ({"subscription_tenant_id": "tenant-a", "user_id": "user-1", "role": None}, None, "user-1"),
    ({"company_id": "company-a", "user_id": "user-1", "role": "Admin"}, None, None),  # no subscription tenant
])
def test_session_role_comes_only_from_the_platform(monkeypatch, context, role, user):
    from app import session_proxy
    monkeypatch.setattr(session_proxy, "urlopen", lambda *_a, **_k: _Response(context))
    payload = session_proxy.build_session_payload(
        authorization=None, x_forwarded_user=None, x_forwarded_email="admin@test",
        x_forwarded_preferred_username=None, x_taaib_tenant_id=None, x_taaib_user_id=None)
    assert payload["role"] == role and payload["platformUserId"] == user


def _token(claims):
    import base64, json
    encode = lambda data: base64.urlsafe_b64encode(json.dumps(data).encode()).rstrip(b"=").decode()
    return "Bearer " + encode({"alg": "none"}) + "." + encode(claims) + ".sig"


def test_token_from_a_client_that_is_not_allowed_is_refused_not_unavailable(monkeypatch):
    from app import session_proxy
    monkeypatch.delenv("KEYCLOAK_ALLOWED_AZP", raising=False)
    platform = Platform()
    headers = {"Authorization": _token({"sub": "kc-1", "azp": "taaib-vcpps-dev", "tenantId": "tenant-a"})}
    with pytest.raises(HTTPException) as caught:
        write_approval(session_proxy.build_session_payload, listing, headers, body(), post=platform)
    assert caught.value.status_code == 403 and not platform.calls


def test_unexpected_session_failure_is_still_unavailable():
    def broken(**_):
        raise RuntimeError("ws-a down")
    with pytest.raises(HTTPException) as caught:
        write_approval(broken, listing, HEADERS, body(), post=Platform())
    assert caught.value.status_code == 503

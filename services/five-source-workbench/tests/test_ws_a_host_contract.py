"""Verify identity bindings against the session producer in this checkout."""
import base64
import importlib.util
import io
import json
from pathlib import Path
import sys

import httpx
import pytest

from taaib_workbench.domain.models import ContextSpine
from taaib_workbench.integration.ws_a_security import WsASecurity


@pytest.mark.parametrize("identity_source", ["token_claim", "vcpps_api_subscription_tenant", "vcpps_api_company"])
async def test_identity_binding_consumes_host_session_payload(monkeypatch, identity_source):
    # The inherited repository tracks some backend bytecode. Inspect its source
    # without regenerating those unrelated artifacts during this contract test.
    monkeypatch.setattr(sys, "dont_write_bytecode", True)
    repo = Path(__file__).resolve().parents[3]
    spec = importlib.util.spec_from_file_location("company_session_proxy", repo / "backend/app/session_proxy.py")
    host = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(host)
    # Patch configuration and network before invoking the real producer. No
    # actual environment credentials or client platform endpoint can be used.
    monkeypatch.setattr(host, "_session_api_key", lambda: "" if identity_source == "token_claim" else "synthetic")
    monkeypatch.setattr(host, "_session_api_base_url", lambda: "http://synthetic.invalid")
    platform = {"company_id": "tenant-a", "user_username": "synthetic-user"}
    if identity_source == "vcpps_api_subscription_tenant":
        platform.update(company_id="company-a", subscription_tenant_id="tenant-a")
    monkeypatch.setattr(host, "urlopen", lambda *args, **kwargs: io.BytesIO(json.dumps(platform).encode()))
    payload = base64.urlsafe_b64encode(json.dumps({
        "sub": "synthetic-user", "tenantId": "tenant-a",
    }).encode()).decode().rstrip("=")
    token = "synthetic-header." + payload + ".synthetic-signature"

    def ws_a(request):
        if request.url.path == "/api/session":
            response = host.build_session_payload(
                authorization=request.headers.get("authorization"), x_forwarded_user=None,
                x_forwarded_email=request.headers.get("x-forwarded-email"),
                x_forwarded_preferred_username=request.headers.get("x-forwarded-preferred-username"),
                x_taaib_tenant_id=None, x_taaib_user_id=None,
            )
            assert response["tenantSource"] == identity_source
            return httpx.Response(200, json=response)
        assert request.url.path == "/api/vcpps-list"
        assert request.url.params["tenantId"] == "tenant-a"
        return httpx.Response(200, json={"source": "live", "items": [
            {"id": "line-01", "tenant_id": "tenant-a", "name": "Synthetic line", "status": "active"},
        ]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(ws_a)) as client:
        binding = WsASecurity(client=client)
        actor = await binding.actor_from_headers({"Authorization": "Bearer " + token})
        assert actor.user_id == "synthetic-user"
        await binding.assert_context_access(actor, ContextSpine(tenant_id="tenant-a", vcpps_id="line-01"), "query.plan")

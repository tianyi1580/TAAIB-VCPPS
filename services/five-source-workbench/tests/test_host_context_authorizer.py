"""Exercise the bound platform factory, not a disconnected authorization class."""
import sys
from pathlib import Path
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from fastapi import FastAPI
from taaib_workbench.domain.models import ContextSpine
from taaib_workbench.integration.mount import mount_workbench
from taaib_workbench.integration.ws_a_security import WsASecurity

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "ws-b-knowledge-rag"))
from workbench_bindings import build_platform_workbench_services


@pytest.mark.parametrize(
    "tenant,line,status",
    [
        ("tenant-a", "line-01", 200),
        ("tenant-b", "line-01", 403),
        ("tenant-a", "Line 01", 403),
        ("tenant-a", "line-02", 403),
    ],
)
async def test_factory_authorizes_before_any_source(monkeypatch, tenant, line, status):
    monkeypatch.setenv("TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY", "false")
    monkeypatch.setenv("TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER", "false")

    def host(req):
        if req.url.path == "/api/session":
            return httpx.Response(
                200,
                json={
                    "authenticated": True,
                    "userId": "real-user",
                    "tenantId": "tenant-a",
                    "tenantSource": "token_claim",
                },
            )
        return httpx.Response(
            200,
            json={
                "source": "live",
                "items": [{"id": "line-01", "name": "Line 01", "tenant_id": "tenant-a"}],
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as client:
        services = build_platform_workbench_services(host_client=client)
        assert isinstance(services.identity, WsASecurity)
        assert services.identity is services.context_authorizer
        assert services.settings.require_host_identity and services.settings.require_context_authorizer
        services.query_execution = AsyncMock()
        if status == 403:
            services.health_service = Mock(side_effect=AssertionError("source health before authorization"))
        app = FastAPI()
        mount_workbench(app, prefix="/rag/workbench", services=services)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
            if status == 200:
                actor = await services.identity.actor_from_headers({"Authorization": "Bearer synthetic"})
                await services.context_authorizer.assert_context_access(
                    actor, ContextSpine(tenant_id=tenant, vcpps_id=line), "execute"
                )
            else:
                response = await api.post(
                    "/rag/workbench/query/execute",
                    headers={"Authorization": "Bearer synthetic"},
                    json={
                        "question": "manual",
                        "context": {"tenant_id": tenant, "vcpps_id": line},
                        "actor": {"user_id": "spoof", "roles": ["admin"]},
                    },
                )
                assert response.status_code == status
                services.query_execution.execute.assert_not_called()

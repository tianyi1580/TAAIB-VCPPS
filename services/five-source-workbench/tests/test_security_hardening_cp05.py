from __future__ import annotations

from fastapi.testclient import TestClient
import pytest

from taaib_workbench.app_factory import create_development_app
from taaib_workbench.core.settings import AppSettings
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.adapters.factory import build_configured_adapters
from taaib_workbench.services.factory import build_seed_services
from taaib_workbench.integration.mount import mount_workbench
from taaib_workbench.development.stubs import (
    DevelopmentAnswerComposer,
    DevelopmentBooster,
    DevelopmentBuckets,
    DevelopmentDirector,
    DevelopmentEnforcement,
)
from fastapi import FastAPI
from taaib_workbench.domain.models import ActorContext, ContextSpine


def test_source_bindings_reject_put_patch_delete_methods():
    settings = AppSettings(
        source_capability_bindings={
            "E": {
                "get_order_context": {
                    "method": "PUT",
                    "path": "/erp/orders",
                }
            }
        }
    )
    with pytest.raises(ValueError, match="Unsafe source binding blocked"):
        build_configured_adapters(settings, SourceRegistry())


def test_source_static_headers_reject_secret_bearing_names():
    settings = AppSettings(
        source_static_headers={"R": {"Authorization": "example-secret-header-value"}}
    )
    with pytest.raises(ValueError, match="Static secret-bearing headers"):
        build_configured_adapters(settings, SourceRegistry())


class HeaderIdentity:
    async def actor_from_headers(self, headers):
        user = headers.get("x-test-user")
        if not user:
            raise PermissionError("identity missing")
        return ActorContext(user_id=user, roles=[headers.get("x-test-role", "operator")])


class TenantContextAuthorizer:
    async def assert_context_access(self, actor: ActorContext, context: ContextSpine, operation: str) -> None:
        if actor.user_id != "allowed" or context.tenant_id != "tenant-allowed":
            raise PermissionError("wrong tenant")


def _strict_security_client() -> TestClient:
    settings = AppSettings(require_host_identity=True, require_context_authorizer=True)
    services = build_seed_services(settings)
    services.director = DevelopmentDirector(services.registry)
    services.buckets = DevelopmentBuckets()
    services.booster = DevelopmentBooster()
    services.enforcement = DevelopmentEnforcement()
    services.answer_composer = DevelopmentAnswerComposer()
    services.identity = HeaderIdentity()
    services.context_authorizer = TenantContextAuthorizer()
    app = FastAPI()
    mount_workbench(app, services)
    return TestClient(app)


def test_strict_host_identity_rejects_missing_identity():
    client = _strict_security_client()
    response = client.post(
        "/api/intelligence/query/plan",
        json={
            "question": "What is happening right now?",
            "context": {"tenant_id": "tenant-allowed", "vcpps_id": "vcpps-1"},
            "actor": {"user_id": "spoofed", "roles": ["workbench-admin"]},
        },
    )
    assert response.status_code == 401


def test_strict_context_authorizer_blocks_cross_tenant_request():
    client = _strict_security_client()
    response = client.post(
        "/api/intelligence/query/plan",
        headers={"x-test-user": "allowed", "x-test-role": "operator"},
        json={
            "question": "What is happening right now?",
            "context": {"tenant_id": "tenant-other", "vcpps_id": "vcpps-1"},
            "actor": {"user_id": "spoofed", "roles": ["workbench-admin"]},
        },
    )
    assert response.status_code == 403


def test_identity_port_overrides_body_supplied_actor_and_allows_authorized_context():
    client = _strict_security_client()
    response = client.post(
        "/api/intelligence/query/plan",
        headers={"x-test-user": "allowed", "x-test-role": "operator"},
        json={
            "question": "What is happening right now?",
            "context": {"tenant_id": "tenant-allowed", "vcpps_id": "vcpps-1"},
            "actor": {"user_id": "spoofed", "roles": ["workbench-admin"]},
        },
    )
    assert response.status_code == 200


def test_admin_policy_listing_is_not_public_even_in_dev_shell():
    client = TestClient(create_development_app())
    response = client.get("/api/intelligence/admin/policy")
    assert response.status_code == 403

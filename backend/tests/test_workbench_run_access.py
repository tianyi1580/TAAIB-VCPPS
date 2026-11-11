"""Run authorization and read-only saved evidence exercised through the real ws-a app."""
from unittest.mock import Mock

from fastapi import HTTPException
import pytest

from backend.app.workbench_run_access import authorize_run_read, resolve_run_identity

RECORD = {
    "run_id": "run-1",
    "tenant": "tenant-a",
    "vcpps": "line-01",
    "goals": ["reduce_defects"],
    "selected_descriptive_models": ["anomaly_detection"],
    "sku_mode": "all",
    "sku_values": [],
}
LISTING = {"source": "live", "items": [{"id": "line-01", "tenant_id": "tenant-a"}]}


@pytest.mark.parametrize(
    "tenant,user,requested_vcpps,backend,record,listing,status",
    [
        (None, "user", None, "mongodb", RECORD, LISTING, 401),
        ("tenant-b", "user", None, "mongodb", RECORD, LISTING, 403),
        ("tenant-a", "user", "line-02", "mongodb", RECORD, LISTING, 403),
        ("tenant-a", "user", None, "file", RECORD, LISTING, 503),
        ("tenant-a", "user", None, "mongodb", None, LISTING, 404),
        ("tenant-a", "user", None, "mongodb", RECORD, {"source": "fallback", "items": []}, 503),
        ("tenant-a", "user", None, "mongodb", RECORD, {"source": "live", "items": []}, 403),
    ],
)
def test_authoritative_ownership_fails_closed(tenant, user, requested_vcpps, backend, record, listing, status):
    store = Mock(get_session=Mock(return_value=(record, backend, "retrieved", [])))
    with pytest.raises(HTTPException) as exc:
        authorize_run_read(store, lambda _: listing, "run-1", tenant, user, requested_vcpps=requested_vcpps)
    assert exc.value.status_code == status


def test_saved_contract_is_minimized():
    store = Mock(get_session=Mock(return_value=({**RECORD, "credential": "not-exported"}, "mongodb", "retrieved", [])))
    result = authorize_run_read(store, lambda _: LISTING, "run-1", "tenant-a", "user")
    assert result == RECORD


def test_actual_dashboard_evidence_mode_cannot_enqueue_or_update_scope(monkeypatch):
    from fastapi.testclient import TestClient

    from backend.app import main
    from backend.app.run_output_store import RunOutputStore

    monkeypatch.setattr(main.context_store, "get_session", lambda _: (RECORD, "mongodb", "retrieved", []))
    monkeypatch.setattr(main, "build_vcpps_list", lambda _: LISTING)
    monkeypatch.setattr(
        main,
        "build_session_payload",
        lambda **_: {
            "authenticated": True,
            "tenantId": "tenant-a",
            "userId": "user",
            "tenantSource": "token_claim",
        },
    )
    payload = {
        "kpis": [],
        "zoneStatus": [],
        "insight": {
            "zoneId": "z",
            "zoneName": "Zone",
            "timestampUtc": "2026-11-01T00:00:00Z",
            "summary": "Saved",
            "actual": 0,
            "predicted": 0,
            "residual": 0,
            "regime": "unknown",
            "anomalyScore": 0,
            "threshold": 0,
            "isAnomaly": False,
            "confidenceScore": 0,
            "evidenceUsed": [],
            "modelUsed": "unavailable",
            "policyProfile": "saved",
            "dqi": 0,
        },
        "forecast": {
            "points": [],
            "summary": "Unavailable",
            "avgActual": 0,
            "avgPredicted": 0,
            "avgResidual": 0,
            "trend": "uncertain",
            "provenanceMode": "runtime_trained_baseline",
            "provenanceLabel": "Runtime-trained baseline (unvalidated)",
        },
        "meta": {"run_compute_status": "completed"},
    }
    monkeypatch.setattr(
        RunOutputStore,
        "get",
        lambda self, _: (
            {
                "run_id": "run-1",
                "tenant": "tenant-a",
                "vcpps": "line-01",
                "created_at": "2026-11-01T00:00:00Z",
                "payload": payload,
            },
            "ok",
        ),
    )
    compute = Mock(side_effect=AssertionError("read-only source invoked compute"))
    monkeypatch.setattr(main, "start_run_compute", compute)
    monkeypatch.setattr(main, "compute_and_persist_run_dashboard", compute)
    monkeypatch.setattr(main, "_store_machine_scope", compute)
    api = TestClient(main.app)
    response = api.get(
        "/api/dashboard",
        params={"runId": "run-1", "tenantId": "tenant-a", "vcppsId": "line-01", "evidenceOnly": "true"},
        headers={"Authorization": "Bearer synthetic"},
    )
    assert response.status_code == 200
    assert response.json()["meta"]["run_id"] == "run-1"
    compute.assert_not_called()
    assert (
        api.get(
            "/api/run-pipeline",
            params={"runId": "run-1"},
            headers={
                "Authorization": "Bearer synthetic",
                "X-TAAIB-Tenant-ID": "tenant-b",
                "X-TAAIB-User-ID": "user",
            },
        ).status_code
        == 403
    )
    ctx_resp = api.get(
        "/internal/workbench/runs/run-1/context",
        headers={"Authorization": "Bearer synthetic"},
    )
    assert ctx_resp.status_code == 200
    assert ctx_resp.json()["run_id"] == "run-1"


def test_browser_headers_cannot_establish_a_run_identity():
    builder = Mock(
        return_value={
            "authenticated": True,
            "tenantId": "tenant-a",
            "userId": "user",
            "tenantSource": "token_claim",
        }
    )
    with pytest.raises(HTTPException) as exc:
        resolve_run_identity(builder, {"x-taaib-tenant-id": "tenant-a", "x-taaib-user-id": "user"})
    assert exc.value.status_code == 401
    builder.assert_not_called()
    assert resolve_run_identity(builder, {"authorization": "Bearer synthetic"}) == ("tenant-a", "user")
    assert builder.call_args.kwargs["x_taaib_tenant_id"] is None
    with pytest.raises(HTTPException) as exc:
        resolve_run_identity(builder, {"authorization": "Bearer synthetic", "x-taaib-tenant-id": "tenant-b"})
    assert exc.value.status_code == 403

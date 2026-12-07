"""Scope and read-only contract tests use only synthetic sessions and readings."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import pytest

from backend.app import telemetry_evidence as te

NOW = datetime.now(timezone.utc) - timedelta(seconds=5)
START = NOW - timedelta(hours=1)
CONTEXT = {"tenant_id": "tenant-a", "vcpps_id": "line-a", "run_id": "run-a",
           "time_window": {"start": START.isoformat(), "end": NOW.isoformat()}}
RECORD = {"tenant": "tenant-a", "vcpps": "line-a", "run_id": "run-a", "sku_mode": "all",
          "time_window": {"start_utc": START.isoformat(), "end_utc": NOW.isoformat()}}
SESSION = {"authenticated": True, "tenantId": "tenant-a", "userId": "operator-a",
           "tenantSource": "vcpps_api_subscription_tenant"}
LISTING = {"source": "live", "items": [{"id": "line-a", "tenant_id": "tenant-a"}]}
HEADERS = {"X-Forwarded-Email": "operator@example.invalid"}


@pytest.fixture
def endpoint():
    app = FastAPI()
    store = Mock()
    store.get_session.return_value = (deepcopy(RECORD), "memory", "retrieved", [])
    session = Mock(return_value=deepcopy(SESSION))
    listing = Mock(return_value=deepcopy(LISTING))
    reader = Mock(return_value={"status": "no_data", "items": []})
    app.include_router(te.telemetry_evidence_router(
        store=store, session_provider=session, listing_provider=listing, reader=reader,
    ))
    with TestClient(app) as client:
        yield client, store, session, listing, reader


def post(endpoint, context=None, headers=HEADERS):
    return endpoint[0].post("/api/telemetry-evidence", json={"context": CONTEXT if context is None else context}, headers=headers)


def test_verified_saved_scope_reaches_reader_and_ignores_body_overrides(endpoint):
    context = {**CONTEXT, "machine_ids": ["other-machine"], "sku": "spoofed"}
    assert post(endpoint, context).status_code == 200
    ctx, record = endpoint[4].call_args.args
    assert ctx.run_id == "run-a" and record == RECORD
    assert not hasattr(ctx, "machine_ids")
    assert endpoint[2].call_args.kwargs["x_taaib_tenant_id"] is None


def test_native_host_listing_model_is_supported(endpoint):
    from backend.app.schemas import VCPPSListResponse
    endpoint[3].return_value = VCPPSListResponse.model_validate({
        "source": "live", "items": [{"id": "line-a", "tenant_id": "tenant-a", "name": "Synthetic", "status": "active"}],
    })
    assert post(endpoint).status_code == 200
    endpoint[4].assert_called_once()


@pytest.mark.parametrize("patch", [{"run_id": ""}, {"run_id": None}, {"time_window": {}},
    {"time_window": {"start": "2026-01-01", "end": "2026-01-02"}},
    {"time_window": {"start": NOW.isoformat(), "end": START.isoformat()}}])
def test_missing_or_invalid_workflow_fails_before_read(endpoint, patch):
    assert post(endpoint, {**CONTEXT, **patch}).status_code == 422
    endpoint[4].assert_not_called()


def test_missing_identity_cannot_be_replaced_by_tenant_headers(endpoint):
    assert post(endpoint, headers={"X-TAAIB-Tenant-ID": "tenant-a"}).status_code == 401
    endpoint[2].assert_not_called()
    endpoint[4].assert_not_called()


@pytest.mark.parametrize("patch,status", [({"authenticated": False}, 401),
    ({"tenantId": "tenant-b"}, 403), ({"tenantSource": "trusted_header"}, 403), ({"userId": None}, 403)])
def test_session_denials_never_query_store_or_telemetry(endpoint, patch, status):
    endpoint[2].return_value.update(patch)
    assert post(endpoint).status_code == status
    endpoint[1].get_session.assert_not_called()
    endpoint[4].assert_not_called()


@pytest.mark.parametrize("listing,status", [
    ({"source": "fallback", "items": LISTING["items"]}, 503),
    ({"source": "live", "items": [{"id": "line-a"}]}, 503),
    ({"source": "live", "items": [{"id": "line-a", "tenant_id": "tenant-b"}]}, 403),
    ({"source": "live", "items": []}, 403),
])
def test_membership_is_live_and_tenant_specific(endpoint, listing, status):
    endpoint[3].return_value = listing
    assert post(endpoint).status_code == status
    endpoint[4].assert_not_called()


@pytest.mark.parametrize("patch,status", [({"tenant": "tenant-b"}, 403), ({"vcpps": "line-b"}, 403),
    ({"run_id": "run-b"}, 403), ({"time_window": {}}, 409),
    ({"time_window": {"start_utc": (START - timedelta(minutes=1)).isoformat(), "end_utc": NOW.isoformat()}}, 409)])
def test_saved_run_cannot_change_tenant_plant_or_window(endpoint, patch, status):
    endpoint[1].get_session.return_value = ({**RECORD, **patch}, "memory", "retrieved", [])
    assert post(endpoint).status_code == status
    endpoint[4].assert_not_called()


def test_unknown_run_is_no_data_dependency_not_a_fresh_unscoped_query(endpoint):
    endpoint[1].get_session.return_value = (None, "memory", "missing", [])
    assert post(endpoint).status_code == 404
    endpoint[4].assert_not_called()


@pytest.mark.parametrize("component", [1, 2, 3])
def test_dependency_errors_are_safe(endpoint, component):
    target = endpoint[component].get_session if component == 1 else endpoint[component]
    target.side_effect = RuntimeError("synthetic-password-should-not-escape")
    response = post(endpoint)
    assert response.status_code == 503
    assert "synthetic-password" not in response.text
    endpoint[4].assert_not_called()


COLUMNS = ["process_area_id", "machine_id", "signal_type", "signal_id", "points",
           "first_observed_at", "observed_at", "min_value", "max_value", "mean_value"]
ROW = ["P1", "M1", "sensor", "temperature", 2, START, NOW, 0.0, 2.0, 1.0]


@pytest.fixture
def database(monkeypatch):
    from backend.app import telemetry_adapter as ta
    monkeypatch.setattr(ta, "telemetry_backend", lambda: "timescale")
    monkeypatch.setattr(ta, "resolve_timescale_schema", lambda *a: ("taaib_tenant_abcd1234", "synthetic"))
    conn, cursor = Mock(), Mock()
    conn.cursor.return_value.__enter__ = Mock(return_value=cursor)
    conn.cursor.return_value.__exit__ = Mock(return_value=False)
    cursor.description = [(name,) for name in COLUMNS]
    cursor.fetchall.return_value = [ROW]
    connect = Mock(return_value=(conn, None))
    monkeypatch.setattr(ta, "_get_timescale_connection", connect)
    return conn, cursor, connect


def read(record=None):
    return te.read_window_summaries(te.TelemetryEvidenceContext.model_validate(CONTEXT), RECORD if record is None else record)


def test_read_only_parameterized_query_preserves_all_saved_filters(database):
    conn, cursor, _ = database
    malicious_machine = "M1'; DROP TABLE sensor_telemetry; --"
    result = read({**RECORD, "workflowScopeMachineIds": [malicious_machine],
                   "workflowScopeMachineScopeKeys": ["P1::" + malicious_machine],
                   "workflowScopeProcessAreaIds": ["P1"], "sku_mode": "single", "sku_values": ["SKU-1"]})
    conn.set_session.assert_called_once_with(readonly=True, autocommit=False)
    sql, params = cursor.execute.call_args.args
    assert "tenant_id = %s" in sql and "vcpps_id = %s" in sql
    assert "process_area_id = %s AND machine_id = %s" in sql
    assert malicious_machine not in sql and [malicious_machine] in params
    assert ["SKU-1"] in params and params[-1] == te.MAX_SERIES + 1
    assert result["items"][0]["min"] == 0.0
    assert result["items"][0]["unit"] is None
    assert result["context"]["run_id"] == "run-a"
    conn.commit.assert_not_called()
    conn.close.assert_called_once()


def test_empty_query_produces_no_evidence(database):
    database[1].fetchall.return_value = []
    result = read()
    assert result["status"] == "no_data" and result["items"] == []


def test_packet_limit_is_explicit_and_historical_readings_stay_stale(database):
    old = deepcopy(ROW)
    old[6] = START + timedelta(seconds=1)
    database[1].fetchall.return_value = [old] * (te.MAX_SERIES + 1)
    result = read()
    assert result["truncated"] and len(result["items"]) == te.MAX_SERIES
    assert result["items"][0]["freshness_status"] == "stale"


@pytest.mark.parametrize("patch", [{"sku_mode": "single", "sku_values": []}, {"sku_mode": "unknown"},
    {"workflowScopeMachineScopeKeys": ["ambiguous"]}, {"workflowScopeMachineIds": "M1"}])
def test_unresolved_saved_scope_never_reads_database(database, patch):
    with pytest.raises(HTTPException) as exc:
        read({**RECORD, **patch})
    assert exc.value.status_code == 409
    database[2].assert_not_called()


@pytest.mark.parametrize("index,value", [(6, START - timedelta(seconds=1)), (6, NOW + timedelta(days=1)),
    (9, float("nan")), (9, None), (7, None), (8, None), (9, 100.0), (8, -1.0), (3, ""), (4, 0)])
def test_malformed_evidence_is_not_released(database, index, value):
    row = deepcopy(ROW)
    row[index] = value
    database[1].fetchall.return_value = [row]
    with pytest.raises(HTTPException) as exc:
        read()
    assert exc.value.status_code == 502


def test_sql_failure_never_returns_a_no_data_success(database):
    database[1].execute.side_effect = RuntimeError("synthetic-secret")
    with pytest.raises(HTTPException) as exc:
        read()
    assert exc.value.status_code == 503 and "synthetic-secret" not in exc.value.detail
    database[0].close.assert_called_once()


@pytest.mark.parametrize("backend", ["none", "influx"])
def test_unbound_backend_is_an_explicit_gap(monkeypatch, database, backend):
    from backend.app import telemetry_adapter as ta
    monkeypatch.setattr(ta, "telemetry_backend", lambda: backend)
    with pytest.raises(HTTPException) as exc:
        read()
    assert exc.value.status_code == 503
    database[2].assert_not_called()


def test_machine_name_is_returned_with_the_machine_id(database):
    database[1].description = [(name,) for name in COLUMNS + ["machine_name"]]
    database[1].fetchall.return_value = [ROW + ["Rotary Rinser"]]
    item = read()["items"][0]
    assert "MAX(machine_name) AS machine_name" in database[1].execute.call_args.args[0]
    assert (item["machine_id"], item["machine_name"]) == ("M1", "Rotary Rinser")


def test_missing_machine_name_is_reported_as_none(database):
    assert read()["items"][0]["machine_name"] is None

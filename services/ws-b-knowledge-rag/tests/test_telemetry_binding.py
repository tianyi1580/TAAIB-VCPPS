"""Actual host factory → backend helper with synthetic identity/run/database output.

Development ports are installed explicitly in this source-only test fixture.
The production factory must leave them unbound; existing Agentic execution is
covered by the saved-telemetry tests on ws-c, not this fixture pipeline.
"""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
from unittest.mock import Mock

import httpx
import pytest
from fastapi import FastAPI

from backend.app.telemetry_evidence import telemetry_evidence_router
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.domain.models import ContextSpine
from taaib_workbench.integration.mount import mount_workbench
from taaib_workbench.development.stubs import (
    DevelopmentDirector, DevelopmentBuckets, DevelopmentBooster,
    DevelopmentEnforcement, DevelopmentAnswerComposer,
)

SERVICE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE))
import workbench_bindings

NOW = datetime.now(timezone.utc) - timedelta(seconds=5)
START = NOW - timedelta(hours=1)
CONTEXT = {"tenant_id": "tenant-a", "vcpps_id": "line-a", "run_id": "run-a",
           "time_window": {"start": START.isoformat(), "end": NOW.isoformat()}}
HEADERS = {"X-Forwarded-Email": "synthetic@example.invalid", "Authorization": "Bearer synthetic-test-token"}


def payload():
    return {
        "context": deepcopy(CONTEXT), "source": "timescale", "source_ref": "sensor_telemetry",
        "status": "returned", "truncated": False, "freshness_limit_seconds": 300,
        "scope": {"machine_ids": [], "process_area_ids": [], "machine_scope_keys": [], "skus": []},
        "items": [{"id": "synthetic-series", "signal_id": "temperature", "signal_type": "sensor",
                   "process_area_id": "P1", "machine_id": "M1", "points": 10,
                   "min": 0.0, "max": 2.0, "mean": 1.0, "unit": None,
                   "first_observed_at": START.isoformat(), "observed_at": NOW.isoformat()}],
    }


@pytest.fixture
async def mounted(monkeypatch):
    monkeypatch.setenv("TAAIB_WORKBENCH_AUDIT_STORE", "memory")
    state = {
        "session": {"authenticated": True, "tenantId": "tenant-a", "userId": "operator-a",
                    "tenantSource": "vcpps_api_subscription_tenant"},
        "listing": {"source": "live", "items": [{"id": "line-a", "tenant_id": "tenant-a"}]},
        "record": {"tenant": "tenant-a", "vcpps": "line-a", "run_id": "run-a", "sku_mode": "all",
                   "time_window": {"start_utc": START.isoformat(), "end_utc": NOW.isoformat()}},
        "payload": payload(),
    }
    calls = []
    reader = Mock(side_effect=lambda *args: state["payload"])
    store = Mock()
    store.get_session.side_effect = lambda run: (state["record"], "memory", "retrieved", [])
    host = FastAPI()
    host.include_router(telemetry_evidence_router(
        store=store, session_provider=lambda **kw: state["session"],
        listing_provider=lambda tenant: state["listing"], reader=reader,
    ))

    @host.middleware("http")
    async def capture(request, call_next):
        calls.append((request.url.path, dict(request.headers)))
        return await call_next(request)

    @host.get("/api/session")
    def session():
        return state["session"]

    @host.get("/api/vcpps-list")
    def listing():
        return state["listing"]

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=host), base_url="http://ws-a:8000") as upstream:
        services = workbench_bindings.build_platform_workbench_services(host_client=upstream)
        # Explicit source-only fixture; remote Agentic execution is tested separately.
        services.query_execution = None
        assert services.director is services.buckets is services.booster is services.enforcement is services.answer_composer is None
        services.director = DevelopmentDirector(services.registry)
        services.buckets = DevelopmentBuckets()
        services.booster = DevelopmentBooster()
        services.enforcement = DevelopmentEnforcement()
        services.answer_composer = DevelopmentAnswerComposer()
        # AAS content is outside this source integration test. No live HTTP or
        # invented AAS evidence: the missing source remains an explicit gap.
        services.adapters.pop(SourceCode.AAS)
        app = FastAPI()
        mount_workbench(app, services, prefix="/rag/workbench")
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test", headers=HEADERS) as api:
            yield api, services, state, reader, calls


async def execute(mounted, context=None):
    return await mounted[0].post("/rag/workbench/query/execute", json={
        "question": "What is happening right now on the selected line?",
        "context": CONTEXT if context is None else context,
        "actor": {"user_id": "forged-admin", "roles": ["admin"]},
    })


async def test_actual_factory_selects_telemetry_and_retains_scope_provenance_and_replay(mounted):
    api, services, _, reader, calls = mounted
    response = await execute(mounted)
    assert response.status_code == 200, response.text
    data = response.json()
    evidence = [item for item in data["evidence"] if item["source"] == "T"]
    assert len(evidence) == 1
    item = evidence[0]
    assert item["context"]["run_id"] == "run-a"
    assert item["source_ref"] == "timescale:sensor_telemetry"
    assert item["structured_data"]["min"] == 0.0
    assert item["structured_data"]["is_forecast"] is False
    assert item["freshness_class"] == "near_real_time"
    assert "TELEMETRY_UNIT_UNKNOWN" in item["gaps"]
    assert [d["source"] for d in data["plan"]["decisions"] if d["selected"]] == ["A", "T"]
    assert next(t for t in data["trace"] if t["source"] == "T")["status"] == "success"
    assert reader.call_count == 1
    telemetry_headers = next(headers for path, headers in calls if path == "/api/telemetry-evidence")
    assert telemetry_headers["authorization"] == HEADERS["Authorization"]
    assert "synthetic-test-token" not in response.text
    actor = await services.identity.actor_from_headers(HEADERS)
    assert "synthetic-test-token" not in repr(actor) + actor.model_dump_json()
    replay = await api.get("/rag/workbench/evidence/" + data["correlation_id"])
    assert replay.status_code == 200 and replay.json()["evidence"] == data["evidence"]
    assert reader.call_count == 1, "Replay must not re-read telemetry"


async def test_cross_tenant_replay_denied_with_no_reread(mounted):
    data = (await execute(mounted)).json()
    mounted[2]["session"]["tenantId"] = "tenant-b"
    response = await mounted[0].get("/rag/workbench/evidence/" + data["correlation_id"])
    assert response.status_code == 403
    assert mounted[3].call_count == 1


@pytest.mark.parametrize("patch,status", [({"tenant_id": "tenant-b"}, 403), ({"vcpps_id": "line-b"}, 403)])
async def test_unauthorized_scope_never_reaches_helper(mounted, patch, status):
    assert (await execute(mounted, {**CONTEXT, **patch})).status_code == status
    mounted[3].assert_not_called()


@pytest.mark.parametrize("patch", [{"run_id": None}, {"time_window": None},
    {"time_window": {"start": "2026-01-01", "end": "2026-01-02"}}])
async def test_incomplete_workflow_is_a_gap_without_helper_read(mounted, patch):
    response = await execute(mounted, {**CONTEXT, **patch})
    assert response.status_code == 200
    assert not response.json()["evidence"]
    trace = next(t for t in response.json()["trace"] if t["source"] == "T")
    assert trace["error_code"] == "TELEMETRY_WORKFLOW_REQUIRED"
    mounted[3].assert_not_called()


async def test_saved_window_mismatch_is_a_gap_before_database(mounted):
    mounted[2]["record"]["time_window"]["start_utc"] = (START - timedelta(hours=1)).isoformat()
    data = (await execute(mounted)).json()
    assert not data["evidence"]
    assert next(t for t in data["trace"] if t["source"] == "T")["error_code"] == "TELEMETRY_HTTP_409"
    mounted[3].assert_not_called()


@pytest.mark.parametrize("mutation", ["empty", "stale", "truncated", "wrong_tenant", "outside_window", "nan", "bad_status"])
async def test_source_response_semantics(mounted, mutation):
    payload = mounted[2]["payload"]
    if mutation == "empty":
        payload.update(status="no_data", items=[])
    elif mutation == "stale":
        payload["items"][0]["observed_at"] = (START + timedelta(seconds=1)).isoformat()
    elif mutation == "truncated":
        payload["truncated"] = True
    elif mutation == "wrong_tenant":
        payload["context"]["tenant_id"] = "tenant-b"
    elif mutation == "outside_window":
        payload["items"][0]["observed_at"] = (START - timedelta(seconds=1)).isoformat()
    elif mutation == "nan":
        payload["items"][0]["mean"] = "NaN"
    else:
        payload["status"] = "no_data"
    data = (await execute(mounted)).json()
    trace = next(t for t in data["trace"] if t["source"] == "T")
    if mutation == "empty":
        assert trace["status"] == "no_data" and not data["evidence"]
        assert any(gap["code"] == "SOURCE_NO_DATA" for gap in data["gaps"])
    elif mutation == "stale":
        item = data["evidence"][0]
        assert item["freshness_class"] == "cached" and "STALE_TELEMETRY" in item["gaps"]
        assert trace["status"] == "partial" and any(g["code"] == "SOURCE_PARTIAL_EVIDENCE" for g in data["gaps"])
    elif mutation == "truncated":
        assert "TELEMETRY_SERIES_LIMIT" in data["evidence"][0]["gaps"]
        assert trace["status"] == "partial" and "Coverage is limited" in data["evidence"][0]["summary"]
    else:
        assert not data["evidence"] and trace["error_code"] == "TELEMETRY_INVALID_EVIDENCE"


async def test_director_parameters_cannot_override_saved_telemetry_scope(mounted):
    _, services, _, reader, _ = mounted
    actor = await services.identity.actor_from_headers(HEADERS)
    evidence, trace = await services.adapters[SourceCode.TELEMETRY].invoke(
        capability="query_time_window", context=ContextSpine.model_validate(CONTEXT), actor=actor,
        parameters={"tenant_id": "tenant-b", "run_id": "other", "headers": {"Authorization": "forged"}},
        correlation_id="test-correlation",
    )
    assert trace.status == "success" and evidence[0].context.tenant_id == "tenant-a"
    assert reader.call_args.args[0].run_id == "run-a"


async def test_network_failure_is_a_gap_not_evidence(mounted, monkeypatch):
    services = mounted[1]
    async def fail(*args, **kwargs):
        raise httpx.ReadTimeout("synthetic-secret")
    monkeypatch.setattr(services.identity.client, "post", fail)
    data = (await execute(mounted)).json()
    assert not data["evidence"]
    trace = next(t for t in data["trace"] if t["source"] == "T")
    assert trace["error_code"] == "TELEMETRY_READ_UNAVAILABLE"
    assert "synthetic-secret" not in json.dumps(data)


@pytest.mark.parametrize("operation", ["plan", "execute"])
async def test_unbound_platform_execution_never_calls_source_or_generates_development_answer(mounted, operation):
    api, services, _, reader, _ = mounted
    services.director = services.buckets = services.booster = services.enforcement = services.answer_composer = None
    services.health_service = Mock(side_effect=AssertionError("Unbound execution must fail before source probes"))
    response = await api.post("/rag/workbench/query/" + operation, json={
        "question": "What is happening right now?", "context": CONTEXT,
    })
    assert response.status_code == 501
    assert "Director is not bound" in response.text
    reader.assert_not_called()

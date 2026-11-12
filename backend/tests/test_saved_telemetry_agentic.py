"""Real Agentic Explain + Helpers + host endpoint, with synthetic source rows/model.

No client account, database or model endpoint is contacted. Legacy route snapshots
are checked separately, without replacing their reviewed golden files.
"""
from copy import deepcopy
import asyncio
from datetime import datetime, timedelta, timezone
import importlib.util
import json
from pathlib import Path
import sys
from unittest.mock import AsyncMock, Mock

from fastapi import FastAPI, HTTPException
import httpx
import pytest

from backend.app.agentic_service import AgenticService
from backend.app.telemetry_evidence import telemetry_evidence_router
from backend.app.rag.agentic_booster import TelemetryCompressor

NOW = datetime.now(timezone.utc) - timedelta(seconds=5)
START = NOW - timedelta(hours=1)
CONTEXT = {"tenant_id": "tenant-a", "vcpps_id": "line-a", "run_id": "run-a",
           "time_window": {"start": START.isoformat(), "end": NOW.isoformat()}}
HEADERS = {"Authorization": "Bearer synthetic-not-a-real-token", "X-Forwarded-Email": "operator@example.invalid"}


def packet():
    return {"context": deepcopy(CONTEXT), "source": "timescale", "source_ref": "sensor_telemetry",
            "status": "returned", "truncated": False, "freshness_limit_seconds": 300,
            "scope": {"machine_ids": ["M1"], "skus": []},
            "items": [{"id": "series-a", "signal_id": "temperature", "signal_type": "sensor",
                       "process_area_id": "P1", "machine_id": "M1", "points": 10,
                       "min": 0, "max": 2, "mean": 1, "unit": None,
                       "first_observed_at": START.isoformat(), "observed_at": NOW.isoformat()}]}


def model_answer():
    return {"output_type": "explain", "what_happened": "The selected window contains ten readings with minimum 0, maximum 2 and mean 1; units are unknown.",
            "where": ["ignored-model-location"], "when": {"start": "ignored", "end": "ignored"},
            "evidence_summary": {"telemetry_patterns": "Ten observations; units unknown.",
                                 "model_outputs": "Unavailable", "grasp_insights": "Unavailable"},
            "likely_causes": [], "confidence": 0.4, "assumptions": ["Observations only; no cause or forecast is established."],
            "next_checks": ["Review the selected saved window."], "cited_evidence_ids": ["series-a"]}


@pytest.fixture
async def flow(monkeypatch):
    state = {"packet": packet(), "answer": model_answer(),
             "record": {"tenant": "tenant-a", "vcpps": "line-a", "run_id": "run-a", "sku_mode": "all",
                        "time_window": {"start_utc": START.isoformat(), "end_utc": NOW.isoformat()}},
             "session": {"authenticated": True, "tenantId": "tenant-a", "userId": "operator-a",
                         "tenantSource": "vcpps_api_subscription_tenant"}}
    host = FastAPI()
    reader = Mock(side_effect=lambda *args: state["packet"])
    store = Mock()
    store.get_session.side_effect = lambda run: (state["record"], "memory", "retrieved", [])
    host.include_router(telemetry_evidence_router(
        store=store, session_provider=lambda **kw: state["session"],
        listing_provider=lambda tenant: {"source": "live", "items": [{"id": "line-a", "tenant_id": "tenant-a"}]},
        reader=reader,
    ))
    service = AgenticService()
    model = Mock(side_effect=lambda prompt: json.dumps(state["answer"]))
    monkeypatch.setattr(service, "_call_llm", model)
    monkeypatch.setattr(service, "_build_explain_fallback", Mock(side_effect=AssertionError("Saved telemetry must not enter legacy diagnostic fallback")))
    service.storygame.format_final_response = AsyncMock(wraps=service.storygame.format_final_response)
    enforce = Mock(wraps=service.enforcement.validate_output)
    monkeypatch.setattr(service.enforcement, "validate_output", enforce)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=host), base_url="http://ws-a:8000") as client:
        service.helpers.get_helper("get_saved_telemetry_window").client = client
        yield service, state, reader, model, enforce


async def explain(flow, context=None, headers=HEADERS):
    return await flow[0].handle_saved_telemetry_explain_request(
        question="What is happening right now on the selected line?", context=CONTEXT if context is None else context,
        identity_headers=headers,
    )


async def test_q006_observations_reach_existing_buckets_booster_enforcement_and_storygame(flow):
    service, state, reader, model, enforce = flow
    result = await explain(flow)
    assert result["success"], result
    assert result["correlation_id"] == result["job_id"]
    assert result["output"]["where"] == ["M1"]
    assert result["output"]["when"]["start"] == START.isoformat()
    assert result["output"]["cited_evidence_ids"] == ["series-a"]
    assert "Ten" in result["output"]["evidence_summary"]["telemetry_patterns"]
    assert "mean 1.0" in result["output"]["storygame_response"]
    job = service.bucket_store.get_job(result["job_id"])
    assert job.scope.constraints["run_id"] == "run-a"
    assert job.evidence.telemetry_summary["saved_window"]["context"]["tenant_id"] == "tenant-a"
    summary = job.evidence.telemetry_summary["P1::M1::sensor::temperature"]
    assert summary["mean_value"] == 1 and summary["min_value"] == 0
    assert summary["std_dev"] is None and summary["trend"] == "unknown"
    assert summary["sample_count"] == 10 and summary["source_record_id"] == "series-a"
    assert "source_record_id='series-a'" in model.call_args.args[0]
    assert "'quality': {'min': 95}" not in model.call_args.args[0]
    assert "'throughput': {'min': 80}" not in model.call_args.args[0]
    assert "synthetic-not-a-real-token" not in model.call_args.args[0] + repr(job) + json.dumps(result)
    assert enforce.call_count == 1 and service.storygame.format_final_response.await_count == 1
    assert any(event["action"] == "telemetry_source" for event in result["audit_trail"])
    assert reader.call_count == 1


@pytest.mark.parametrize("patch,code", [({"tenant_id": "tenant-b"}, 403), ({"vcpps_id": "line-b"}, 403),
    ({"run_id": "run-b"}, 403), ({"run_id": ""}, 422),
    ({"time_window": {"start": START.isoformat(), "end": (NOW-timedelta(minutes=1)).isoformat()}}, 409)])
async def test_denied_or_changed_context_never_calls_model_or_creates_job(flow, patch, code):
    with pytest.raises(HTTPException) as exc:
        await explain(flow, {**CONTEXT, **patch})
    assert exc.value.status_code == code
    flow[3].assert_not_called()
    flow[2].assert_not_called()
    assert not flow[0].bucket_store.jobs


async def test_missing_identity_cannot_use_body_scope_or_trusted_tenant_header(flow):
    with pytest.raises(HTTPException) as exc:
        await explain(flow, headers={"X-TAAIB-Tenant-ID": "tenant-a", "X-TAAIB-User-ID": "admin"})
    assert exc.value.status_code == 401
    flow[3].assert_not_called()
    assert not flow[0].bucket_store.jobs


@pytest.mark.parametrize("case", ["empty", "stale", "truncated"])
async def test_source_gaps_stop_before_reasoning_and_remain_inspectable(flow, case):
    payload = flow[1]["packet"]
    if case == "empty": payload.update(status="no_data", items=[])
    elif case == "stale": payload["items"][0]["observed_at"] = (START+timedelta(seconds=1)).isoformat()
    else: payload["truncated"] = True
    result = await explain(flow)
    assert result["success"] is False and result["output"]["stage"] == "retrieve"
    assert result["source_gaps"] and "source_evidence" in result
    flow[3].assert_not_called()
    flow[0].storygame.format_final_response.assert_not_called()
    assert flow[0].bucket_store.get_job(result["job_id"])


@pytest.mark.parametrize("case", ["wrong_source", "wrong_context", "future", "duplicate", "invalid_mean", "nan",
    "duplicate_id", "boolean_count", "boolean_measurement", "blank_id", "string_truncation", "invalid_scope"])
async def test_invalid_upstream_evidence_never_reaches_reasoning(flow, case):
    payload = flow[1]["packet"]
    if case == "wrong_source": payload["source"] = "unknown"
    elif case == "wrong_context": payload["context"]["tenant_id"] = "tenant-b"
    elif case == "future": payload["items"][0]["observed_at"] = (NOW+timedelta(days=1)).isoformat()
    elif case == "duplicate": payload["items"] *= 2
    elif case == "invalid_mean": payload["items"][0]["mean"] = 100
    elif case == "duplicate_id": payload["items"].append({**payload["items"][0], "signal_id": "other-signal"})
    elif case == "boolean_count": payload["items"][0]["points"] = True
    elif case == "boolean_measurement": payload["items"][0]["mean"] = True
    elif case == "blank_id": payload["items"][0]["id"] = " "
    elif case == "string_truncation": payload["truncated"] = "false"
    elif case == "invalid_scope": payload["scope"] = {"machine_ids": [" "]}
    else: payload["items"][0]["mean"] = "NaN"
    with pytest.raises(HTTPException) as exc:
        await explain(flow)
    assert exc.value.status_code == 502
    flow[3].assert_not_called()
    assert not flow[0].bucket_store.jobs


async def test_verified_machine_name_is_preserved_in_saved_explain_evidence(flow):
    flow[1]["packet"]["items"][0]["machine_name"] = "Synthetic Rinser"
    result = await explain(flow)
    assert result["success"]
    item = result["source_evidence"]["items"][0]
    assert (item["machine_id"], item["machine_name"]) == ("M1", "Synthetic Rinser")


@pytest.mark.parametrize("patch", [{"cited_evidence_ids": []}, {"cited_evidence_ids": ["unknown"]},
    {"likely_causes": ["Unsupported machine failure"]}, {"confidence": 10}])
async def test_existing_enforcement_rejects_bad_citations_or_unsupported_diagnosis(flow, patch):
    flow[1]["answer"].update(patch)
    result = await explain(flow)
    assert result["success"] is False and result["output"]["stage"] == "enforce"
    assert any(check["check"] == "saved_telemetry_grounding" for check in result["output"]["enforcement_report"]["failed_checks"])
    flow[0].storygame.format_final_response.assert_not_called()


async def test_model_cites_short_references_that_map_to_record_ids(flow):
    service, state, reader, model, enforce = flow
    state["answer"]["cited_evidence_ids"] = ["T1", "T1"]
    result = await explain(flow)
    assert result["success"], result
    assert result["output"]["cited_evidence_ids"] == ["series-a"]
    assert result["output"]["technical_details"]["evidence_ids"] == ["series-a"]
    prompt = model.call_args.args[0]
    assert '"T1": {"source_record_id": "series-a"' in prompt and "never the long record IDs" in prompt


async def test_unknown_short_reference_is_rejected_by_enforcement(flow):
    flow[1]["answer"]["cited_evidence_ids"] = ["T9"]
    result = await explain(flow)
    assert result["success"] is False and result["output"]["stage"] == "enforce"
    assert any(check["check"] == "saved_telemetry_grounding" for check in result["output"]["enforcement_report"]["failed_checks"])


async def test_model_outage_releases_no_fabricated_diagnosis(flow):
    flow[3].side_effect = RuntimeError("synthetic-secret-should-not-escape")
    result = await explain(flow)
    assert not result["success"] and result["output"]["stage"] == "reason"
    assert "ANSWER_MODEL_UNAVAILABLE" in result["output"]["missing_items"]
    assert "synthetic-secret" not in json.dumps(result)
    flow[0].storygame.format_final_response.assert_not_called()


@pytest.mark.parametrize("raw", ['{"sensitive-observation": "incomplete', '[]'])
async def test_invalid_model_json_is_not_repaired_or_logged(flow, capsys, raw):
    flow[3].side_effect = lambda prompt: raw
    result = await explain(flow)
    assert not result["success"] and result["source_evidence"]["items"]
    assert result["output"]["output_type"] == "refusal"
    assert result["output"]["missing_items"] == ["ANSWER_MODEL_UNAVAILABLE"]
    assert "sensitive-observation" not in capsys.readouterr().out
    flow[4].assert_not_called()


async def test_network_outage_releases_no_evidence_or_job(flow, monkeypatch):
    async def timeout(*args, **kwargs): raise httpx.ReadTimeout("synthetic-secret")
    monkeypatch.setattr(flow[0].helpers.get_helper("get_saved_telemetry_window").client, "post", timeout)
    with pytest.raises(HTTPException) as exc:
        await explain(flow)
    assert exc.value.status_code == 503 and "synthetic-secret" not in exc.value.detail
    assert not flow[0].bucket_store.jobs


async def test_sensor_and_actuator_with_shared_name_keep_distinct_booster_identity(flow):
    payload = flow[1]["packet"]
    other = {**payload["items"][0], "id": "series-b", "signal_type": "actuator", "mean": 0.0, "min": 0.0, "max": 0.0}
    payload["items"].append(other)
    result = await explain(flow)
    job = flow[0].bucket_store.get_job(result["job_id"])
    assert "P1::M1::actuator::temperature" in job.evidence.telemetry_summary
    assert "P1::M1::sensor::temperature" in job.evidence.telemetry_summary


@pytest.fixture
async def api(flow, monkeypatch):
    root = Path(__file__).resolve().parents[2]
    monkeypatch.syspath_prepend(str(root / "backend"))
    spec = importlib.util.spec_from_file_location("saved_telemetry_ws_c", root / "services/ws-c-agentic-orchestration/app.py")
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)
    spec.loader.exec_module(module)
    module.service = flow[0]
    # Saved-source authorization is mandatory even in permissive legacy mode.
    module.TRUST_GATEWAY_IDENTITY_HEADERS = False
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=module.app), base_url="http://test") as client:
        yield client


def request():
    return {"question": "What is happening right now on the selected line?", "telemetry_run_id": "run-a",
            "tenant_id": "tenant-a", "plant_id": "line-a", "machine_ids": ["spoofed-machine"],
            "time_range_start_utc": START.isoformat(), "time_range_end_utc": NOW.isoformat(),
            "telemetry_data": {"actual_value": 999}, "model_outputs": {"anomaly_score": 999},
            "aas_context": {"spoofed": True}, "actor": {"roles": ["admin"]}}


async def test_actual_ws_c_explain_uses_registered_helper_and_ignores_browser_evidence(api, flow):
    response = await api.post("/agentic/explain", json=request(), headers=HEADERS)
    assert response.status_code == 200 and response.json()["success"], response.text
    assert response.json()["output"]["where"] == ["M1"]
    assert "999" not in flow[3].call_args.args[0]


async def test_new_mode_cannot_fall_back_to_browser_evidence_when_denied(api, flow):
    response = await api.post("/agentic/explain", json=request())
    assert response.status_code == 401
    flow[3].assert_not_called()


async def test_legacy_explain_without_run_keeps_existing_route_contract(api, flow, monkeypatch):
    old = {"question": "hello", "tenant_id": "tenant-a", "plant_id": "line-a"}
    legacy = AsyncMock(return_value={"success": True, "output": {"what_happened": "legacy"}})
    monkeypatch.setattr(flow[0], "handle_explain_request", legacy)
    response = await api.post("/agentic/explain", json=old)
    assert response.status_code == 200 and response.json()["output"]["what_happened"] == "legacy"
    assert "telemetry_packet" not in legacy.call_args.kwargs
    flow[2].assert_not_called()


@pytest.fixture
async def monolith(flow, monkeypatch):
    import dotenv
    import importlib
    monkeypatch.setattr(dotenv, "load_dotenv", lambda *a, **kw: False)
    monkeypatch.setenv("PYTHON_DOTENV_DISABLED", "1")
    module = importlib.import_module("backend.app.main")
    monkeypatch.setattr(module, "agentic_service", flow[0])
    monkeypatch.setattr(module, "WS_A_ENABLE_LEGACY_AI_ROUTES", True)
    # No lifespan startup/environment load, actual app and route validation.
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=module.app), base_url="http://test") as client:
        yield client, module


async def test_direct_backend_entry_preserves_source_metadata(monolith):
    response = await monolith[0].post("/api/agentic/explain", json=request(), headers=HEADERS)
    assert response.status_code == 200 and response.json()["success"], response.text
    assert response.json()["source_evidence"]["context"]["run_id"] == "run-a"
    assert response.json()["correlation_id"] == response.json()["job_id"]


async def test_direct_backend_split_service_guard_still_applies(monolith, flow, monkeypatch):
    monkeypatch.setattr(monolith[1], "WS_A_ENABLE_LEGACY_AI_ROUTES", False)
    response = await monolith[0].post("/api/agentic/explain", json=request(), headers=HEADERS)
    assert response.status_code == 404
    flow[2].assert_not_called()


async def test_shared_helper_keeps_concurrent_identity_and_context_request_scoped():
    from backend.app.rag.saved_telemetry import SavedTelemetryHelper
    calls = []

    async def upstream(request):
        body = json.loads(request.content)["context"]
        calls.append((body["tenant_id"], request.headers["authorization"]))
        await asyncio.sleep(0)
        result = packet()
        result["context"] = body
        result["items"][0]["id"] = body["tenant_id"] + "-series"
        return httpx.Response(200, json=result)

    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
        helper = SavedTelemetryHelper(client=client)
        a, b = await asyncio.gather(
            helper.call(context=CONTEXT, identity_headers={"Authorization": "Bearer synthetic-a"}),
            helper.call(context={**CONTEXT, "tenant_id": "tenant-b", "vcpps_id": "line-b", "run_id": "run-b"},
                        identity_headers={"Authorization": "Bearer synthetic-b"}),
        )
    assert a.context.tenant_id == "tenant-a" and b.context.tenant_id == "tenant-b"
    assert set(calls) == {("tenant-a", "Bearer synthetic-a"), ("tenant-b", "Bearer synthetic-b")}
    assert "synthetic-a" not in a.model_dump_json() and "synthetic-b" not in b.model_dump_json()

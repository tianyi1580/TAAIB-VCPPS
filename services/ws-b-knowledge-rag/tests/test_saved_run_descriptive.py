"""Saved D artifacts, provenance modes, selected models, and scope failures through SavedRunDescriptiveAdapter."""
import json
from pathlib import Path
import sys

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from workbench_bindings.descriptive import SavedRunDescriptiveAdapter
from taaib_workbench.domain.models import ActorContext, ContextSpine

CONTEXT = ContextSpine(tenant_id="tenant-a", vcpps_id="line-01", run_id="run-1")
SAVED = {
    "tenant": "tenant-a",
    "vcpps": "line-01",
    "run_id": "run-1",
    "goals": ["reduce_defects"],
    "stream": "silver",
    "horizon": "24h",
    "sku_mode": "all",
    "sku_values": [],
    "selected_descriptive_models": ["anomaly_detection"],
}
ARTIFACT = {
    "status": "available",
    "provenance_mode": "rule_based_heuristic",
    "regime_segmentation": {"current_regime": "degraded"},
    "feature_importance": {"pressure": 0.7},
    "policy_candidates": [{"policy_id": "policy-a"}],
    "selected_policy": {"policy_id": "policy-a"},
}


@pytest.mark.parametrize("capability", ["describe_behavior", "diagnose_deviation", "rank_constraints", "evaluate_alternatives"])
@pytest.mark.parametrize("mode", ["ok", "wrong-run", "partial", "pipeline-unavailable", "missing-model", "missing-artifact"])
async def test_d_evidence_is_persisted_selected_and_scoped(capability, mode):
    calls = []

    def host(req):
        calls.append(req)
        if req.url.path.startswith("/internal/"):
            return httpx.Response(200, json=SAVED)
        if req.url.path == "/api/dashboard":
            assert req.url.params["evidenceOnly"] == "true"
            assert req.url.params["skuMode"] == "all" and req.url.params["skuValues"] == ""
            assert req.url.params["selectedDescriptiveModels"] == "anomaly_detection"
            return httpx.Response(
                200,
                json={
                    "zoneStatus": [{"severity": "high", "zoneName": "Mixing"}],
                    "insight": {"summary": "Anomaly detected in Mixing."},
                    "meta": {
                        "run_compute_partial": mode == "partial",
                        "model_execution_status": {"anomaly_detection": "executed"},
                        "evidence_saved_at": "2026-11-01T00:00:00Z",
                        "grasp_rl_artifacts": ARTIFACT,
                    },
                },
            )
        if mode == "pipeline-unavailable":
            return httpx.Response(404)
        return httpx.Response(
            200,
            json={
                "tenant": "tenant-a",
                "vcpps": "line-01",
                "run_id": "wrong" if mode == "wrong-run" else "run-1",
                "updated_at": "2026-11-01T00:00:00Z",
                "gold": {
                    "grasp_rl_artifacts": {"status": "unavailable"} if mode == "missing-artifact" else ARTIFACT,
                    "live_anomaly_model": {
                        "status": "model_unavailable" if mode == "missing-model" else "ok",
                        "provenance_mode": "validated_model_artifact",
                    },
                },
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as client:
        adapter = SavedRunDescriptiveAdapter(client)
        evidence, trace = await adapter.invoke(
            capability=capability,
            context=CONTEXT,
            actor=ActorContext(user_id="user"),
            parameters={"runId": "attacker-run"},
            correlation_id="corr-1",
        )
    if (
        mode in {"wrong-run", "partial"}
        or (mode == "missing-model" and capability == "describe_behavior")
        or (mode == "missing-artifact" and capability in {"rank_constraints", "evaluate_alternatives"})
        or (mode == "pipeline-unavailable" and capability == "describe_behavior")
    ):
        assert evidence == []
    else:
        assert evidence
        assert evidence[0].context.run_id == "run-1"
        assert evidence[0].freshness_class.value == "cached"
        assert evidence[0].observed_at.year == 2026
        assert "attacker-run" not in json.dumps(evidence[0].model_dump(mode="json"))
        assert "forecasting" not in evidence[0].structured_data
        assert "provenance_modes" in evidence[0].structured_data


async def test_missing_saved_run_is_not_replaced_by_latest():
    def host(_req):
        raise AssertionError("No upstream request without saved run")

    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as client:
        ev, trace = await SavedRunDescriptiveAdapter(client).invoke(
            capability="describe_behavior",
            context=ContextSpine(tenant_id="tenant-a", vcpps_id="line-01"),
            actor=ActorContext(user_id="user"),
            parameters={},
            correlation_id="c",
        )
    assert not ev and trace.status == "unavailable"


async def test_stale_saved_run_attribution_and_strict_reject_mode():
    def host(req):
        if req.url.path.startswith("/internal/"):
            return httpx.Response(200, json=SAVED)
        if req.url.path == "/api/dashboard":
            return httpx.Response(
                200,
                json={
                    "zoneStatus": [{"severity": "high", "zoneName": "Mixing"}],
                    "insight": {"summary": "Anomaly detected in Mixing."},
                    "meta": {
                        "run_compute_partial": False,
                        "model_execution_status": {"anomaly_detection": "executed"},
                        "evidence_saved_at": "2025-01-01T00:00:00Z",
                        "grasp_rl_artifacts": ARTIFACT,
                    },
                },
            )
        return httpx.Response(
            200,
            json={
                "tenant": "tenant-a",
                "vcpps": "line-01",
                "run_id": "run-1",
                "updated_at": "2025-01-01T00:00:00Z",
                "gold": {
                    "grasp_rl_artifacts": ARTIFACT,
                    "live_anomaly_model": {
                        "status": "ok",
                        "provenance_mode": "validated_model_artifact",
                    },
                },
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as client:
        # Default mode attributes staleness honestly in structured_data and summary without hiding historical runs.
        adapter = SavedRunDescriptiveAdapter(client, freshness_limit_seconds=3600, reject_stale=False)
        ev, trace = await adapter.invoke(
            capability="describe_behavior",
            context=CONTEXT,
            actor=ActorContext(user_id="user"),
            parameters={},
            correlation_id="corr-stale-attr",
        )
        assert len(ev) == 1
        assert trace.status == "success"
        assert ev[0].structured_data["freshness_status"] == "stale"
        assert ev[0].structured_data["freshness_limit_seconds"] == 3600
        assert "stale saved run" in ev[0].summary

        # Strict mode rejects stale saved runs with explicit D_SAVED_RUN_STALE error code.
        strict_adapter = SavedRunDescriptiveAdapter(client, freshness_limit_seconds=3600, reject_stale=True)
        ev_strict, trace_strict = await strict_adapter.invoke(
            capability="describe_behavior",
            context=CONTEXT,
            actor=ActorContext(user_id="user"),
            parameters={},
            correlation_id="corr-stale-reject",
        )
        assert ev_strict == []
        assert trace_strict.status == "unavailable"
        assert trace_strict.error_code == "D_SAVED_RUN_STALE"

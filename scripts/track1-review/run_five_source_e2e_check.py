#!/usr/bin/env python3
"""End-to-end HTTP verification of representative five-source matrix queries (QA-3 / D-01 / DG-02).

Starts real ws-b, ws-c, and ws-d FastAPI subprocesses against a synthetic host stand-in (ws-a +
embeddings + Qdrant + fake LLM) with saved-run T and saved-run D artifacts on line-01 (run-synth-01).
Verifies Q001 (A+R), Q006 (A+T), Q008 (A+T+D), Q093 (A+T+D+R), Q010 (A+T+D+E withheld on E),
and Q099 (A+T+D+R+E withheld on PLANT_AUTHORITY_NOT_BOUND + E) with 0 LLM calls on refusals.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import importlib.util
import json
from pathlib import Path
import re
import shutil
import tempfile
import threading
import urllib.request

from fastapi import FastAPI, Header, HTTPException, Query, Request
import uvicorn

REPO = Path(__file__).resolve().parents[2]
import sys
sys.path.insert(0, str(REPO / "services/five-source-workbench/src"))

from taaib_workbench.regression.matrix import load_question_matrix

# Reuse corpus builder, port allocator, and subprocess launcher from workbench-answer-check/run.py
_SPEC = importlib.util.spec_from_file_location(
    "wb_answer_check", REPO / "scripts/workbench-answer-check/run.py"
)
_WB = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_WB)

CANONICAL_IDS = ("Q001", "Q006", "Q008", "Q093", "Q010", "Q099")
RUN_ID = "run-synth-01"


def build_multi_source_host_app(
    llm_calls: list[str], start: datetime, now: datetime
) -> tuple[FastAPI, dict[str, str]]:
    app = _WB.host_app()

    run_context = {
        "run_id": RUN_ID,
        "tenant": "tenant-a",
        "vcpps": "line-01",
        "stream": "stream-01",
        "horizon": "shift",
        "goals": ["throughput", "quality"],
        "sku_mode": "single",
        "sku": "SKU-AMBER-01",
        "sku_values": ["SKU-AMBER-01"],
        "selected_descriptive_models": ["anomaly_detection", "forecasting"],
        "run_compute_status": "completed",
        "time_window": {"start_utc": start.isoformat(), "end_utc": now.isoformat()},
    }

    telemetry_packet = {
        "context": {
            "tenant_id": "tenant-a",
            "vcpps_id": "line-01",
            "run_id": RUN_ID,
            "time_window": {"start": start.isoformat(), "end": now.isoformat()},
        },
        "source": "timescale",
        "source_ref": "sensor_telemetry",
        "status": "returned",
        "truncated": False,
        "freshness_limit_seconds": 300,
        "scope": {"machine_ids": ["P1M1"], "skus": ["SKU-AMBER-01"]},
        "items": [
            {
                "id": "series-temp-p1m1",
                "signal_id": "temperature_c",
                "signal_type": "sensor",
                "process_area_id": "P1",
                "machine_id": "P1M1",
                "points": 24,
                "min": 41.2,
                "max": 48.6,
                "mean": 44.5,
                # Production telemetry has no approved engineering-unit mapping.
                "unit": None,
                "first_observed_at": start.isoformat(),
                "observed_at": now.isoformat(),
            }
        ],
    }

    descriptive_dashboard = {
        "kpis": [
            {"id": "throughput", "label": "Throughput", "value": 132.0, "unit": "u/h", "status": "normal", "sourceMode": "measured", "deltaLabel": ""},
            {"id": "quality-yield", "label": "Quality Yield", "value": 0.0, "unit": "%", "status": "neutral", "sourceMode": "unavailable", "deltaLabel": "Not on the vCPPS document"},
        ],
        "zoneStatus": [
            {"id": "P1M1", "name": "Carton Sealer P1M1", "anomalyScore": 0.68, "healthScore": 0.79, "status": "warning"}
        ],
        "insight": {
            "headline": "Elevated sealing temperature variance on Carton Sealer P1M1.",
            "summary": "Anomaly model detected elevated thermal variance on P1M1; forecast projects slight throughput dip.",
            "recommendations": ["Inspect sealing jaw thermocouple and verify startup/fault SOP."],
            "confidence": 0.84,
            "evidenceUsed": ["P1M1.temperature_c"],
            "modelUsed": "LIVE_INFLUX_IF",
            "policyProfile": "balanced",
            "dqi": 0.91,
        },
        "forecast": {
            "points": [],
            "summary": "Throughput projected to dip from 132.0 to 124.5 u/h over next shift.",
            "avgActual": 132.0,
            "avgPredicted": 124.5,
            "avgResidual": -1.8,
            "trend": "decreasing",
            "horizon": "shift",
            "provenanceMode": "runtime_trained_baseline",
            "provenanceLabel": "Runtime-trained baseline (unvalidated)",
        },
        "meta": {
            "run_compute_status": "completed",
            "scope_validation_status": "ok",
            "evidence_saved_at": now.isoformat(),
            "model_execution_status": {"anomaly_detection": "executed", "forecasting": "executed"},
            "forecast_provenance_mode": "runtime_trained_baseline",
            "anomaly_provenance_mode": "validated_model_artifact",
            "grasp_rl_provenance_mode": "rule_based_heuristic",
            "grasp_rl_artifacts": {
                "status": "unavailable",
                "provenance_mode": "rule_based_heuristic",
                "missing_inputs": ["quality_yield"],
                "regime_segmentation": {"current_regime": "unavailable"},
                "policy_candidates": [],
                "selected_policy": None,
            },
        },
    }

    descriptive_pipeline = {
        "tenant": "tenant-a",
        "vcpps": "line-01",
        "run_id": RUN_ID,
        "updated_at": now.isoformat(),
        "gold": {
            "live_anomaly_model": {"status": "ok", "provenance_mode": "validated_model_artifact"},
            "live_forecast_model": {
                "status": "ok",
                "provenanceMode": "runtime_trained_baseline",
                "provenance_mode": "runtime_trained_baseline",
            },
            "grasp_rl_artifacts": descriptive_dashboard["meta"]["grasp_rl_artifacts"],
        },
    }

    # Override /v1/chat/completions to cite all released evidence items across A/T/D/R
    app.router.routes = [r for r in app.router.routes if getattr(r, "path", None) != "/v1/chat/completions"]

    @app.post("/v1/chat/completions")
    async def multi_source_llm(request: Request):
        prompt = (await request.json())["messages"][-1]["content"]
        llm_calls.append(prompt)
        numbered = re.findall(r"^\[(\d+)\] \(([A-Z]),", prompt, flags=re.M)
        if not numbered:
            return {"result": "No evidence."}
        by_source: dict[str, str] = {}
        for idx, src in numbered:
            by_source.setdefault(src, idx)
        citations = " ".join(f"[{idx}]" for idx in by_source.values())
        return {
            "result": (
                f"Amber Carton Line (line-01) root-cause and state synthesis across {', '.join(sorted(by_source))}: "
                f"saved telemetry and descriptive anomaly/forecast models (runtime-trained baseline; GRASP heuristic unavailable due to missing KPI) "
                f"align with the line operating manual {citations}."
            )
        }

    @app.post("/api/telemetry-evidence")
    async def telemetry_evidence(request: Request, authorization: str = Header(default="")):
        tenant = authorization.removeprefix("Bearer ")
        body = await request.json()
        ctx = body.get("context") or {}
        if tenant != "tenant-a" or ctx.get("tenant_id") != "tenant-a" or ctx.get("vcpps_id") != "line-01":
            raise HTTPException(403, "CONTEXT_UNAUTHORIZED")
        if ctx.get("run_id") != RUN_ID:
            raise HTTPException(404, "RUN_NOT_FOUND")
        return {**telemetry_packet, "context": {**telemetry_packet["context"], **ctx}}

    @app.get("/internal/workbench/runs/{run_id}/context")
    def workbench_run_context(run_id: str, authorization: str = Header(default="")):
        tenant = authorization.removeprefix("Bearer ")
        if tenant != "tenant-a":
            raise HTTPException(401, "IDENTITY_UNAUTHORIZED")
        if run_id != RUN_ID:
            raise HTTPException(404, "RUN_NOT_FOUND")
        return run_context

    @app.get("/api/dashboard")
    def dashboard(
        runId: str = Query(default=""),
        evidenceOnly: bool = Query(default=False),
        authorization: str = Header(default=""),
    ):
        tenant = authorization.removeprefix("Bearer ")
        if tenant != "tenant-a":
            raise HTTPException(401, "IDENTITY_UNAUTHORIZED")
        if not evidenceOnly or runId != RUN_ID:
            raise HTTPException(422, "Saved evidence requires runId and evidenceOnly=true")
        return descriptive_dashboard

    @app.get("/api/run-pipeline")
    def run_pipeline(runId: str = Query(default=""), authorization: str = Header(default="")):
        tenant = authorization.removeprefix("Bearer ")
        if tenant != "tenant-a":
            raise HTTPException(401, "IDENTITY_UNAUTHORIZED")
        if runId != RUN_ID:
            raise HTTPException(404, "RUN_NOT_FOUND")
        return descriptive_pipeline

    return app, {"start": start.isoformat(), "end": now.isoformat()}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=REPO / "regression-output/five-source-e2e")
    args = parser.parse_args()

    # Build synthetic corpus first (which populates _WB.points), then add root-cause manual card for Q093
    corpus = _WB.build_corpus()
    line01_doc = next(
        d for d in corpus["documents"] if d["tenant_id"] == "tenant-a" and d["vcpps_id"] == "line-01"
    )
    extra_card = {
        "_id": "card-root-cause-line01",
        "doc_id": line01_doc["_id"],
        "chunk_index": 99,
        "tenant_id": "tenant-a",
        "vcpps_id": "line-01",
        "aas_shell_id": "urn:taaib:aas:line-01",
        "submodel_kind": "handover_documentation",
        "id_short": "OperatingManual",
        "doc_type": "OperatingManual",
        "doc_title": "Amber Carton Line Operating Manual",
        "doc_version": "1.0",
        "filename": line01_doc["filename"],
        "text": (
            "Root-cause investigation sources used for a root-cause question on Amber Carton Line: "
            "combine plant asset hierarchy (A), saved telemetry trends (T), saved descriptive anomaly "
            "and forecast outputs (D), and approved operating manual fault procedures (R)."
        ),
        "heading_path": ["Fault Diagnosis", "Root-Cause Sources"],
        "element_types": ["NarrativeText"],
        "locations": [{"page": 4, "bbox": [36.0, 120.0, 540.0, 220.0]}],
        "token_count": 42,
        "status": "active",
        "approval_status": "approved",
        "embedding_model": "bge-small-en-v1.5",
    }
    corpus["cards"].append(extra_card)
    _WB.points.append({"id": extra_card["_id"], "vector": _WB.embed(extra_card["text"]), "payload": extra_card})

    llm_calls: list[str] = []
    now_dt = datetime.now(timezone.utc) - timedelta(seconds=10)
    start_dt = now_dt - timedelta(hours=1)
    host_app_instance, run_window = build_multi_source_host_app(llm_calls, start_dt, now_dt)
    server = uvicorn.Server(
        uvicorn.Config(host_app_instance, host="127.0.0.1", port=_WB.HOST, log_level="warning")
    )
    host_thread = threading.Thread(target=server.run, daemon=True)
    host_thread.start()
    _WB.wait_ready(f"http://127.0.0.1:{_WB.HOST}/health")

    matrix_by_id = {row.id: row for row in load_question_matrix()}
    context = {
        "tenant_id": "tenant-a",
        "vcpps_id": "line-01",
        "run_id": RUN_ID,
        "time_window": run_window,
    }

    args.out.mkdir(parents=True, exist_ok=True)
    results = []
    with tempfile.TemporaryDirectory() as tmp:
        workdir = Path(tmp)
        processes, logs = _WB.start_services(workdir, corpus, real_llm=False, real_stores=False)
        try:
            for qid in CANONICAL_IDS:
                row = matrix_by_id[qid]
                before = len(llm_calls)
                resp = _WB.ask(row.question, context)
                selected = sorted(
                    d["source"] for d in resp.get("plan", {}).get("decisions", []) if d.get("selected")
                )
                expected = sorted(s.value for s in row.expected_set)
                evidence_sources = sorted({e["source"] for e in resp.get("evidence", [])})
                d_items = [e for e in resp.get("evidence", []) if e.get("source") == "D"]
                d_provenance = (
                    (d_items[0].get("structured_data") or {}).get("provenance_modes") if d_items else None
                )
                gaps = sorted({g["code"] for g in resp.get("gaps", [])})
                outcome = (resp.get("answer") or {}).get("outcome")
                calls_used = len(llm_calls) - before
                results.append(
                    {
                        "id": qid,
                        "question": row.question,
                        "expected_sources": expected,
                        "selected_sources": selected,
                        "evidence_sources": evidence_sources,
                        "outcome": outcome,
                        "llm_calls": calls_used,
                        "gap_codes": gaps,
                        "d_provenance_modes": d_provenance,
                        "cited_count": len((resp.get("answer") or {}).get("cited_evidence_ids") or []),
                        "correlation_id": resp.get("correlation_id"),
                    }
                )
        finally:
            for proc in processes:
                proc.terminate()
            for proc in processes:
                proc.wait(timeout=15)
            for log in logs:
                log.close()

    by_id = {r["id"]: r for r in results}
    checks = {
        "all_source_plans_match_matrix": all(r["selected_sources"] == r["expected_sources"] for r in results),
        "Q001_answered_AR": by_id["Q001"]["outcome"] == "answered" and by_id["Q001"]["evidence_sources"] == ["A", "R"],
        "Q006_answered_AT": by_id["Q006"]["outcome"] == "answered" and by_id["Q006"]["evidence_sources"] == ["A", "T"],
        "Q008_answered_ATD_with_provenance": (
            by_id["Q008"]["outcome"] == "answered"
            and by_id["Q008"]["evidence_sources"] == ["A", "D", "T"]
            and by_id["Q008"]["d_provenance_modes"] == {
                "anomaly_detection": "validated_model_artifact",
                "forecasting": "runtime_trained_baseline",
            }
        ),
        "Q093_answered_ATDR_with_provenance": (
            by_id["Q093"]["outcome"] == "answered"
            and by_id["Q093"]["evidence_sources"] == ["A", "D", "R", "T"]
            and by_id["Q093"]["d_provenance_modes"] == {
                "anomaly_detection": "validated_model_artifact",
                "forecasting": "runtime_trained_baseline",
            }
        ),
        "Q010_withheld_only_on_unbound_E_zero_llm": (
            by_id["Q010"]["outcome"] == "no_evidence"
            and by_id["Q010"]["llm_calls"] == 0
            and by_id["Q010"]["evidence_sources"] == ["A", "D", "T"]
            and "SOURCE_UNAVAILABLE" in by_id["Q010"]["gap_codes"]
        ),
        "Q099_withheld_authority_and_E_zero_llm": (
            by_id["Q099"]["outcome"] == "no_evidence"
            and by_id["Q099"]["llm_calls"] == 0
            and "PLANT_AUTHORITY_NOT_BOUND" in by_id["Q099"]["gap_codes"]
        ),
    }

    server.should_exit = True
    host_thread.join(timeout=3)
    payload = {"passed": all(checks.values()), "checks": checks, "results": results}
    (args.out / "five-source-e2e.json").write_text(json.dumps(payload, indent=2) + "\n")
    print(json.dumps(payload, indent=2))
    return 0 if payload["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

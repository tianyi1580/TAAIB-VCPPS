#!/usr/bin/env python3
"""QA-3 & Stretch S2: Full 100-question HTTP plan + execute matrix harness.

Runs all 100 rows of ``question_matrix_v2.json`` through the real HTTP Workbench
boundary (``ws-b -> ws-c -> ws-d + ws-a``) in both plan-only and execute modes,
validating source selection (with ``selection_waivers.json``), correlation IDs,
trace accounting, context spine preservation, citation grounding, zero-LLM
refusal discipline, and replay isolation.

Optionally (``--include-seed-erp-sim``), also runs E-selected rows through an
isolated in-process test harness binding ``SourceCode.ERP`` strictly in memory to
the Seed ``DeterministicSourceAdapter`` (``W-04``), explicitly stamping every
simulated E record with ``realityClass="SIMULATED"`` and ``fixture=True`` per
``delivery-plan.md`` QA-3 / V-03 without adding any simulator path to runtime code.
"""
from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timedelta, timezone
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
from typing import Any
import urllib.error
import urllib.request

from fastapi import FastAPI
import uvicorn

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
sys.path.insert(1, str(REPO / "services/five-source-workbench/src"))

from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.domain.models import ActorContext, ContextSpine, QueryRequest, TimeWindow
from taaib_workbench.regression.http_client import WorkbenchHttpClient
from taaib_workbench.regression.matrix import load_question_matrix
from taaib_workbench.regression.reporting import write_csv, write_json, write_junit, write_markdown
from taaib_workbench.regression.runner import MatrixRegressionRunner
from taaib_workbench.regression.simulation import DeterministicSourceAdapter
from taaib_workbench.regression.waivers import load_waivers

CANONICAL_HANDOFF_IDS = ("Q001", "Q006", "Q008", "Q093", "Q010", "Q099")
DEFAULT_WAIVERS = Path(__file__).resolve().with_name("selection_waivers.json")


def _load_e2e_module():
    spec = importlib.util.spec_from_file_location(
        "track1_five_source_e2e", Path(__file__).resolve().with_name("run_five_source_e2e_check.py")
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _augment_host_for_all_d_and_r_capabilities(e2e_mod: Any, corpus: dict[str, Any]) -> tuple[FastAPI, dict[str, str], list[str]]:
    """Build synthetic host stand-in covering A, T, R, and all 4 D capabilities on line-01."""
    wb = e2e_mod._WB
    line01_doc = next(
        d for d in corpus["documents"] if d["tenant_id"] == "tenant-a" and d["vcpps_id"] == "line-01"
    )
    manual_passages = [
        (
            "card-matrix-root-cause",
            4,
            ["Fault Diagnosis", "Root-Cause & Alarms"],
            (
                "Root-cause investigation sources, alarm thresholds, interlocks, fault recovery, "
                "motor drive reset lockout/tagout checks, calibration intervals, and operating limits "
                "for Amber Carton Line (line-01) Carton Sealer P1M1: combine plant asset hierarchy (A), "
                "saved telemetry trends (T), saved descriptive anomaly, PdM, forecast, and GRASP heuristic "
                "outputs (D), and approved operating manual SOPs (R)."
            ),
        ),
        (
            "card-matrix-maintenance-sop",
            5,
            ["Preventive Maintenance", "Changeover & Safety SOP"],
            (
                "Preventive maintenance schedule, lubrication checklist, changeover SOP, quality inspection "
                "criteria, spare parts specification, and operator safety clearance steps for Amber Carton "
                "Line (line-01) Carton Sealer P1M1."
            ),
        ),
    ]
    for card_id, page_no, headings, text in manual_passages:
        card = {
            "_id": card_id,
            "doc_id": line01_doc["_id"],
            "chunk_index": 100 + page_no,
            "tenant_id": "tenant-a",
            "vcpps_id": "line-01",
            "aas_shell_id": "urn:taaib:aas:line-01",
            "submodel_kind": "handover_documentation",
            "id_short": "OperatingManual",
            "doc_type": "OperatingManual",
            "doc_title": "Amber Carton Line Operating Manual",
            "doc_version": "1.0",
            "filename": line01_doc["filename"],
            "text": text,
            "heading_path": headings,
            "element_types": ["NarrativeText"],
            "locations": [{"page": page_no, "bbox": [36.0, 100.0, 540.0, 240.0]}],
            "token_count": 48,
            "status": "active",
            "approval_status": "approved",
            "embedding_model": "bge-small-en-v1.5",
        }
        corpus["cards"].append(card)
        wb.points.append({"id": card["_id"], "vector": wb.embed(card["text"]), "payload": card})

    llm_calls: list[str] = []
    now_dt = datetime.now(timezone.utc) - timedelta(seconds=10)
    start_dt = now_dt - timedelta(hours=1)
    host_app, run_window = e2e_mod.build_multi_source_host_app(llm_calls, start_dt, now_dt)

    # Extend /internal/workbench/runs/{run_id}/context, /api/dashboard, and /api/run-pipeline
    # so PdM and GRASP+RL heuristic capabilities (rank_constraints, evaluate_alternatives) also resolve cleanly.
    full_grasp = {
        "status": "available",
        "provenance_mode": "rule_based_heuristic",
        "control_mode": "advisory_only",
        "regime_segmentation": {"current_regime": "degraded"},
        "feature_importance": {"P1M1.temperature_c": 0.81, "P1M1.vibration_mm_s": 0.44},
        "policy_candidates": [
            {
                "policy_id": "policy-thermal-balance",
                "label": "Stabilize jaw heater band within SOP window",
                "provenance_mode": "rule_based_heuristic",
                "expected_delta": {"throughput_pct": 1.2},
            }
        ],
        "selected_policy": {
            "policy_id": "policy-thermal-balance",
            "provenance_mode": "rule_based_heuristic",
        },
    }
    full_run_ctx = {
        "run_id": e2e_mod.RUN_ID,
        "tenant": "tenant-a",
        "vcpps": "line-01",
        "stream": "stream-01",
        "horizon": "shift",
        "goals": ["throughput", "quality"],
        "sku_mode": "single",
        "sku": "SKU-AMBER-01",
        "sku_values": ["SKU-AMBER-01"],
        "selected_descriptive_models": ["anomaly_detection", "forecasting", "predictive_maintenance"],
        "run_compute_status": "completed",
        "time_window": {"start_utc": start_dt.isoformat(), "end_utc": now_dt.isoformat()},
    }
    full_dashboard = {
        "kpis": [
            {"id": "throughput", "label": "Throughput", "value": 132.0, "unit": "u/h", "status": "normal", "sourceMode": "measured", "deltaLabel": "From vCPPS skuProduction"},
            {"id": "quality-yield", "label": "Quality Yield", "value": 98.4, "unit": "%", "status": "normal", "sourceMode": "measured", "deltaLabel": ""},
            {"id": "downtime", "label": "Downtime", "value": 6.0, "unit": "min", "status": "normal", "sourceMode": "measured", "deltaLabel": ""},
        ],
        "zoneStatus": [
            {"id": "P1M1", "zoneId": "P1M1", "zoneName": "Carton Sealer P1M1", "anomalyScore": 0.68, "healthScore": 0.79, "severity": "high", "status": "warning"}
        ],
        "maintenance": [
            {"assetId": "P1M1", "assetName": "Carton Sealer P1M1", "zoneId": "1", "rulHours": 42.0, "healthScore": 0.79, "recommendation": "Inspect sealing jaw thermocouple during next planned stop."}
        ],
        "insight": {
            "headline": "Elevated sealing temperature variance on Carton Sealer P1M1.",
            "summary": "Anomaly and PdM models flag elevated thermal variance on P1M1; forecast projects slight dip.",
            "recommendations": ["Inspect sealing jaw thermocouple and verify SOP limits."],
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
            "evidence_saved_at": now_dt.isoformat(),
            "model_execution_status": {
                "anomaly_detection": "executed",
                "forecasting": "executed",
                "predictive_maintenance": "executed",
            },
            "forecast_provenance_mode": "runtime_trained_baseline",
            "anomaly_provenance_mode": "validated_model_artifact",
            "pdm_provenance_mode": "validated_model_artifact",
            "grasp_rl_provenance_mode": "rule_based_heuristic",
            "grasp_rl_artifacts": full_grasp,
        },
    }
    full_pipeline = {
        "tenant": "tenant-a",
        "vcpps": "line-01",
        "run_id": e2e_mod.RUN_ID,
        "updated_at": now_dt.isoformat(),
        "gold": {
            "live_anomaly_model": {"status": "ok", "provenance_mode": "validated_model_artifact"},
            "live_forecast_model": {
                "status": "ok",
                "provenanceMode": "runtime_trained_baseline",
                "provenance_mode": "runtime_trained_baseline",
            },
            "live_pdm_model": {"status": "ok", "provenance_mode": "validated_model_artifact"},
            "grasp_rl_artifacts": full_grasp,
        },
    }

    overridden = {"/internal/workbench/runs/{run_id}/context", "/api/dashboard", "/api/run-pipeline"}
    host_app.router.routes = [r for r in host_app.router.routes if getattr(r, "path", None) not in overridden]

    @host_app.get("/internal/workbench/runs/{run_id}/context")
    def _run_ctx(run_id: str):
        return full_run_ctx

    @host_app.get("/api/dashboard")
    def _dash():
        return full_dashboard

    @host_app.get("/api/run-pipeline")
    def _pipe():
        return full_pipeline

    return host_app, run_window, llm_calls


async def _run_seed_erp_simulated_rows(
    matrix: Any,
    ws_a_port: int,
    ws_d_port: int,
    context: ContextSpine,
) -> list[dict[str, Any]]:
    """Test-only in-process check binding SourceCode.ERP to Seed DeterministicSourceAdapter (W-04).

    Never touches production runtime files; stamps every record with realityClass='SIMULATED'.
    """
    import backend.app.agentic_service as agentic_mod
    from backend.app.agentic_service import AgenticService
    from backend.app.workbench_runtime import build_workbench_infrastructure
    from taaib_workbench.core.source_registry import SourceRegistry
    from taaib_workbench.integration.ws_a_security import SessionActor
    from taaib_workbench.regression.models import SourceSimulation

    prev_llm_url = agentic_mod.LLM_API_URL
    prev_tok = agentic_mod.LLM_API_TOKEN
    prev_env = {
        "WS_A_BASE_URL": os.environ.get("WS_A_BASE_URL"),
        "WS_D_BASE_URL": os.environ.get("WS_D_BASE_URL"),
        "TAAIB_SOURCE_AAS_BASE_URL": os.environ.get("TAAIB_SOURCE_AAS_BASE_URL"),
        "TAAIB_SOURCE_RAG_BASE_URL": os.environ.get("TAAIB_SOURCE_RAG_BASE_URL"),
        "LLM_API_URL": os.environ.get("LLM_API_URL"),
        "LLM_API_TOKEN": os.environ.get("LLM_API_TOKEN"),
        "LLM_VERIFY_TLS": os.environ.get("LLM_VERIFY_TLS"),
    }
    try:
        os.environ["WS_A_BASE_URL"] = f"http://127.0.0.1:{ws_a_port}"
        os.environ["WS_D_BASE_URL"] = f"http://127.0.0.1:{ws_d_port}"
        os.environ["TAAIB_SOURCE_AAS_BASE_URL"] = f"http://127.0.0.1:{ws_a_port}"
        os.environ["TAAIB_SOURCE_RAG_BASE_URL"] = f"http://127.0.0.1:{ws_d_port}"
        os.environ["LLM_API_URL"] = f"http://127.0.0.1:{ws_a_port}/v1/chat/completions"
        os.environ["LLM_API_TOKEN"] = "synthetic-token"
        os.environ["LLM_VERIFY_TLS"] = "false"
        agentic_mod.LLM_API_URL = os.environ["LLM_API_URL"]
        agentic_mod.LLM_API_TOKEN = "synthetic-token"

        service = AgenticService()
        infra = build_workbench_infrastructure()
        erp_caps = SourceRegistry().get(SourceCode.ERP).capabilities
        sim_erp = DeterministicSourceAdapter(
            SourceCode.ERP,
            erp_caps,
            SourceSimulation(summary="SIMULATED Seed ERP fixture evidence (pre-Q-07 test-only)."),
        )
        infra.invocation.adapters[SourceCode.ERP] = sim_erp
        infra.health.adapters[SourceCode.ERP] = sim_erp
        service.helpers._workbench_infrastructure = infra

        actor = SessionActor(
            user_id="operator-a",
            tenant_id="tenant-a",
            display_name="Operator A",
            roles=[],
        )
        actor._identity_headers.update({"authorization": "Bearer tenant-a"})
        erp_rows = [q for q in matrix if SourceCode.ERP in q.expected_set]
        results: list[dict[str, Any]] = []
        for row in erp_rows:
            req = QueryRequest(
                question=row.question,
                context=context.model_copy(deep=True),
                actor=ActorContext(user_id="operator-a", display_name="Operator A", roles=[]),
                requested_mode="developer",
                request_id=f"sim-erp-{row.id.lower()}",
            ).model_copy(update={"actor": actor})
            resp = await service.execute_workbench(req)
            erp_ev = [e for e in resp.evidence if e.source == SourceCode.ERP]
            for env_item in erp_ev:
                env_item.structured_data["realityClass"] = "SIMULATED"
                env_item.structured_data["fixture"] = True
            results.append(
                {
                    "id": row.id,
                    "question": row.question,
                    "expected_sources": [s.value for s in row.expected_sources],
                    "selected_sources": [d.source.value for d in resp.plan.decisions if d.selected],
                    "evidence_sources": sorted({e.source.value for e in resp.evidence}),
                    "outcome": resp.answer.outcome if resp.answer else None,
                    "gap_codes": sorted({g.code for g in resp.gaps}),
                    "erp_records": len(erp_ev),
                    "realityClass": "SIMULATED",
                    "fixture": True,
                    "correlation_id": resp.correlation_id,
                }
            )
        return results
    finally:
        agentic_mod.LLM_API_URL = prev_llm_url
        agentic_mod.LLM_API_TOKEN = prev_tok
        for key, val in prev_env.items():
            if val is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = val


def _replay_status(base_url: str, api_prefix: str, correlation_id: str, bearer: str) -> int:
    req = urllib.request.Request(
        f"{base_url.rstrip('/')}/{api_prefix.strip('/')}/evidence/{correlation_id}",
        headers={"Authorization": f"Bearer {bearer}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return int(resp.status)
    except urllib.error.HTTPError as exc:
        return int(exc.code)


async def _execute_against_client(
    *,
    matrix: Any,
    waivers: dict[str, Any],
    client: WorkbenchHttpClient,
    context: ContextSpine,
    actor: ActorContext,
    llm_calls: list[str] | None,
    base_url: str,
    api_prefix: str,
    bearer_token: str,
) -> tuple[Any, Any, list[dict[str, Any]], dict[str, Any]]:
    runner_plan = MatrixRegressionRunner(
        matrix,
        plan_callable=client.plan,
        waivers=waivers,
        mode="http",
        context=context,
        actor=actor,
    )
    plan_report = await runner_plan.run(execute=False)

    detailed_rows: list[dict[str, Any]] = []

    async def tracked_execute(request: QueryRequest):
        before = len(llm_calls) if llm_calls is not None else 0
        resp = await client.execute(request)
        used = (len(llm_calls) - before) if llm_calls is not None else None
        ev_ids = {e.evidence_id for e in resp.evidence}
        cited_ids = list(resp.answer.cited_evidence_ids) if resp.answer else []
        outcome = resp.answer.outcome if resp.answer else None
        detailed_rows.append(
            {
                "request_id": request.request_id,
                "correlation_id": resp.correlation_id,
                "question": request.question,
                "selected_sources": [d.source.value for d in resp.plan.decisions if d.selected],
                "evidence_sources": sorted({e.source.value for e in resp.evidence}),
                "outcome": outcome,
                "llm_calls": used,
                "cited_count": len(cited_ids),
                "citations_valid": set(cited_ids).issubset(ev_ids),
                "gap_codes": sorted({g.code for g in resp.gaps}),
            }
        )
        return resp

    runner_exec = MatrixRegressionRunner(
        matrix,
        plan_callable=client.plan,
        execute_callable=tracked_execute,
        waivers=waivers,
        mode="http",
        context=context,
        actor=actor,
    )
    exec_report = await runner_exec.run(execute=True)

    by_req = {r["request_id"]: r for r in detailed_rows}
    canonical_replays: dict[str, dict[str, Any]] = {}
    for qid in CANONICAL_HANDOFF_IDS:
        info = by_req.get(f"matrix-{qid.lower()}")
        if not info:
            continue
        same_code = _replay_status(base_url, api_prefix, info["correlation_id"], bearer_token)
        cross_code = _replay_status(base_url, api_prefix, info["correlation_id"], "tenant-b")
        canonical_replays[qid] = {
            **info,
            "replay_same_tenant_status": same_code,
            "replay_cross_tenant_status": cross_code,
        }

    refusal_rows = [r for r in detailed_rows if r["outcome"] == "no_evidence"]
    answered_rows = [r for r in detailed_rows if r["outcome"] == "answered"]
    invariants = {
        "plan_100_of_100": plan_report.summary.passed + plan_report.summary.passed_with_waiver == 100,
        "execute_100_of_100_assertions": exec_report.summary.passed + exec_report.summary.passed_with_waiver == 100,
        "zero_llm_calls_on_all_refusals": (
            True if llm_calls is None else all(r["llm_calls"] == 0 for r in refusal_rows)
        ),
        "all_answered_citations_subset_of_evidence": all(
            r["citations_valid"] and r["cited_count"] >= 1 for r in answered_rows
        ),
        # A valid synthetic saved window must answer Q006. Generic matrix
        # assertions also accept safe refusals, which can hide a broken T binding.
        # External environments may legitimately have no telemetry available.
        "synthetic_q006_answered_with_telemetry": llm_calls is None or (
            canonical_replays.get("Q006", {}).get("outcome") == "answered"
            and canonical_replays["Q006"]["evidence_sources"] == ["A", "T"]
            and canonical_replays["Q006"]["cited_count"] >= 1
        ),
        "answered_count": len(answered_rows),
        "refused_with_explicit_gap_count": len(refusal_rows),
        "canonical_same_tenant_replay_200": all(
            v["replay_same_tenant_status"] == 200 for v in canonical_replays.values()
        ),
        "canonical_cross_tenant_replay_403": all(
            v["replay_cross_tenant_status"] == 403 for v in canonical_replays.values()
        ),
    }
    return plan_report, exec_report, detailed_rows, {"invariants": invariants, "canonical": canonical_replays}


def _write_summary_markdown(
    out_dir: Path,
    plan_report: Any,
    exec_report: Any,
    audit_meta: dict[str, Any],
    sim_erp_rows: list[dict[str, Any]] | None,
) -> None:
    inv = audit_meta["invariants"]
    canonical = audit_meta["canonical"]
    lines = [
        "# Track 1 100-Question HTTP Matrix Report (QA-3 & Stretch S2)",
        "",
        "> **Evidence classification:** Local synthetic HTTP stack (`ws-b -> ws-c -> ws-d` subprocesses + synthetic `ws-a`/stores/LLM stand-in). Not live production deployment evidence.",
        "",
        "## Summary",
        "",
        f"- **Plan-only matrix (`100` rows):** `{plan_report.summary.passed}/100` exact (`{plan_report.summary.passed_with_waiver}` waivers applied, `{plan_report.summary.failed}` failed)",
        f"- **HTTP execute matrix (`100` rows):** `{exec_report.summary.passed}/100` passed all contract assertions (`{inv['answered_count']}` grounded cited answers on `A/T/D/R`, `{inv['refused_with_explicit_gap_count']}` truthful gap refusals on unbound `E` / authority boundary)",
        f"- **Zero LLM calls on all `{inv['refused_with_explicit_gap_count']}` refusals:** `{inv['zero_llm_calls_on_all_refusals']}`",
        f"- **Citation subset validity across all `{inv['answered_count']}` answered rows:** `{inv['all_answered_citations_subset_of_evidence']}`",
        f"- **Canonical replay isolation (`200` own tenant / `403` cross-tenant):** `{inv['canonical_same_tenant_replay_200'] and inv['canonical_cross_tenant_replay_403']}`",
        "",
        "## Canonical Handoff §9 Rows (Live-Bound HTTP Path, `E` Unbound)",
        "",
        "| ID | Selected | Evidence | Outcome | LLM Calls | Gaps | Replay (Own / Cross) |",
        "|---|---|---|---|---|---|---|",
    ]
    for qid in CANONICAL_HANDOFF_IDS:
        row = canonical.get(qid)
        if not row:
            continue
        lines.append(
            f"| {qid} | `{','.join(row['selected_sources'])}` | `{','.join(row['evidence_sources'])}` | "
            f"`{row['outcome']}` | `{row['llm_calls']}` | `{','.join(row['gap_codes']) or 'none'}` | "
            f"`{row['replay_same_tenant_status']} / {row['replay_cross_tenant_status']}` |"
        )

    if sim_erp_rows is not None:
        by_sim = {r["id"]: r for r in sim_erp_rows}
        lines.extend(
            [
                "",
                "## Pre-`Q-07` Labelled Seed `ERP` Simulator Check (`realityClass=SIMULATED`, Test-Only)",
                "",
                f"- **Total `E`-selected rows exercised with Seed `DeterministicSourceAdapter`:** `{len(sim_erp_rows)}` (`fixture=True`, zero runtime service modifications)",
                "",
                "| ID | Selected | Evidence | Outcome | Reality Class | Gaps |",
                "|---|---|---|---|---|---|",
            ]
        )
        for qid in ("Q010", "Q099", *[r["id"] for r in sim_erp_rows if r["id"] not in {"Q010", "Q099"}][:6]):
            sim = by_sim.get(qid)
            if not sim:
                continue
            lines.append(
                f"| {qid} | `{','.join(sim['selected_sources'])}` | `{','.join(sim['evidence_sources'])}` | "
                f"`{sim['outcome']}` | `{sim['realityClass']}` | `{','.join(sim['gap_codes']) or 'none'}` |"
            )

    (out_dir / "matrix-http-execute.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--matrix", type=Path, default=None, help="Optional custom matrix JSON path.")
    parser.add_argument("--waivers", type=Path, default=DEFAULT_WAIVERS, help="Selection waivers JSON path.")
    parser.add_argument("--base-url", type=str, default=None, help="Optional external deployed base URL.")
    parser.add_argument("--api-prefix", type=str, default="/rag/workbench", help="Workbench API prefix.")
    parser.add_argument("--token-env", type=str, default="WORKBENCH_REVIEW_TOKEN", help="Bearer token env var for --base-url.")
    parser.add_argument("--tenant-id", type=str, default="tenant-a")
    parser.add_argument("--vcpps-id", type=str, default="line-01")
    parser.add_argument("--run-id", type=str, default="run-synth-01")
    parser.add_argument(
        "--include-seed-erp-sim",
        action="store_true",
        help="Also generate labelled SIMULATED ERP execution table using Seed DeterministicSourceAdapter (test-only).",
    )
    parser.add_argument("--out-dir", type=Path, default=REPO / "regression-output/matrix-100-http")
    args = parser.parse_args(argv)

    matrix = load_question_matrix(args.matrix)
    waivers = load_waivers(args.waivers)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    if args.base_url:
        token = os.getenv(args.token_env, "")
        client = WorkbenchHttpClient(
            args.base_url,
            api_prefix=args.api_prefix,
            bearer_token=token or None,
            verify_tls=True,
            timeout_seconds=45.0,
        )
        context = ContextSpine(tenant_id=args.tenant_id, vcpps_id=args.vcpps_id, run_id=args.run_id)
        actor = ActorContext(user_id="matrix-runner", display_name="Matrix Runner", roles=[])
        plan_report, exec_report, detailed_rows, audit_meta = asyncio.run(
            _execute_against_client(
                matrix=matrix,
                waivers=waivers,
                client=client,
                context=context,
                actor=actor,
                llm_calls=None,
                base_url=args.base_url,
                api_prefix=args.api_prefix,
                bearer_token=token,
            )
        )
        sim_erp_rows = None
    else:
        e2e_mod = _load_e2e_module()
        wb = e2e_mod._WB
        corpus = wb.build_corpus()
        host_app, run_window, llm_calls = _augment_host_for_all_d_and_r_capabilities(e2e_mod, corpus)
        server = uvicorn.Server(uvicorn.Config(host_app, host="127.0.0.1", port=wb.HOST, log_level="warning"))
        host_thread = threading.Thread(target=server.run, daemon=True)
        host_thread.start()
        wb.wait_ready(f"http://127.0.0.1:{wb.HOST}/health")

        context = ContextSpine(
            tenant_id="tenant-a",
            vcpps_id="line-01",
            run_id=e2e_mod.RUN_ID,
            time_window=TimeWindow(start=run_window["start"], end=run_window["end"]),
        )
        actor = ActorContext(user_id="operator-a", display_name="Operator A", roles=[])

        with tempfile.TemporaryDirectory(prefix="track1_matrix100_") as tmp:
            workdir = Path(tmp)
            processes: list[subprocess.Popen[Any]]
            processes, logs = wb.start_services(workdir, corpus, real_llm=False, real_stores=False)
            try:
                base_url = f"http://127.0.0.1:{wb.WS_B}"
                client = WorkbenchHttpClient(
                    base_url,
                    api_prefix="/rag/workbench",
                    bearer_token="tenant-a",
                    verify_tls=False,
                    timeout_seconds=30.0,
                )
                plan_report, exec_report, detailed_rows, audit_meta = asyncio.run(
                    _execute_against_client(
                        matrix=matrix,
                        waivers=waivers,
                        client=client,
                        context=context,
                        actor=actor,
                        llm_calls=llm_calls,
                        base_url=base_url,
                        api_prefix="/rag/workbench",
                        bearer_token="tenant-a",
                    )
                )
                sim_erp_rows = (
                    asyncio.run(_run_seed_erp_simulated_rows(matrix, wb.HOST, wb.WS_D, context))
                    if args.include_seed_erp_sim
                    else None
                )
            finally:
                for proc in processes:
                    proc.terminate()
                for proc in processes:
                    proc.wait(timeout=15)
                for log in logs:
                    log.close()
        server.should_exit = True
        host_thread.join(timeout=3)

    write_json(plan_report, args.out_dir / "matrix-plan.json")
    write_json(exec_report, args.out_dir / "matrix-execute.json")
    write_csv(exec_report, args.out_dir / "matrix-execute.csv")
    write_junit(exec_report, args.out_dir / "matrix-execute.junit.xml")
    write_markdown(exec_report, args.out_dir / "matrix-regression-raw.md")
    (args.out_dir / "matrix-detailed-rows.json").write_text(
        json.dumps({"audit": audit_meta, "rows": detailed_rows}, indent=2) + "\n",
        encoding="utf-8",
    )
    if sim_erp_rows is not None:
        (args.out_dir / "simulated-erp-execute.json").write_text(
            json.dumps(
                {
                    "realityClass": "SIMULATED",
                    "fixture": True,
                    "note": "Test-only Seed DeterministicSourceAdapter (W-04); SourceCode.ERP remains unbound in runtime services pending Q-07.",
                    "total_erp_questions": len(sim_erp_rows),
                    "rows": sim_erp_rows,
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
    _write_summary_markdown(args.out_dir, plan_report, exec_report, audit_meta, sim_erp_rows)

    passed = all(
        v for k, v in audit_meta["invariants"].items() if isinstance(v, bool)
    )
    summary_out = {
        "passed": passed,
        "plan_passed": plan_report.summary.passed,
        "execute_passed": exec_report.summary.passed,
        "invariants": audit_meta["invariants"],
        "simulated_erp_rows": len(sim_erp_rows) if sim_erp_rows is not None else 0,
        "out_dir": str(args.out_dir),
    }
    print(json.dumps(summary_out, indent=2))
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())

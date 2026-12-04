#!/usr/bin/env python3
"""Verify Tianyi's Sprint 3 & Kickoff p.80 (#1, #3, #4, #8) readiness gates.

Exercises and packages deterministic local verification evidence strictly within
Tianyi's owned workstreams and already-completed baselines:
  - Criterion #1 & DEP-01: /health release_version parity across ws-a, ws-b, ws-c
    + /rag/workbench/status + CP05 §9 production startup fail-fast switch checks.
  - Criterion #3 & Completed U-04 / Source A: /api/plant-hierarchy/v2 payload
    hierarchy + "Name (ID)" catalog formatting + AASNormalizer context/hierarchy citations.
  - Criterion #4 & DG-01/DG-02/D-01/DG-03 + S6 KPI: vcpps_sku skuProduction
    throughput KPI derivation, GRASP+RL truthful unavailability vs rule_based_heuristic,
    SavedRunDescriptiveAdapter fresh vs stale attribution, and DG-03 offline trainer +
    15/15 MIG-15/MIG-16 sparse/empty/multi-scope contract checks.
  - Criterion #8 & W-05 / W-01: 12/12 offline legacy golden responses + 0 UNKNOWN
    declared component licenses.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from typing import Any

from fastapi.testclient import TestClient

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
sys.path.insert(1, str(REPO / "backend"))
sys.path.insert(2, str(REPO / "services/five-source-workbench/src"))
os.environ["PYTHON_DOTENV_DISABLED"] = "1"


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def check_criterion_1_and_dep01() -> dict[str, Any]:
    release_tag = "0.3.0-sprint3-rc1"
    prev_a = os.environ.get("TAAIB_RELEASE_VERSION")
    prev_b = os.environ.get("TAAIB_WORKBENCH_RELEASE_VERSION")
    try:
        os.environ["TAAIB_RELEASE_VERSION"] = release_tag
        os.environ["TAAIB_WORKBENCH_RELEASE_VERSION"] = release_tag

        from backend.app import main as ws_a_main

        wb_pkg = importlib.util.spec_from_file_location(
            "workbench_bindings",
            REPO / "services/ws-b-knowledge-rag/workbench_bindings/__init__.py",
            submodule_search_locations=[str(REPO / "services/ws-b-knowledge-rag/workbench_bindings")],
        )
        workbench_bindings = importlib.util.module_from_spec(wb_pkg)
        sys.modules["workbench_bindings"] = workbench_bindings
        wb_pkg.loader.exec_module(workbench_bindings)

        _load_module("documents", REPO / "services/ws-b-knowledge-rag/documents.py")
        ws_b_mod = _load_module("gate_ws_b_app", REPO / "services/ws-b-knowledge-rag/app.py")
        ws_c_mod = _load_module("gate_ws_c_app", REPO / "services/ws-c-agentic-orchestration/app.py")

        with TestClient(ws_a_main.app) as ca, TestClient(ws_b_mod.app) as cb, TestClient(ws_c_mod.app) as cc:
            ha = ca.get("/health").json()
            hb = cb.get("/health").json()
            hc = cc.get("/health").json()
            wb_status = cb.get("/rag/workbench/status").json()

        # Verify CP05 §9 production startup switch enforcement
        blocked_switches: list[str] = []
        for switch in workbench_bindings.REQUIRED_PRODUCTION_SWITCHES:
            env_map = {
                "TAAIB_WORKBENCH_ENVIRONMENT": "production",
                **{k: "true" for k in workbench_bindings.REQUIRED_PRODUCTION_SWITCHES},
                switch: "false",
            }
            try:
                workbench_bindings.assert_production_security_switches(env_map)
            except RuntimeError:
                blocked_switches.append(switch)

        dead_identity_removed = not (
            REPO / "services/ws-b-knowledge-rag/workbench_bindings/identity.py"
        ).exists()
        passed = (
            ha.get("release_version") == release_tag
            and hb.get("release_version") == release_tag
            and hc.get("release_version") == release_tag
            and wb_status.get("release_version") == release_tag
            and set(blocked_switches) == set(workbench_bindings.REQUIRED_PRODUCTION_SWITCHES)
            and dead_identity_removed
        )
        return {
            "passed": passed,
            "release_tag_tested": release_tag,
            "ws_a_health_release": ha.get("release_version"),
            "ws_b_health_release": hb.get("release_version"),
            "ws_c_health_release": hc.get("release_version"),
            "workbench_status_release": wb_status.get("release_version"),
            "cp05_switches_enforced": blocked_switches,
            "dead_identity_fallback_removed": dead_identity_removed,
        }
    finally:
        if prev_a is None:
            os.environ.pop("TAAIB_RELEASE_VERSION", None)
        else:
            os.environ["TAAIB_RELEASE_VERSION"] = prev_a
        if prev_b is None:
            os.environ.pop("TAAIB_WORKBENCH_RELEASE_VERSION", None)
        else:
            os.environ["TAAIB_WORKBENCH_RELEASE_VERSION"] = prev_b


def check_criterion_3_hierarchy_and_u04() -> dict[str, Any]:
    from backend.app.asset_labels import asset_display_label
    from backend.app.services import build_operator_plant_hierarchy_v2_from_payload
    from taaib_workbench.domain.models import ContextSpine
    from taaib_workbench.normalization.sources import AASNormalizer

    vcpps_doc = {
        "companyId": "tenant-a",
        "vcppsId": "line-01",
        "activeSku": "SKU1",
        "data": {
            "processAreas": {
                "SKU1": [
                    {
                        "id": "P1",
                        "name": "Packaging",
                        "machineries": [
                            {
                                "id": "M1",
                                "name": "Carton Sealer",
                                "sensors": [{"id": "S1", "name": "Jaw Temperature"}],
                                "actuators": [{"id": "A1", "name": "Heater Relay"}],
                            }
                        ],
                    }
                ]
            }
        },
    }
    tree = build_operator_plant_hierarchy_v2_from_payload(
        payload=vcpps_doc,
        requested_tenant="tenant-a",
        requested_vcpps="line-01",
        requested_sku="SKU1",
        resolved_sku="SKU1",
        storage_backend="mongodb",
    )
    tree_json = tree.model_dump(mode="json") if hasattr(tree, "model_dump") else dict(tree)
    areas = tree_json.get("processAreas") or tree_json.get("process_areas") or []
    first_machine = areas[0]["machines"][0] if areas and areas[0].get("machines") else {}
    label_check = asset_display_label("Carton Sealer", "M1")

    aas_ev = AASNormalizer().normalize(
        payload={
            "source": "live",
            "process_areas": [
                {
                    "id": "P1",
                    "label": "Packaging (P1)",
                    "status": "ready",
                    "machines": [{"id": "M1", "label": label_check, "sensor_count": 1, "actuator_count": 1}],
                }
            ],
        },
        capability="resolve_asset",
        context=ContextSpine(tenant_id="tenant-a", vcpps_id="line-01"),
        correlation_id="corr-c3",
        source_ref="ws-a",
    )
    machine_display = str(first_machine.get("name") or first_machine.get("label") or "")
    passed = (
        label_check == "Carton Sealer (M1)"
        and "Carton Sealer (M1)" in machine_display
        and len(aas_ev) == 1
        and "Carton Sealer (M1)" in aas_ev[0].summary
    )
    return {
        "passed": passed,
        "formatted_label": label_check,
        "hierarchy_machine_label": machine_display,
        "aas_summary": aas_ev[0].summary if aas_ev else "",
    }


def check_criterion_4_d_grasp_and_sku_kpi() -> dict[str, Any]:
    from backend.app.run_compute import _build_grasp_rl_artifacts
    from backend.app.vcpps_sku import (
        aggregate_vcpps_states_throughput,
        build_empty_window_kpi_cards,
        document_throughput_cards,
        format_kpi_window_label,
        sku_production_window_units,
    )
    from scripts.train_descriptive_models import _build_synthetic_frames, run_training_pipeline
    import pandas as pd
    import warnings
    from sklearn.exceptions import ConvergenceWarning

    units_4h = sku_production_window_units(
        {"SKU1": {"dailyTarget": 2400}, "SKU2": {"dailyVolume": 1200}},
        ["SKU1"],
        window_seconds=4 * 3600,
    )
    cards = document_throughput_cards(units_4h)
    by_kpi = {c["id"]: c for c in cards}

    states_agg = aggregate_vcpps_states_throughput(
        {
            "sensorStates": {
                "P1": {
                    "M1": {
                        "produced_units": {
                            "history": [
                                {"timestamp": "2026-12-02T20:00:00Z", "value": 100},
                                {"timestamp": "2026-12-02T21:00:00Z", "value": 260},
                                {"timestamp": "2026-12-02T22:00:00Z", "value": 40},
                            ]
                        }
                    }
                }
            }
        },
        start_ts="2026-12-02T20:00:00Z",
        end_ts="2026-12-02T22:00:00Z",
        window_seconds=7200.0,
        process_area_ids=["P1"],
        machine_ids=["M1"],
    )
    empty_cards = build_empty_window_kpi_cards(
        window_label=format_kpi_window_label("2026-12-02T20:00:00Z", "2026-12-02T22:00:00Z", 7200.0),
    )
    empty_by_kpi = {c["id"]: c for c in empty_cards}

    telemetry_df = pd.DataFrame(
        {
            "time": pd.to_datetime(["2026-11-01T00:00:00Z", "2026-11-01T00:15:00Z"], utc=True),
            "pa": ["P1", "P1"],
            "machine": ["M1", "M1"],
            "sensor": ["S1", "S1"],
            "value": [44.0, 45.0],
        }
    )
    grasp_unavail = _build_grasp_rl_artifacts(
        run_id="run-gate4",
        tenant="tenant-a",
        vcpps="line-01",
        stream="stream-1",
        sku_values=["SKU1"],
        frame=telemetry_df,
        silver_long_df=pd.DataFrame(),
        zone_cards=[],
        kpi_proxy={"throughput": 400.0, "quality_yield": 0.0, "downtime_minutes": 0.0, "oee": 0.0},
        maintenance_items=[],
        production_kpis=cards,
    )

    gold_df, silver_df = _build_synthetic_frames(rows=56)
    with tempfile.TemporaryDirectory(prefix="gate4_dg03_") as tmp, warnings.catch_warnings():
        warnings.simplefilter("error", ConvergenceWarning)
        manifest = run_training_pipeline(
            gold_df=gold_df,
            silver_long_df=silver_df,
            output_dir=Path(tmp),
            verify_contracts=True,
        )
        canonical_pkls_exist = all(
            (Path(tmp) / sub / "trained_model.pkl").exists() and (Path(tmp) / sub / "scaler.pkl").exists()
            for sub in ("anomaly", "pdm", "forecast")
        )

    passed = (
        units_4h == 400.0
        and by_kpi["throughput"]["sourceMode"] == "measured"
        and by_kpi["throughput"]["value"] == 400.0
        and states_agg["signal_status"] == "ok"
        and states_agg["throughput_units_per_hour"] == 100.0
        and states_agg["counter_resets"] == 1
        and empty_by_kpi["throughput"]["sourceMode"] == "no_data"
        and by_kpi["quality-yield"]["sourceMode"] == "unavailable"
        and grasp_unavail["status"] == "unavailable"
        and grasp_unavail["policy_candidates"] == []
        and manifest["provenance_mode"] == "validated_model_artifact"
        and canonical_pkls_exist
        and manifest["mig15_mig16_contract_checks"]["passed"] is True
        and manifest["mig15_mig16_contract_checks"]["checked_cases"] == 15
    )
    return {
        "passed": passed,
        "sku_production_4h_units": units_4h,
        "vcpps_states_units_per_hour": states_agg["throughput_units_per_hour"],
        "empty_window_throughput_mode": empty_by_kpi["throughput"]["sourceMode"],
        "throughput_card_source_mode": by_kpi["throughput"]["sourceMode"],
        "non_document_kpi_source_mode": by_kpi["quality-yield"]["sourceMode"],
        "grasp_when_kpis_missing": grasp_unavail["status"],
        "dg03_validated_models": {
            k: v["score_status"] for k, v in manifest["models"].items()
        },
        "mig15_mig16_contract_cases_passed": manifest["mig15_mig16_contract_checks"]["checked_cases"],
    }


def check_criterion_8_non_regression_and_licenses() -> dict[str, Any]:
    reg = subprocess.run(
        [sys.executable, str(REPO / "scripts/track1-regression/run.py")],
        cwd=REPO,
        capture_output=True,
        text=True,
        check=False,
    )
    lic_mod = _load_module("gate_lic_inv", REPO / "scripts/track1-review/inventory_licenses.py")
    rows = lic_mod.inventory()
    unknown = [r for r in rows if r[5] == "UNKNOWN"]
    passed = reg.returncode == 0 and len(unknown) == 0
    return {
        "passed": passed,
        "w05_golden_exit_code": reg.returncode,
        "w05_golden_output": reg.stdout.strip(),
        "declared_components_checked": len(rows),
        "unknown_license_count": len(unknown),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, default=REPO / "regression-output/tianyi-gates")
    args = parser.parse_args(argv)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    report = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "evidence_classification": "local_synthetic_and_offline_contract_verification",
        "gates": {
            "criterion_1_and_dep01_startup": check_criterion_1_and_dep01(),
            "criterion_3_hierarchy_and_u04_names": check_criterion_3_hierarchy_and_u04(),
            "criterion_4_d_grasp_dg03_and_sku_kpi": check_criterion_4_d_grasp_and_sku_kpi(),
            "criterion_8_w05_goldens_and_w01_licenses": check_criterion_8_non_regression_and_licenses(),
        },
    }
    report["passed"] = all(g["passed"] for g in report["gates"].values())

    (args.out_dir / "tianyi-sprint3-gates.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8"
    )
    md_lines = [
        "# Tianyi Sprint 3 & Kickoff p.80 (`#1, #3, #4, #8`) Gate Verification",
        "",
        f"- **Generated (UTC):** `{report['generated_at_utc']}`",
        f"- **Overall Status:** `{'PASS' if report['passed'] else 'FAIL'}`",
        "",
        "| Gate | Status | Key Proof |",
        "|---|---|---|",
        f"| **#1 & DEP-01** (`/health` release parity + `CP05 §9` fail-fast) | `{'PASS' if report['gates']['criterion_1_and_dep01_startup']['passed'] else 'FAIL'}` | `ws-a`/`ws-b`/`ws-c`/`status` match `{report['gates']['criterion_1_and_dep01_startup']['release_tag_tested']}`; 3 `CP05 §9` switches enforced; dead `identity.py` removed |",
        f"| **#3 & U-04** (Hierarchy payload + friendly catalog names) | `{'PASS' if report['gates']['criterion_3_hierarchy_and_u04_names']['passed'] else 'FAIL'}` | `{report['gates']['criterion_3_hierarchy_and_u04_names']['formatted_label']}` in `/api/plant-hierarchy/v2` builder & Source `A` `resolve_asset` |",
        f"| **#4 & DG-01/02/03 + S6** (`D+GRASP`, `MIG-15/16` & `skuProduction` KPI) | `{'PASS' if report['gates']['criterion_4_d_grasp_dg03_and_sku_kpi']['passed'] else 'FAIL'}` | `skuProduction` 4h = `{report['gates']['criterion_4_d_grasp_dg03_and_sku_kpi']['sku_production_4h_units']}` (`measured`); missing KPI -> GRASP `unavailable`; `15/15` `MIG-15/16` model contracts passed |",
        f"| **#8 & W-05 / W-01** (`12/12` legacy goldens + `0` `UNKNOWN` licenses) | `{'PASS' if report['gates']['criterion_8_w05_goldens_and_w01_licenses']['passed'] else 'FAIL'}` | `{report['gates']['criterion_8_w05_goldens_and_w01_licenses']['w05_golden_output']}`; `{report['gates']['criterion_8_w05_goldens_and_w01_licenses']['declared_components_checked']}` components (`0` `UNKNOWN`) |",
    ]
    (args.out_dir / "tianyi-sprint3-gates.md").write_text("\n".join(md_lines) + "\n", encoding="utf-8")
    print(json.dumps({"passed": report["passed"], "gates": {k: v["passed"] for k, v in report["gates"].items()}}, indent=2))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

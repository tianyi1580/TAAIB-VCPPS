#!/usr/bin/env python3
from __future__ import annotations

import argparse
import asyncio
import os
from pathlib import Path

from taaib_workbench.regression.http_client import WorkbenchHttpClient
from taaib_workbench.regression.matrix import load_question_matrix
from taaib_workbench.regression.reporting import write_csv, write_json, write_junit, write_markdown
from taaib_workbench.regression.runner import MatrixRegressionRunner
from taaib_workbench.regression.scenarios import standard_scenarios
from taaib_workbench.regression.simulation import build_simulated_services
from taaib_workbench.regression.waivers import load_waivers
from taaib_workbench.services.execution import WorkbenchExecutionService


def execution_service(services) -> WorkbenchExecutionService:
    return WorkbenchExecutionService(
        settings=services.settings,
        health=services.health_service(),
        invocation=services.invocation_manager(),
        source_policy=services.policy_service(),
        sufficiency=services.sufficiency_service(),
        audit_store=services.audit_store,
        director=services.director,
        buckets=services.buckets,
        booster=services.booster,
        enforcement=services.enforcement,
        answer_composer=services.answer_composer,
    )


async def async_main(args) -> int:
    matrix = load_question_matrix(args.matrix)
    waivers = load_waivers(args.waivers)
    if args.mode == "fixture":
        scenario = standard_scenarios()[args.scenario]
        services = build_simulated_services(matrix, scenario)
        service = execution_service(services)
        runner = MatrixRegressionRunner(
            matrix,
            plan_callable=service.plan,
            execute_callable=service.execute,
            waivers=waivers,
            mode="fixture",
            scenario=args.scenario,
        )
    else:
        if not args.base_url:
            raise SystemExit("--base-url is required in http mode")
        token = os.getenv(args.token_env) if args.token_env else None
        client = WorkbenchHttpClient(
            args.base_url,
            api_prefix=args.api_prefix,
            bearer_token=token,
            verify_tls=not args.insecure,
        )
        runner = MatrixRegressionRunner(
            matrix,
            plan_callable=client.plan,
            execute_callable=client.execute,
            waivers=waivers,
            mode="http",
            scenario=None,
        )

    report = await runner.run(execute=args.execute, case_ids=args.case or None)
    out = Path(args.out_dir)
    stem = f"matrix-{args.mode}-{'execute' if args.execute else 'plan'}"
    paths = [
        write_json(report, out / f"{stem}.json"),
        write_csv(report, out / f"{stem}.csv"),
        write_markdown(report, out / f"{stem}.md"),
        write_junit(report, out / f"{stem}.junit.xml"),
    ]
    s = report.summary
    print(f"matrix={matrix.metadata.deck_version} total={s.total} pass={s.passed} waived={s.passed_with_waiver} fail={s.failed} errors={s.errors}")
    for path in paths:
        print(path)
    return 0 if (s.failed == 0 and s.errors == 0) else 2


def main() -> None:
    ap = argparse.ArgumentParser(description="Run the Version 2 Five-Source Workbench question matrix.")
    ap.add_argument("--mode", choices=["fixture", "http"], default="fixture")
    ap.add_argument("--matrix", default=None, help="Optional matrix JSON override")
    ap.add_argument("--execute", action="store_true", help="Execute selected source adapters; default is plan-only")
    ap.add_argument("--scenario", choices=sorted(standard_scenarios()), default="healthy")
    ap.add_argument("--case", action="append", help="Run one case ID; repeat for multiple cases")
    ap.add_argument("--waivers", default=None, help="Documented source-selection waiver JSON")
    ap.add_argument("--out-dir", default="regression-output")
    ap.add_argument("--base-url", default=None, help="Existing deployed Intelligence Layer base URL for http mode")
    ap.add_argument("--api-prefix", default="/api/intelligence")
    ap.add_argument("--token-env", default=None, help="Environment variable containing a bearer token; never pass tokens on the command line")
    ap.add_argument("--insecure", action="store_true", help="Disable TLS verification only in an explicitly controlled development environment")
    args = ap.parse_args()
    raise SystemExit(asyncio.run(async_main(args)))


if __name__ == "__main__":
    main()

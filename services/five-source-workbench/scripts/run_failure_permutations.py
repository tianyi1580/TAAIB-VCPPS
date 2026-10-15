#!/usr/bin/env python3
from __future__ import annotations

import argparse
import asyncio
from pathlib import Path

from taaib_workbench.regression.failure_runner import FailurePermutationRunner, load_failure_expectations
from taaib_workbench.regression.matrix import load_question_matrix
from taaib_workbench.regression.reporting import write_json, write_junit, write_markdown


async def async_main(args) -> int:
    matrix = load_question_matrix(args.matrix)
    expectations = load_failure_expectations(args.scenarios)
    report = await FailurePermutationRunner(matrix).run(expectations)
    out = Path(args.out_dir)
    paths = [
        write_json(report, out / "failure-permutations.json"),
        write_markdown(report, out / "failure-permutations.md"),
        write_junit(report, out / "failure-permutations.junit.xml"),
    ]
    s = report.summary
    print(f"failure-permutations total={s.total} pass={s.passed} fail={s.failed} errors={s.errors}")
    for path in paths:
        print(path)
    return 0 if s.failed == 0 and s.errors == 0 else 2


def main() -> None:
    package_default = Path(__file__).resolve().parents[1] / "src" / "taaib_workbench" / "regression" / "data" / "failure_scenarios_v1.json"
    ap = argparse.ArgumentParser(description="Exercise deterministic unavailable/no-data/error/stale/blocked/redaction permutations.")
    ap.add_argument("--matrix", default=None)
    ap.add_argument("--scenarios", default=str(package_default))
    ap.add_argument("--out-dir", default="regression-output")
    args = ap.parse_args()
    raise SystemExit(asyncio.run(async_main(args)))


if __name__ == "__main__":
    main()

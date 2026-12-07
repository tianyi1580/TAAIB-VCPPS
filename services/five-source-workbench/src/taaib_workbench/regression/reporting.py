from __future__ import annotations

import csv
import json
from pathlib import Path
from xml.etree.ElementTree import Element, SubElement, ElementTree

from .models import RegressionReport


def write_json(report: RegressionReport, path: str | Path) -> Path:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(report.model_dump_json(indent=2), encoding="utf-8")
    return target


def write_csv(report: RegressionReport, path: str | Path) -> Path:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["case_id", "category", "persona", "status", "expected_sources", "actual_sources", "elapsed_ms", "error"])
        for row in report.results:
            writer.writerow([
                row.case_id,
                row.category,
                row.persona,
                row.status,
                "+".join(s.value for s in row.expected_sources),
                "+".join(s.value for s in row.actual_sources),
                row.elapsed_ms,
                row.error or "",
            ])
    return target


def write_markdown(report: RegressionReport, path: str | Path) -> Path:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    s = report.summary
    lines = [
        "# Five-Source Workbench Regression Report",
        "",
        f"- Mode: `{report.mode}`",
        f"- Matrix: `{report.matrix_deck_version}`",
        f"- Scenario: `{report.scenario or 'n/a'}`",
        f"- Total: **{s.total}**",
        f"- Passed: **{s.passed}**",
        f"- Passed with waiver: **{s.passed_with_waiver}**",
        f"- Failed: **{s.failed}**",
        f"- Errors: **{s.errors}**",
        "",
        "| Case | Category | Status | Expected | Actual |",
        "|---|---|---:|---|---|",
    ]
    for row in report.results:
        lines.append(
            f"| {row.case_id} | {row.category} | {row.status} | "
            f"{'+'.join(s.value for s in row.expected_sources)} | { '+'.join(s.value for s in row.actual_sources)} |"
        )
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return target


def write_junit(report: RegressionReport, path: str | Path) -> Path:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    root = Element("testsuite", {
        "name": "taaib-five-source-matrix",
        "tests": str(report.summary.total),
        "failures": str(report.summary.failed),
        "errors": str(report.summary.errors),
    })
    for row in report.results:
        case = SubElement(root, "testcase", {
            "classname": f"matrix.{row.category.replace(' ', '_')}",
            "name": row.case_id,
            "time": f"{(row.elapsed_ms or 0) / 1000.0:.3f}",
        })
        if row.status == "FAIL":
            failure = SubElement(case, "failure", {"message": "source selection/assertion failure"})
            failure.text = "\n".join(a.message for a in row.assertions if not a.passed)
        elif row.status == "ERROR":
            err = SubElement(case, "error", {"message": row.error or "runner error"})
            err.text = row.error or "runner error"
        if row.status == "PASS_WITH_WAIVER":
            out = SubElement(case, "system-out")
            out.text = f"Documented waiver: {row.waiver_rationale}"
    ElementTree(root).write(target, encoding="utf-8", xml_declaration=True)
    return target

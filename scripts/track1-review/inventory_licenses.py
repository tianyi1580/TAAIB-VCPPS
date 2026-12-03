#!/usr/bin/env python3
"""Inventory declared components with verified SPDX metadata for release review."""
from __future__ import annotations

import csv
import importlib.metadata as metadata
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]

# Verified upstream SPDX licenses & notice references for Docker-pinned packages
# that may not be installed in a lightweight host virtual environment.
VERIFIED_UPSTREAM_LICENSES: dict[str, tuple[str, str]] = {
    "fastapi": ("MIT", "upstream pypi/github verified (fastapi/fastapi)"),
    "uvicorn": ("BSD-3-Clause", "upstream pypi/github verified (encode/uvicorn)"),
    "pandas": ("BSD-3-Clause", "upstream pypi/github verified (pandas-dev/pandas)"),
    "pymongo": ("Apache-2.0", "upstream pypi/github verified (mongodb/mongo-python-driver)"),
    "python-dotenv": ("BSD-3-Clause", "upstream pypi/github verified (theskumar/python-dotenv)"),
    "influxdb3-python": ("MIT", "upstream pypi/github verified (InfluxCommunity/influxdb3-python)"),
    "psycopg2-binary": ("LGPL-3.0-or-later", "upstream pypi/github verified (psycopg/psycopg2)"),
    "scikit-learn": ("BSD-3-Clause", "upstream pypi/github verified (scikit-learn/scikit-learn)"),
    "requests": ("Apache-2.0", "upstream pypi/github verified (psf/requests)"),
    "pyarrow": ("Apache-2.0", "upstream pypi/apache verified (apache/arrow)"),
    "fastparquet": ("Apache-2.0", "upstream pypi/github verified (dask/fastparquet)"),
    "pyspark": ("Apache-2.0", "upstream pypi/apache verified (apache/spark)"),
    "pydantic": ("MIT", "upstream pypi/github verified (pydantic/pydantic)"),
    "sentence-transformers": ("Apache-2.0", "upstream pypi/github verified (UKPLab/sentence-transformers)"),
    "transformers": ("Apache-2.0", "upstream pypi/github verified (huggingface/transformers)"),
    "huggingface-hub": ("Apache-2.0", "upstream pypi/github verified (huggingface/huggingface_hub)"),
    "opendataloader-pdf": ("Apache-2.0", "upstream pypi/github verified (opendataloader-project/opendataloader-pdf)"),
    "httpx": ("BSD-3-Clause", "upstream pypi/github verified (encode/httpx)"),
    "numpy": ("BSD-3-Clause", "upstream pypi/github verified (numpy/numpy)"),
    "starlette": ("BSD-3-Clause", "upstream pypi/github verified (encode/starlette)"),
    "anyio": ("MIT", "upstream pypi/github verified (agronholm/anyio)"),
}

VERIFIED_MODEL_LICENSES: dict[str, tuple[str, str]] = {
    "BAAI/bge-small-en-v1.5": (
        "MIT",
        "upstream model card verified (https://huggingface.co/BAAI/bge-small-en-v1.5 @ 5c38ec7c405ec4b44b94cc5a9bb96e735b38267a)",
    ),
}


def _extract_dist_license(dist: metadata.Distribution) -> str:
    expr = (dist.metadata.get("License-Expression") or "").strip()
    if expr and expr.upper() != "UNKNOWN":
        return expr
    classifiers = [
        item for item in (dist.metadata.get_all("Classifier") or []) if item.startswith("License ::")
    ]
    if classifiers:
        return "; ".join(classifiers)
    raw_license = (dist.metadata.get("License") or "").strip()
    if raw_license and raw_license.upper() != "UNKNOWN" and "\n" not in raw_license and len(raw_license) <= 120:
        return raw_license
    return "UNKNOWN"


def inventory() -> list[list[str]]:
    rows: list[list[str]] = []
    req_files = [ROOT / "backend/requirements.txt", *sorted((ROOT / "services").glob("*/requirements.txt"))]
    for path in req_files:
        for line in path.read_text(encoding="utf-8").splitlines():
            declaration = line.split("#", 1)[0].strip()
            match = re.match(r"([A-Za-z0-9_.-]+)", declaration)
            if not match:
                continue
            name = match.group(1)
            normalized = name.lower().replace("_", "-")
            version, license_value, status = "not installed", "UNKNOWN", "release review required"
            try:
                dist = metadata.distribution(name)
                version = dist.version
                license_value = _extract_dist_license(dist)
                if license_value != "UNKNOWN":
                    status = "review metadata"
            except metadata.PackageNotFoundError:
                pass
            if license_value == "UNKNOWN" and normalized in VERIFIED_UPSTREAM_LICENSES:
                license_value, status = VERIFIED_UPSTREAM_LICENSES[normalized]
            rows.append(
                [
                    "python",
                    str(path.relative_to(ROOT)),
                    name,
                    declaration,
                    version,
                    license_value,
                    status,
                ]
            )

    package = json.loads((ROOT / "frontend/package.json").read_text(encoding="utf-8"))
    lock = json.loads((ROOT / "frontend/package-lock.json").read_text(encoding="utf-8")).get("packages", {})
    for section in ["dependencies", "devDependencies"]:
        for name, decl in package.get(section, {}).items():
            row = lock.get("node_modules/" + name, {})
            local = ROOT / "frontend/node_modules" / name / "package.json"
            installed = json.loads(local.read_text(encoding="utf-8")) if local.exists() else {}
            license_value = row.get("license") or installed.get("license") or "UNKNOWN"
            rows.append(
                [
                    "npm",
                    section,
                    name,
                    decl,
                    row.get("version", "unknown"),
                    str(license_value),
                    "review metadata" if license_value != "UNKNOWN" else "release review required",
                ]
            )

    model_id = "BAAI/bge-small-en-v1.5"
    model_license, model_status = VERIFIED_MODEL_LICENSES.get(
        model_id, ("UNKNOWN", "review model license and notices before release")
    )
    rows.append(
        [
            "model",
            "services/embeddings/Dockerfile",
            model_id,
            "5c38ec7c405ec4b44b94cc5a9bb96e735b38267a",
            "pinned revision",
            model_license,
            model_status,
        ]
    )
    return rows


if __name__ == "__main__":
    path = Path(__file__).with_name("license-inventory.csv")
    generated = inventory()
    with path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream)
        writer.writerow(
            ["kind", "scope", "component", "declaration", "local_version", "license_metadata", "review_status"]
        )
        writer.writerows(generated)
    unknown_count = sum(1 for row in generated if row[5] == "UNKNOWN")
    print(f"Wrote {len(generated)} declared component rows ({unknown_count} UNKNOWN).")

"""Capture local app contracts and installed-package licences without source calls."""
from __future__ import annotations

import argparse
from contextlib import ExitStack
import importlib.metadata
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.dont_write_bytecode = True
os.environ["PYTHON_DOTENV_DISABLED"] = "1"
sys.path[:0] = [str(ROOT), str(ROOT / "backend"), str(ROOT / "services/five-source-workbench/src"),
                str(ROOT / "services/ws-b-knowledge-rag")]


def load(name, path, package=False):
    spec = importlib.util.spec_from_file_location(name, path,
            submodule_search_locations=[str(path.parent)] if package else None)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def capture():
    from fastapi.testclient import TestClient
    from backend.app.main import app as host_app
    load("baseline_wsd", ROOT / "services/ws-d-knowledge-rag/__init__.py", True)
    runtime = load("baseline_wsd.app", ROOT / "services/ws-d-knowledge-rag/app.py")
    boundary = load("baseline_wsb", ROOT / "services/ws-b-knowledge-rag/app.py")
    agentic = load("baseline_wsc", ROOT / "services/ws-c-agentic-orchestration/app.py")
    from baseline_wsd.helpers import MockMongoRepository

    result = {"kind": "local-runtime-contracts-not-client-deployment",
              "base_commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
              "apps": {}}
    with ExitStack() as stack:
        stack.enter_context(patch.object(socket.socket, "connect", side_effect=RuntimeError("Source network disabled during baseline probe")))
        for name, app in [("ws-a", host_app), ("ws-b", boundary.app), ("ws-c", agentic.app), ("ws-d", runtime.app)]:
            with TestClient(app) as client:
                paths = sorted({getattr(route, "path", "") for route in app.routes})
                record = {"routes": paths, "health_status": client.get("/health").status_code}
                if name == "ws-b":
                    response = client.get("/rag/workbench/status")
                    record["workbench_status"] = response.status_code
                    record["workbench_configuration"] = response.json()
                    assert response.status_code == 200, "The real host factory must mount"
                    assert record["workbench_configuration"]["identity_bound"]
                    assert record["workbench_configuration"]["context_authorizer_bound"]
                if name == "ws-d":
                    record["repository"] = type(runtime.orchestrator.helpers.repository).__name__
                    assert isinstance(runtime.orchestrator.helpers.repository, MockMongoRepository)
                    record["absent_planned_routes"] = {
                        path: client.post(path, json={}).status_code for path in
                        ["/rag/search", "/rag/cards", "/rag/packet", "/rag/evidence-check"]}
                result["apps"][name] = record

    licences = []
    for dist in importlib.metadata.distributions():
        meta = dist.metadata
        licence = meta.get("License-Expression") or meta.get("License") or "not declared in installed metadata"
        licences.append({"name": meta["Name"], "version": dist.version,
                         "licence_metadata": licence.splitlines()[0][:160]})
    result["python_environment_licences"] = sorted(licences, key=lambda x: x["name"].lower())
    lock = json.loads((ROOT / "frontend/package-lock.json").read_text())
    result["frontend_lock_licences"] = [
        {"package": name, "version": entry.get("version"),
         "licence_metadata": entry.get("license", "not declared in lockfile")}
        for name, entry in lock["packages"].items() if name]
    result["licence_limits"] = "Installed review environment and frontend lock metadata only; preserve notices. Missing metadata and model licence must be checked before distribution."
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    result = capture()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=2) + "\n")
    print("Captured local app contracts and package licence metadata; no source data requested.")

"""Exercise the inherited runtime contracts and guard against invented bindings."""
import importlib.util
from pathlib import Path
import sys

from fastapi.testclient import TestClient
import pytest

ROOT = Path(__file__).parents[3] / "services/ws-d-knowledge-rag"
spec = importlib.util.spec_from_file_location("audited_rag_runtime", ROOT / "__init__.py",
                                               submodule_search_locations=[str(ROOT)])
package = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = package
spec.loader.exec_module(package)
from audited_rag_runtime.app import app
from audited_rag_runtime.director import Director
from audited_rag_runtime.helpers import MockMongoRepository
from audited_rag_runtime.rag_orchestrator import RAGOrchestrator


def test_existing_runtime_is_explicitly_mock_backed():
    runtime = RAGOrchestrator()
    assert isinstance(runtime.helpers.repository, MockMongoRepository)


def test_director_plan_is_deterministic_and_reason_coded():
    director = Director()
    args = ("What does the pump manual say?", {"tenant_id": "synthetic-tenant", "vcpps_id": "synthetic-line"})
    first = director.plan_sources(*args)
    assert first == director.plan_sources(*args)
    assert len(first["decisions"]) == 5
    assert all(x["reason_code"] for x in first["decisions"])


@pytest.mark.parametrize("path", ["/health", "/ready", "/modules/status"])
def test_observed_read_only_endpoints(path):
    with TestClient(app) as client:
        assert client.get(path).status_code == 200


@pytest.mark.parametrize("path", ["/rag/search", "/rag/cards", "/rag/packet", "/rag/evidence-check"])
def test_planned_helpers_are_not_misreported_as_existing_routes(path):
    with TestClient(app) as client:
        assert client.post(path, json={}).status_code == 404

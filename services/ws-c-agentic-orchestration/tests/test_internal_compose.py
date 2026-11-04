"""The internal compose route: tenant checks, contract, and that the gateway does not forward it."""
import importlib.util
from pathlib import Path
import sys
from unittest.mock import patch

from fastapi.testclient import TestClient
import pytest

sys.dont_write_bytecode = True
REPO = Path(__file__).resolve().parents[3]
# ws-b also has an app.py, so backend goes first for `app.agentic_service` to resolve.
sys.path.insert(0, str(REPO / "services/ws-b-knowledge-rag"))
sys.path.insert(0, str(REPO / "services/five-source-workbench/src"))
sys.path.insert(0, str(REPO / "backend"))


@pytest.fixture
def ws_c(monkeypatch):
    monkeypatch.setenv("TRUST_GATEWAY_IDENTITY_HEADERS", "true")
    spec = importlib.util.spec_from_file_location("ws_c_app", REPO / "services/ws-c-agentic-orchestration/app.py")
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, "ws_c_app", module)
    spec.loader.exec_module(module)
    return module


BODY = {
    "question": "What is the startup procedure?",
    "tenant_id": "tenant-a",
    "vcpps_id": "line-01",
    "evidence": [{"evidence_id": "e1", "source": "R", "summary": "Close the valve.", "citations": [{"label": "Manual", "page": 3}]}],
    "gaps": [],
}
HEADERS = {"X-TAAIB-Tenant-ID": "tenant-a", "X-TAAIB-User-ID": "operator-a"}


def test_compose_returns_a_cited_answer(ws_c):
    with patch.object(ws_c.service, "_call_llm", return_value="Close the valve [1]."):
        response = TestClient(ws_c.app).post("/internal/workbench/compose", json=BODY, headers=HEADERS)
    assert response.status_code == 200
    data = response.json()
    assert data["outcome"] == "answered"
    assert data["cited_evidence_ids"] == ["e1"]


def test_compose_without_evidence_does_not_call_the_llm(ws_c):
    with patch.object(ws_c.service, "_call_llm") as llm:
        response = TestClient(ws_c.app).post("/internal/workbench/compose", json={**BODY, "evidence": []}, headers=HEADERS)
    llm.assert_not_called()
    assert response.json()["outcome"] == "no_evidence"


def test_compose_rejects_a_tenant_mismatch(ws_c):
    response = TestClient(ws_c.app).post(
        "/internal/workbench/compose", json=BODY, headers={**HEADERS, "X-TAAIB-Tenant-ID": "tenant-b"}
    )
    assert response.status_code == 403


def test_compose_requires_trusted_headers(ws_c):
    assert TestClient(ws_c.app).post("/internal/workbench/compose", json=BODY).status_code == 401


def test_ws_b_composer_against_the_real_route(ws_c):
    """The ws-b adapter and the ws-c route agree on the wire contract; only the LLM is replaced."""
    import asyncio

    import httpx
    from taaib_workbench.domain.enums import SourceCode
    from taaib_workbench.domain.models import ActorContext, ContextSpine, GapRecord, QueryRequest
    from taaib_workbench.normalization.sources import RAGDocumentNormalizer
    from workbench_bindings.answer_composer import WsCAnswerComposer

    context = ContextSpine(tenant_id="tenant-a", vcpps_id="line-01")
    evidence = RAGDocumentNormalizer().normalize(
        payload={"results": [{"chunk_id": "c1", "doc_id": "d1", "score": 0.8, "card": {
            "text": "Close the valve.", "doc_title": "Manual", "doc_version": "v2", "doc_id": "d1",
            "locations": [{"page": 3, "bbox": [1, 2, 3, 4]}],
        }}]},
        capability="search", context=context, correlation_id="corr", source_ref="ws-d",
    )
    request = QueryRequest(question="How to start?", context=context, actor=ActorContext(user_id="operator-a"))

    async def run(gaps, released):
        transport = httpx.ASGITransport(app=ws_c.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://ws-c") as client:
            composer = WsCAnswerComposer(base_url="http://ws-c", client=client)
            return await composer.compose(request, {}, released, gaps)

    with patch.object(ws_c.service, "_call_llm", return_value="Close the valve first [1].") as llm:
        answer = asyncio.run(run([], evidence))
    assert answer.text == "Close the valve first [1]."
    assert answer.cited_evidence_ids == [evidence[0].evidence_id]
    assert answer.outcome == "answered"
    assert answer.prompt_version == "grounded-answer-v1"
    assert "[1] (R, Manual v2, p. 3, indexed)" in llm.call_args[0][0]

    gaps = [GapRecord(code="SOURCE_NO_DATA", message="none", source=SourceCode.RAG_DOCUMENTS, required=True)]
    with patch.object(ws_c.service, "_call_llm") as llm:
        answer = asyncio.run(run(gaps, []))
    llm.assert_not_called()
    assert "No approved document" in answer.text
    assert "R_NO_SCOPED_EVIDENCE" in [gap.code for gap in gaps]


def test_gateway_does_not_forward_internal_routes():
    template = (REPO / "intelligence/gateway/templates/default.conf.template").read_text()
    assert "/internal" not in template
    assert "proxy_pass http://ws_c/agentic/" in template

"""AnswerComposerPort on ws-b: what it sends to ws-c and how it reports the result."""
import json
from pathlib import Path
import sys

import httpx
import pytest

sys.dont_write_bytecode = True
SERVICE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE))
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.domain.models import ActorContext, Citation, ContextSpine, EvidenceEnvelope, GapRecord, QueryRequest
from workbench_bindings.answer_composer import WsCAnswerComposer

CONTEXT = ContextSpine(tenant_id="tenant-a", vcpps_id="line-01")
REQUEST = QueryRequest(question="How to start?", context=CONTEXT, actor=ActorContext(user_id="operator-a"))


def envelope(evidence_id="e1", rejected=None):
    return EvidenceEnvelope(
        evidence_id=evidence_id,
        correlation_id="corr",
        source=SourceCode.RAG_DOCUMENTS,
        capability="search",
        source_ref="ws-d",
        context=CONTEXT,
        summary="Close the valve.",
        structured_data={"doc_title": "Manual", "internal_field": "must not leave ws-b"},
        citations=[Citation(label="Manual v2", source_ref="doc-1", page=3)],
        confidence=0.8,
        rejected_reason=rejected,
    )


def composer(handler):
    return WsCAnswerComposer(base_url="http://ws-c:8002", client=httpx.AsyncClient(transport=httpx.MockTransport(handler)))


ANSWER = {"outcome": "answered", "text": "Close it [1].", "cited_evidence_ids": ["e1"], "uncertainty": None, "gaps": []}


async def test_sends_booster_selection_without_structured_data():
    sent = {}

    def handler(request):
        sent["url"] = str(request.url)
        sent["headers"] = request.headers
        sent["body"] = json.loads(request.content)
        return httpx.Response(200, json=ANSWER)

    packet = {"evidence": [{"evidence_id": "e2"}, {"evidence_id": "e1"}]}
    await composer(handler).compose(REQUEST, packet, [envelope("e1"), envelope("e2"), envelope("e3")], [])
    assert sent["url"] == "http://ws-c:8002/internal/workbench/compose"
    assert sent["headers"]["x-taaib-tenant-id"] == "tenant-a"
    assert sent["headers"]["x-taaib-user-id"] == "operator-a"
    assert [item["evidence_id"] for item in sent["body"]["evidence"]] == ["e2", "e1"]
    item = sent["body"]["evidence"][0]
    assert item["document_title"] == "Manual"
    assert item["citations"][0]["page"] == 3
    assert "must not leave ws-b" not in json.dumps(sent["body"])


async def test_rejected_evidence_is_never_sent():
    sent = {}

    def handler(request):
        sent["body"] = json.loads(request.content)
        return httpx.Response(200, json=ANSWER)

    await composer(handler).compose(REQUEST, {"evidence": [{"evidence_id": "e1"}]}, [envelope("e1", rejected="policy")], [])
    assert sent["body"]["evidence"] == []


async def test_returns_the_cited_ids_and_reports_gaps():
    reply = {**ANSWER, "outcome": "extractive", "uncertainty": "LLM down", "safe_next_step": "Try later",
             "gaps": [{"code": "LLM_UNAVAILABLE", "message": "down", "required": False, "severity": "warning"}]}
    gaps = []
    answer = await composer(lambda request: httpx.Response(200, json=reply)).compose(REQUEST, {}, [envelope()], gaps)
    assert answer.cited_evidence_ids == ["e1"]
    assert answer.uncertainty == "LLM down"
    assert answer.safe_next_step == "Try later"
    assert [gap.code for gap in gaps] == ["LLM_UNAVAILABLE"]


async def test_passes_existing_gaps_to_ws_c():
    sent = {}

    def handler(request):
        sent["body"] = json.loads(request.content)
        return httpx.Response(200, json=ANSWER)

    gaps = [GapRecord(code="SOURCE_NO_DATA", message="none", source=SourceCode.RAG_DOCUMENTS, required=True)]
    await composer(handler).compose(REQUEST, {}, [], gaps)
    assert sent["body"]["gaps"][0] == {"code": "SOURCE_NO_DATA", "message": "none", "source": "R", "required": True, "severity": "warning"}


@pytest.mark.parametrize("handler", [
    lambda request: httpx.Response(503, json={"detail": "down"}),
    lambda request: httpx.Response(200, text="not json"),
])
async def test_failed_answer_path_is_a_visible_gap(handler):
    gaps = []
    answer = await composer(handler).compose(REQUEST, {}, [envelope()], gaps)
    assert answer.cited_evidence_ids == []
    assert "unavailable" in answer.text
    assert [gap.code for gap in gaps] == ["ANSWER_PATH_UNAVAILABLE"]


async def test_unreachable_ws_c_is_a_visible_gap():
    def handler(request):
        raise httpx.ConnectError("refused")

    gaps = []
    answer = await composer(handler).compose(REQUEST, {}, [envelope()], gaps)
    assert "unavailable" in answer.text
    assert gaps[0].required is True

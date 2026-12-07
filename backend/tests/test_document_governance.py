"""Real Agentic release gates with synthetic host, document, ERP and model seams."""
from datetime import datetime, timedelta, timezone
import json
from unittest.mock import AsyncMock

import httpx
import pytest

from backend.tests.erp_source_fixture import FakeERP, binding
from backend.tests.test_workbench_agentic_flow import flow, ask, HEADERS, QUESTION
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.integration.erp_source5 import Source5Adapter

HASH = "a" * 64


@pytest.fixture(autouse=True)
def no_external_transport(monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("External HTTP is forbidden in document governance verification")
    async def async_forbidden(*args, **kwargs):
        forbidden()
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", forbidden)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", async_forbidden)


@pytest.fixture
async def governed(flow):
    selected = binding(document_bindings={"manual-a": {
        "document_key": "DOC-SYNTH", "version_label": "3.2", "content_sha256": HASH}})
    server = FakeERP(selected)
    state = {"read": 0, "deny_at_release": False}

    def patch(operation, payload):
        if operation == "DOC-SYNTH":
            state["read"] += 1
            payload["data"][0].update(businessKey="DOC-SYNTH", VersionLabel="3.2")
            if state["deny_at_release"] and state["read"] > 1:
                payload["data"][0]["AIIndexingAllowed"] = False
        return payload

    server.patch = patch
    flow[3]["document_fields"] = {"source_system": "erp", "doc_version": "3.2", "content_sha256": HASH}
    async with httpx.AsyncClient(transport=httpx.MockTransport(server.handle)) as http:
        adapter = Source5Adapter([selected], flow[2].identity, client=http)
        adapter._sleep = AsyncMock()
        infrastructure = flow[1].helpers.workbench_infrastructure()
        infrastructure.invocation.adapters[SourceCode.ERP] = adapter
        yield flow, server, adapter, state, patch


async def test_platform_document_never_requires_erp_governance(flow):
    result = await ask(flow)
    assert result.status_code == 200 and result.json()["answer"]["outcome"] == "answered"
    assert not any(t["action"].startswith("governance-") for t in result.json()["trace"])


async def test_repeated_passages_share_governance_reads_in_each_phase(governed):
    flow, _, _, state, _ = governed
    transport = flow[1].helpers.workbench_infrastructure().invocation.adapters[SourceCode.RAG_DOCUMENTS].transport
    original = transport.execute.side_effect
    async def repeated(request):
        result = await original(request)
        if request.operation != "describe_context" and isinstance(result.data, dict) and "results" in result.data:
            result.data["results"] *= 2
        return result
    transport.execute.side_effect = repeated
    result = await ask(flow)
    assert result.json()["answer"]["outcome"] == "answered", result.text
    assert state["read"] == 2


async def test_mapped_erp_document_is_checked_twice_without_business_callbacks(governed, record_property):
    flow, server, _, state, _ = governed
    result = await ask(flow)
    assert result.status_code == 200, result.text
    data = result.json()
    record_property("api_response", result.text)
    assert data["answer"]["outcome"] == "answered", data["gaps"]
    assert state["read"] == 2
    assert {t["action"] for t in data["trace"]} >= {"governance-retrieval", "governance-release"}
    assert {d["source"] for d in data["plan"]["decisions"] if d["selected"]} == {"A", "R"}
    assert all(request.method == "GET" for request in server.requests)
    assert not any(b"Close the valve" in request.content for request in server.requests)
    count = len(server.requests)
    replay = await flow[0].get("/rag/workbench/evidence/" + data["correlation_id"], headers=HEADERS)
    assert replay.status_code == 200 and replay.json()["answer"] == data["answer"]
    assert len(server.requests) == count


@pytest.mark.parametrize("case,code", [
    ("no_binding", "ERP_DOCUMENT_GOVERNANCE_UNAVAILABLE"),
    ("wrong_tenant", "ERP_BINDING_UNAVAILABLE"),
    ("no_mapping", "ERP_DOCUMENT_MAPPING_REQUIRED"),
    ("hash", "ERP_DOCUMENT_VERSION_MISMATCH"),
    ("version", "ERP_DOCUMENT_VERSION_MISMATCH"),
    ("origin", "DOCUMENT_ORIGIN_UNRESOLVED"),
])
async def test_unresolved_documents_never_contact_erp_or_the_model(governed, case, code):
    flow, server, adapter, _, _ = governed
    if case == "no_binding":
        flow[1].helpers.workbench_infrastructure().invocation.adapters.pop(SourceCode.ERP)
    elif case == "wrong_tenant":
        adapter.bindings = {}
    elif case == "no_mapping":
        adapter.bindings[("tenant-a", "line-a")] = binding()
    else:
        field, value = {"hash": ("content_sha256", "b" * 64), "version": ("doc_version", "3.1"),
                        "origin": ("source_system", "unknown")}[case]
        flow[3]["document_fields"][field] = value
    result = await ask(flow)
    data = result.json()
    assert result.status_code == 200 and data["answer"]["outcome"] == "no_evidence"
    assert code in {g["code"] for g in data["gaps"]}
    assert not server.requests and not flow[4].called
    assert "Close the valve" not in result.text


@pytest.mark.parametrize("case", ["denied", "unpublished", "pending", "processing", "body", "extracted",
    "wrong_key", "wrong_version", "wrong_deployment", "stale", "empty", "policy", "forbidden", "unavailable"])
async def test_untrusted_governance_withholds_content_before_model_and_replay(governed, case, record_property):
    flow, server, _, _, base = governed
    def patch(operation, payload):
        payload = base(operation, payload)
        if case == "policy" and operation == "resources":
            next(r for r in payload["items"] if r["code"] == "knowledge-governance")["posture"] = "PROHIBITED"
        if operation == "DOC-SYNTH":
            values = {"denied": ("AIIndexingAllowed", False), "unpublished": ("LifecycleStatus", "Draft"),
                "pending": ("ApprovalStatus", "Pending"), "processing": ("ProcessingStatus", "Pending"),
                "body": ("ContentBodyIncluded", True), "extracted": ("ExtractedTextIncluded", True),
                "wrong_key": ("businessKey", "OTHER"), "wrong_version": ("VersionLabel", "3.1")}
            if case in values:
                key, value = values[case]; payload["data"][0][key] = value
            elif case == "wrong_deployment": payload["deploymentCode"] = "OTHER"
            elif case == "empty": payload["data"] = []
            elif case == "stale": payload["asOf"] = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
        return payload
    server.patch = patch
    if case in {"forbidden", "unavailable"}:
        server.errors["DOC-SYNTH"] = 403 if case == "forbidden" else 503
    result = await ask(flow)
    data = result.json()
    record_property("api_response", result.text)
    assert result.status_code == 200 and data["answer"]["outcome"] == "no_evidence"
    assert not flow[4].called
    doc = next(item for item in data["evidence"] if item["source"] == "R")
    assert doc["rejected_reason"] and not doc["citations"]
    assert "Close the valve" not in result.text and "Startup Manual" not in result.text
    replay = await flow[0].get("/rag/workbench/evidence/" + data["correlation_id"], headers=HEADERS)
    assert replay.status_code == 200 and "Close the valve" not in replay.text
    job = flow[1].bucket_store.get_job(data["correlation_id"])
    assert "Close the valve" not in json.dumps(job.validation_results)
    assert all(request.method == "GET" for request in server.requests)


@pytest.mark.parametrize("change", ["revocation", "record_version", "outage"])
async def test_governance_change_during_generation_withholds_answer_and_retained_text(governed, change, record_property):
    flow, server, _, state, base = governed
    if change == "revocation": state["deny_at_release"] = True
    def model(*args, **kwargs):
        assert "Close the valve" in args[0]
        if change == "outage": server.errors["DOC-SYNTH"] = 503
        if change == "record_version":
            def patch(operation, payload):
                payload = base(operation, payload)
                if operation == "DOC-SYNTH": payload["data"][0]["recordVersion"] = "changed"
                return payload
            server.patch = patch
        return "Close the valve before startup [2]."
    flow[4].side_effect = model
    result = await ask(flow)
    data = result.json()
    record_property("api_response", result.text)
    assert flow[4].call_count == 1 and data["answer"]["outcome"] == "no_evidence"
    assert not data["answer"]["cited_evidence_ids"]
    assert not any(e["contributed"] for e in data["evidence"])
    decision = next(d for d in data["plan"]["decisions"] if d["source"] == "R")
    assert decision["state"] == "blocked" and decision["policy_result"] == "blocked"
    assert "Close the valve" not in result.text
    replay = await flow[0].get("/rag/workbench/evidence/" + data["correlation_id"], headers=HEADERS)
    assert "Close the valve" not in replay.text
    assert "Close the valve" not in json.dumps(flow[1].bucket_store.get_job(data["correlation_id"]).validation_results)


async def test_policy_change_during_generation_requires_a_fresh_question(governed):
    flow, server, _, _, base = governed
    def model(*args, **kwargs):
        def patch(operation, payload):
            payload = base(operation, payload)
            if operation == "modules": payload["effectivePolicy"]["hash"] = "new-policy"
            elif operation == "resources": payload["effectivePolicyHash"] = "new-policy"
            elif operation == "effective-policy": payload["data"][0]["effectivePolicyHash"] = "new-policy"
            return payload
        server.patch = patch
        return "Close the valve before startup [2]."
    flow[4].side_effect = model
    result = await ask(flow)
    assert result.json()["answer"]["outcome"] == "no_evidence"
    assert "ERP_DOCUMENT_GOVERNANCE_CHANGED" in {g["code"] for g in result.json()["gaps"]}


async def test_governance_host_denial_never_calls_erp(governed):
    from taaib_workbench.integration.ws_a_security import HostAccessError
    flow, server, adapter, _, _ = governed
    adapter.security = type("Denied", (), {"assert_context_access": AsyncMock(
        side_effect=HostAccessError(403, "CONTEXT_UNAUTHORIZED"))})()
    result = await ask(flow)
    assert result.json()["answer"]["outcome"] == "no_evidence"
    assert not flow[4].called and not server.requests


async def test_slow_governance_has_one_bounded_phase_budget(governed, monkeypatch):
    import asyncio
    from taaib_workbench.integration import document_governance
    flow, server, adapter, _, _ = governed
    async def delayed(*args): await asyncio.sleep(1)
    adapter.security = type("Slow", (), {"assert_context_access": staticmethod(delayed)})()
    monkeypatch.setattr(document_governance, "GOVERNANCE_TIMEOUT_SECONDS", 0.001)
    result = await ask(flow)
    assert result.json()["answer"]["outcome"] == "no_evidence"
    assert "ERP_DOCUMENT_GOVERNANCE_UNAVAILABLE" in {g["code"] for g in result.json()["gaps"]}
    assert not flow[4].called and not server.requests


@pytest.mark.parametrize("link", [
    {"document_key": "../other", "version_label": "3.2", "content_sha256": HASH},
    {"document_key": "DOC", "version_label": "", "content_sha256": HASH},
    {"document_key": "DOC", "version_label": "3.2", "content_sha256": "invalid"},
])
def test_server_document_mapping_requires_reviewed_identity(link):
    with pytest.raises(ValueError): binding(document_bindings={"manual-a": link})

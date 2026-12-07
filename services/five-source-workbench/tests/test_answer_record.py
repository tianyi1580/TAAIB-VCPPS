"""Composer results and document evidence as the execution service sees them."""
from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.core.settings import AppSettings
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.development.stubs import (
    DevelopmentBooster,
    DevelopmentBuckets,
    DevelopmentEnforcement,
)
from taaib_workbench.domain.enums import EligibilityState, SourceCode
from taaib_workbench.domain.models import (
    ActorContext,
    AnswerRecord,
    ContextSpine,
    EvidenceEnvelope,
    QueryRequest,
    SourceAvailability,
    SourceDecision,
    SourcePlan,
    SourceTrace,
)
from taaib_workbench.normalization.sources import RAGDocumentNormalizer
from taaib_workbench.services.execution import WorkbenchExecutionService
from taaib_workbench.services.health import SourceHealthService
from taaib_workbench.services.invocation import SourceInvocationManager
from taaib_workbench.services.policy import InMemoryPolicyStore, SourcePolicyService
from taaib_workbench.services.sufficiency import EvidenceSufficiencyService
from taaib_workbench.storage.memory import InMemoryAuditStore

CONTEXT = ContextSpine(tenant_id="tenant-a", vcpps_id="line-01")


class Director:
    async def plan(self, request, availability):
        return SourcePlan(
            intent_class="manual_lookup",
            decisions=[
                SourceDecision(
                    source=SourceCode.AAS,
                    eligible=EligibilityState.ELIGIBLE,
                    selected=True,
                    reason_code="X",
                    rationale="x",
                    capability="describe_context",
                ),
            ],
        )


class Adapter(SourceAdapter):
    source = SourceCode.AAS

    async def health(self, context, actor):
        return SourceAvailability(source=self.source, available=True, configured=True)

    async def invoke(self, *, capability, context, actor, parameters, correlation_id):
        evidence = [
            EvidenceEnvelope(
                evidence_id=evidence_id,
                correlation_id=correlation_id,
                source=self.source,
                capability=capability,
                source_ref="aas",
                context=context,
                summary=evidence_id,
            )
            for evidence_id in ("e1", "e2")
        ]
        trace = SourceTrace(
            trace_id="t1",
            correlation_id=correlation_id,
            source=self.source,
            capability=capability,
            action="invoke",
            status="success",
        )
        return evidence, trace


class Composer:
    def __init__(self, result):
        self.result = result

    async def compose(self, request, grounded_packet, evidence, gaps):
        return self.result


def execution_service(composer):
    adapters = {SourceCode.AAS: Adapter()}
    policies = InMemoryPolicyStore()
    policy_service = SourcePolicyService(policies)
    return WorkbenchExecutionService(
        settings=AppSettings(),
        health=SourceHealthService(SourceRegistry(), adapters, policies),
        invocation=SourceInvocationManager(adapters, policy_service),
        source_policy=policy_service,
        sufficiency=EvidenceSufficiencyService(),
        audit_store=InMemoryAuditStore(),
        director=Director(),
        buckets=DevelopmentBuckets(),
        booster=DevelopmentBooster(),
        enforcement=DevelopmentEnforcement(),
        answer_composer=composer,
    )


def query():
    return QueryRequest(question="q", context=CONTEXT, actor=ActorContext(user_id="u"))


async def test_answer_record_keeps_only_the_cited_evidence_as_contributing():
    record = AnswerRecord(
        text="Answer [1]", cited_evidence_ids=["e2"], uncertainty="limited", safe_next_step="check"
    )
    response = await execution_service(Composer(record)).execute(query())
    assert response.answer.cited_evidence_ids == ["e2"]
    assert response.answer.uncertainty == "limited"
    assert {e.evidence_id: e.contributed for e in response.evidence} == {"e1": False, "e2": True}


async def test_plain_text_composer_still_cites_all_permitted_evidence():
    response = await execution_service(Composer("plain text")).execute(query())
    assert response.answer.text == "plain text"
    assert response.answer.cited_evidence_ids == ["e1", "e2"]


async def test_replay_record_keeps_the_question_and_prompt_version():
    record = AnswerRecord(
        text="Answer [1]",
        cited_evidence_ids=["e1"],
        outcome="answered",
        prompt_version="grounded-answer-v1",
    )
    service = execution_service(Composer(record))
    response = await service.execute(query())
    replay = await service.audit_store.get(response.correlation_id)
    assert replay.question == "q"
    assert replay.answer.prompt_version == "grounded-answer-v1"
    assert replay.answer.outcome == "answered"


def normalize(payload):
    return RAGDocumentNormalizer().normalize(
        payload=payload,
        capability="search",
        context=CONTEXT,
        correlation_id="corr",
        source_ref="ws-d",
    )


CARD = {
    "_id": "chunk-1",
    "doc_id": "doc-1",
    "doc_title": "Manual",
    "doc_version": "v2",
    "text": "Close the valve.",
    "approval_status": "approved",
    "locations": [{"page": 3, "bbox": [1, 2, 3, 4]}, {"page": 4, "bbox": [5, 6, 7, 8]}],
}


def test_search_results_keep_text_score_and_pages():
    evidence = normalize(
        {
            "results": [{"chunk_id": "chunk-1", "doc_id": "doc-1", "score": 0.81, "card": CARD}],
            "searched_scope": {"tenant_id": "tenant-a"},
        }
    )
    assert len(evidence) == 1
    item = evidence[0]
    assert item.summary == "Close the valve."
    assert item.source_record_id == "chunk-1"
    assert item.confidence == 0.81
    assert item.approval_status == "approved"
    assert [(c.label, c.source_ref, c.page) for c in item.citations] == [
        ("Manual v2", "doc-1", 3),
        ("Manual v2", "doc-1", 4),
    ]
    assert item.citations[0].bbox == [1, 2, 3, 4]


def test_card_fetch_keeps_text_and_pages():
    evidence = normalize({"cards": [CARD]})
    assert evidence[0].summary == "Close the valve."
    assert evidence[0].source_record_id == "chunk-1"
    assert evidence[0].citations[0].page == 3


def test_empty_search_returns_no_evidence():
    assert normalize({"results": [], "searched_scope": {"tenant_id": "tenant-a"}}) == []


def test_other_payload_shapes_are_unchanged():
    evidence = normalize({"results": [{"id": "x", "text": "plain", "page": 2}]})
    assert evidence[0].summary == "plain"
    assert evidence[0].citations[0].page == 2


def test_rag_normalizer_populates_document_file_uri_with_page_anchor():
    evidence = normalize(
        {
            "results": [{"chunk_id": "chunk-1", "doc_id": "doc-1", "score": 0.81, "card": CARD}],
            "searched_scope": {"tenant_id": "tenant-a", "vcpps_id": CONTEXT.vcpps_id},
        }
    )
    assert evidence[0].citations[0].uri == f"/intelligence/rag/documents/doc-1/file?vcpps_id={CONTEXT.vcpps_id}#page=3"
    assert evidence[0].citations[1].uri == f"/intelligence/rag/documents/doc-1/file?vcpps_id={CONTEXT.vcpps_id}#page=4"


async def test_configured_rag_adapter_distinguishes_no_scoped_evidence_vs_no_match():
    from taaib_workbench.adapters.configured import CapabilityBinding, ConfiguredSourceAdapter
    from taaib_workbench.adapters.transport import TransportResponse
    from taaib_workbench.domain.enums import EligibilityState, SourceCode
    from taaib_workbench.domain.models import ActorContext, SourceDecision
    from taaib_workbench.services.invocation import SourceInvocationManager
    from taaib_workbench.services.policy import InMemoryPolicyStore, SourcePolicyService

    class _FakeTransport:
        def __init__(self, payload):
            self.payload = payload

        async def execute(self, _req):
            return TransportResponse(ok=True, status_code=200, data=self.payload)

    binding = CapabilityBinding(capability="search", method="POST", path="/rag/search")
    decision = SourceDecision(
        source=SourceCode.RAG_DOCUMENTS,
        selected=True,
        required=True,
        capability="search",
        eligible=EligibilityState.ELIGIBLE,
        reason_code="R_REQUIRED_MANUAL",
        rationale="Manual lookup requires approved plant documents.",
    )
    policy = SourcePolicyService(InMemoryPolicyStore())

    empty_scope_adapter = ConfiguredSourceAdapter(
        source=SourceCode.RAG_DOCUMENTS,
        display_name="RAG Documents",
        capabilities=["search"],
        base_url="http://ws-d:8000",
        transport=_FakeTransport({"results": [], "searched_scope": {"indexed_documents": 0, "approved_documents": 0}}),
        normalizer=RAGDocumentNormalizer(),
        bindings={"search": binding},
    )
    mgr_empty = SourceInvocationManager({SourceCode.RAG_DOCUMENTS: empty_scope_adapter}, policy)
    _, ev_empty, trace_empty, _, gaps_empty = await mgr_empty._invoke_one(
        decision, context=CONTEXT, actor=ActorContext(user_id="u1"), correlation_id="c1"
    )
    assert ev_empty == []
    assert trace_empty.error_code == "R_NO_SCOPED_EVIDENCE"
    assert gaps_empty[0].code == "R_NO_SCOPED_EVIDENCE"
    assert "approved_documents=0" in gaps_empty[0].message

    no_match_adapter = ConfiguredSourceAdapter(
        source=SourceCode.RAG_DOCUMENTS,
        display_name="RAG Documents",
        capabilities=["search"],
        base_url="http://ws-d:8000",
        transport=_FakeTransport({"results": [], "searched_scope": {"indexed_documents": 3, "approved_documents": 2}}),
        normalizer=RAGDocumentNormalizer(),
        bindings={"search": binding},
    )
    mgr_nomatch = SourceInvocationManager({SourceCode.RAG_DOCUMENTS: no_match_adapter}, policy)
    _, ev_nomatch, trace_nomatch, _, gaps_nomatch = await mgr_nomatch._invoke_one(
        decision, context=CONTEXT, actor=ActorContext(user_id="u1"), correlation_id="c2"
    )
    assert ev_nomatch == []
    assert trace_nomatch.error_code == "R_NO_MATCH"
    assert gaps_nomatch[0].code == "R_NO_MATCH"
    assert "2 approved document(s)" in gaps_nomatch[0].message


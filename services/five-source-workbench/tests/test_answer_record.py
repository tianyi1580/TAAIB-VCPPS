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


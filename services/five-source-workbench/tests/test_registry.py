from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.domain.enums import SourceCode


def test_registry_exposes_exactly_five_enterprise_sources():
    registry = SourceRegistry()
    assert [d.source for d in registry.list()] == [
        SourceCode.AAS,
        SourceCode.TELEMETRY,
        SourceCode.DESCRIPTIVE_AI,
        SourceCode.RAG_DOCUMENTS,
        SourceCode.ERP,
    ]


def test_rag_is_one_source_not_the_workbench_itself():
    registry = SourceRegistry()
    assert registry.get(SourceCode.RAG_DOCUMENTS).evidence_domain == "Manuals/procedures"
    assert registry.capability_owner("search") == SourceCode.RAG_DOCUMENTS
    assert registry.capability_owner("get_current_state") == SourceCode.TELEMETRY

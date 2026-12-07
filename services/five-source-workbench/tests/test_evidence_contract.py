from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.domain.models import ContextSpine, EvidenceEnvelope


def test_common_evidence_envelope_requires_context_and_provenance():
    envelope = EvidenceEnvelope(
        evidence_id="ev-1",
        correlation_id="corr-1",
        source=SourceCode.AAS,
        capability="resolve_asset",
        source_ref="aas://shell/line-a",
        context=ContextSpine(tenant_id="t1", vcpps_id="v1"),
        summary="Asset identity resolved",
    )
    assert envelope.context.tenant_id == "t1"
    assert envelope.source_ref.startswith("aas://")

from taaib_workbench.domain.enums import FreshnessClass, SourceCode
from .base import FlexibleEvidenceNormalizer


class AASNormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.AAS
    default_freshness = FreshnessClass.CACHED


class TelemetryNormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.TELEMETRY
    default_freshness = FreshnessClass.LIVE


class DescriptiveAINormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.DESCRIPTIVE_AI
    default_freshness = FreshnessClass.NEAR_REAL_TIME


class RAGDocumentNormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.RAG_DOCUMENTS
    default_freshness = FreshnessClass.INDEXED


class ERPNormalizer(FlexibleEvidenceNormalizer):
    source = SourceCode.ERP
    default_freshness = FreshnessClass.NEAR_REAL_TIME

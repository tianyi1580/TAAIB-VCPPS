from __future__ import annotations
from typing import Dict, Optional
from taaib_workbench.adapters.configured import CapabilityBinding, ConfiguredSourceAdapter
from taaib_workbench.adapters.transport import AdapterTransport
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.normalization.sources import RAGDocumentNormalizer


class RAGDocumentsAdapter(ConfiguredSourceAdapter):
    """Governed document/RAG evidence adapter over the inherited Python/Mongo/Qdrant path."""
    CAPABILITIES = ["search", "get_card", "get_by_asset", "get_template", "get_bp_ambp"]
    def __init__(self, *, transport: AdapterTransport, base_url: str = "", bindings: Optional[Dict[str, CapabilityBinding]] = None, static_headers: Optional[Dict[str, str]] = None, health_binding: CapabilityBinding | None = None, health_timeout_seconds: float = 5.0):
        super().__init__(source=SourceCode.RAG_DOCUMENTS, display_name="RAG Documents", capabilities=self.CAPABILITIES, transport=transport, normalizer=RAGDocumentNormalizer(), base_url=base_url, bindings=bindings, static_headers=static_headers, health_binding=health_binding, health_timeout_seconds=health_timeout_seconds)

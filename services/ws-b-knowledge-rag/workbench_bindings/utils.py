from __future__ import annotations

from taaib_workbench.domain.enums import SourceCode


def normalize_source_code(key: str) -> SourceCode | None:
    """Safely convert full source names or single-letter codes to SourceCode enum."""
    raw = str(key).strip().upper()
    try:
        return SourceCode(raw)
    except ValueError:
        pass
    try:
        return SourceCode[raw]
    except KeyError:
        pass
    aliases = {
        "AAS": SourceCode.AAS,
        "TELEMETRY": SourceCode.TELEMETRY,
        "DESCRIPTIVE_AI": SourceCode.DESCRIPTIVE_AI,
        "DAI": SourceCode.DESCRIPTIVE_AI,
        "RAG": SourceCode.RAG_DOCUMENTS,
        "RAG_DOCUMENTS": SourceCode.RAG_DOCUMENTS,
        "ERP": SourceCode.ERP,
    }
    return aliases.get(raw)

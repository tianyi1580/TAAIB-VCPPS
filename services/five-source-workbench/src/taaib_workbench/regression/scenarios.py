from __future__ import annotations

from taaib_workbench.domain.enums import SourceCode
from .models import SimulationMode, SimulationScenario, SourceSimulation


def standard_scenarios() -> dict[str, SimulationScenario]:
    return {
        "healthy": SimulationScenario(
            name="healthy",
            description="All five source doubles are available and return fresh evidence when selected.",
        ),
        "telemetry-unavailable": SimulationScenario(
            name="telemetry-unavailable",
            description="Telemetry is selected but its dependency is unavailable.",
            source_modes={SourceCode.TELEMETRY: SourceSimulation(mode=SimulationMode.UNAVAILABLE)},
        ),
        "analytics-error": SimulationScenario(
            name="analytics-error",
            description="Descriptive AI + GRASP fails safely during invocation.",
            source_modes={SourceCode.DESCRIPTIVE_AI: SourceSimulation(mode=SimulationMode.ERROR)},
        ),
        "documents-no-data": SimulationScenario(
            name="documents-no-data",
            description="RAG Documents returns no scoped evidence.",
            source_modes={SourceCode.RAG_DOCUMENTS: SourceSimulation(mode=SimulationMode.NO_DATA)},
        ),
        "erp-blocked": SimulationScenario(
            name="erp-blocked",
            description="ERP is configured but mechanically disabled by source policy.",
            disabled_sources=[SourceCode.ERP],
        ),
        "erp-stale": SimulationScenario(
            name="erp-stale",
            description="ERP returns evidence older than the configured workbench freshness threshold.",
            source_modes={SourceCode.ERP: SourceSimulation(mode=SimulationMode.STALE, data_age_seconds=7200)},
            max_age_seconds={SourceCode.ERP: 300},
        ),
        "erp-redaction": SimulationScenario(
            name="erp-redaction",
            description="ERP evidence returns successfully but a configured nested field is redacted before packaging.",
            redact_fields={SourceCode.ERP: ["protected.internal_note"]},
        ),
        "rag-stale": SimulationScenario(
            name="rag-stale",
            description="Document evidence is present but rejected by a deliberately strict freshness policy.",
            source_modes={SourceCode.RAG_DOCUMENTS: SourceSimulation(mode=SimulationMode.STALE, data_age_seconds=86400)},
            max_age_seconds={SourceCode.RAG_DOCUMENTS: 3600},
        ),
    }

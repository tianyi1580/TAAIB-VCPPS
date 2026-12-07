from __future__ import annotations

import asyncio
from datetime import timedelta
from typing import Dict, List

from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.core.ids import new_evidence_id, new_trace_id
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.domain.enums import EligibilityState, FreshnessClass, SourceCode, SourceLifecycleState
from taaib_workbench.domain.models import (
    ActorContext,
    Citation,
    ContextSpine,
    EvidenceEnvelope,
    SourceAvailability,
    SourcePolicyProfile,
    SourceTrace,
    utc_now,
)
from taaib_workbench.services.container import WorkbenchServices
from taaib_workbench.services.policy import InMemoryPolicyStore
from taaib_workbench.storage.memory import InMemoryAuditStore
from taaib_workbench.core.settings import AppSettings
from taaib_workbench.development.stubs import (
    DevelopmentAnswerComposer,
    DevelopmentBooster,
    DevelopmentBuckets,
    DevelopmentEnforcement,
)

from .director import MatrixFixtureDirector
from .matrix import QuestionMatrix
from .models import SimulationMode, SimulationScenario, SourceSimulation


DEFAULT_FRESHNESS: Dict[SourceCode, FreshnessClass] = {
    SourceCode.AAS: FreshnessClass.CACHED,
    SourceCode.TELEMETRY: FreshnessClass.LIVE,
    SourceCode.DESCRIPTIVE_AI: FreshnessClass.NEAR_REAL_TIME,
    SourceCode.RAG_DOCUMENTS: FreshnessClass.INDEXED,
    SourceCode.ERP: FreshnessClass.NEAR_REAL_TIME,
}


class DeterministicSourceAdapter(SourceAdapter):
    """Predictable source double used for matrix and failure-permutation tests."""

    def __init__(self, source: SourceCode, capabilities: List[str], simulation: SourceSimulation | None = None) -> None:
        self.source = source
        self.capabilities = capabilities
        self.simulation = simulation or SourceSimulation()

    async def health(self, context: ContextSpine, actor: ActorContext) -> SourceAvailability:
        mode = self.simulation.mode
        available = mode != SimulationMode.UNAVAILABLE
        return SourceAvailability(
            source=self.source,
            available=available,
            configured=True,
            eligible=EligibilityState.ELIGIBLE,
            lifecycle_state=SourceLifecycleState.READY if available else SourceLifecycleState.UNAVAILABLE,
            capabilities=self.capabilities,
            health_message=f"deterministic fixture: {mode.value}",
            latency_ms=max(0, self.simulation.latency_ms),
            metadata={"fixture": True, "simulationMode": mode.value},
        )

    async def invoke(
        self,
        *,
        capability: str,
        context: ContextSpine,
        actor: ActorContext,
        parameters: dict,
        correlation_id: str,
    ) -> tuple[List[EvidenceEnvelope], SourceTrace]:
        mode = self.simulation.mode
        latency_ms = max(0, self.simulation.latency_ms)
        if mode == SimulationMode.SLOW:
            await asyncio.sleep(min(latency_ms / 1000.0, 0.05))

        trace = SourceTrace(
            trace_id=new_trace_id(),
            correlation_id=correlation_id,
            source=self.source,
            capability=capability,
            action="invoke",
            endpoint_or_tool=f"fixture://{self.source.value}/{capability}",
            status="started",
            latency_ms=latency_ms,
            started_at=utc_now(),
        )

        if mode == SimulationMode.UNAVAILABLE:
            trace.status = "unavailable"
            trace.error_code = "FIXTURE_UNAVAILABLE"
            trace.safe_message = "Deterministic source fixture is unavailable for this scenario."
            trace.finished_at = utc_now()
            return [], trace
        if mode == SimulationMode.ERROR:
            trace.status = "error"
            trace.error_code = "FIXTURE_SOURCE_ERROR"
            trace.safe_message = "Deterministic source fixture failed safely for this scenario."
            trace.finished_at = utc_now()
            return [], trace
        if mode == SimulationMode.NO_DATA:
            trace.status = "no_data"
            trace.record_count = 0
            trace.finished_at = utc_now()
            return [], trace

        age = self.simulation.data_age_seconds
        if age is None:
            age = 7200.0 if mode == SimulationMode.STALE else 5.0
        observed_at = utc_now() - timedelta(seconds=age)
        summary = self.simulation.summary or f"Deterministic {self.source.name} evidence for {parameters.get('matrix_case_id', 'matrix case')}."
        structured = {
            "fixture": True,
            "source": self.source.value,
            "capability": capability,
            "matrix_case_id": parameters.get("matrix_case_id"),
            "question": parameters.get("question"),
            "protected": {"internal_note": f"fixture-{self.source.value}-secret-like-field"},
        }
        citations = []
        if self.source == SourceCode.RAG_DOCUMENTS:
            citations.append(Citation(label="Fixture procedure", source_ref="fixture-doc", page=1))
        evidence = EvidenceEnvelope(
            evidence_id=new_evidence_id(),
            correlation_id=correlation_id,
            source=self.source,
            capability=capability,
            source_ref=f"fixture://{self.source.value}/{capability}",
            source_record_id=f"fixture-{self.source.value}-{parameters.get('matrix_case_id', 'case')}",
            context=context,
            freshness_class=DEFAULT_FRESHNESS[self.source],
            observed_at=observed_at,
            data_age_seconds=age,
            eligibility=EligibilityState.ELIGIBLE,
            summary=summary,
            structured_data=structured,
            citations=citations,
            confidence=0.99,
            selected=True,
            invoked=True,
            returned=True,
        )
        trace.status = "success"
        trace.record_count = 1
        trace.freshness_seconds = age
        trace.finished_at = utc_now()
        return [evidence], trace


def build_simulated_services(
    matrix: QuestionMatrix,
    scenario: SimulationScenario,
    *,
    settings: AppSettings | None = None,
) -> WorkbenchServices:
    registry = SourceRegistry()
    adapters: Dict[SourceCode, SourceAdapter] = {}
    for descriptor in registry.list():
        adapters[descriptor.source] = DeterministicSourceAdapter(
            descriptor.source,
            descriptor.capabilities,
            scenario.source_modes.get(descriptor.source, SourceSimulation()),
        )

    profiles = []
    for source in SourceCode:
        profiles.append(SourcePolicyProfile(
            source=source,
            enabled=source not in scenario.disabled_sources,
            max_age_seconds=scenario.max_age_seconds.get(source),
            redact_fields=scenario.redact_fields.get(source, []),
        ))

    cfg = settings or AppSettings()
    return WorkbenchServices(
        registry=registry,
        audit_store=InMemoryAuditStore(),
        settings=cfg,
        adapters=adapters,
        policy_store=InMemoryPolicyStore(profiles),
        director=MatrixFixtureDirector(
            matrix,
            registry,
            selected_sources_required=scenario.selected_sources_required,
        ),
        buckets=DevelopmentBuckets(),
        booster=DevelopmentBooster(),
        enforcement=DevelopmentEnforcement(),
        answer_composer=DevelopmentAnswerComposer(),
    )

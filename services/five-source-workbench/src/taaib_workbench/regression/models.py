from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Dict, List, Optional

from pydantic import BaseModel, Field

from taaib_workbench.domain.enums import EvidenceSufficiency, SourceCode


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class MatrixQuestion(BaseModel):
    id: str
    category: str
    persona: str
    question: str
    expected_sources: List[SourceCode]
    selection_rationale: str
    deck_slide: Optional[int] = None

    @property
    def expected_set(self) -> set[SourceCode]:
        return set(self.expected_sources)


class MatrixMetadata(BaseModel):
    schema_version: str
    deck: str
    deck_version: str
    purpose: str
    source_codes: Dict[str, str]


class SimulationMode(str, Enum):
    SUCCESS = "success"
    NO_DATA = "no_data"
    UNAVAILABLE = "unavailable"
    ERROR = "error"
    STALE = "stale"
    SLOW = "slow"


class SourceSimulation(BaseModel):
    mode: SimulationMode = SimulationMode.SUCCESS
    latency_ms: int = 15
    data_age_seconds: Optional[float] = None
    summary: Optional[str] = None


class SimulationScenario(BaseModel):
    name: str
    description: str
    source_modes: Dict[SourceCode, SourceSimulation] = Field(default_factory=dict)
    disabled_sources: List[SourceCode] = Field(default_factory=list)
    redact_fields: Dict[SourceCode, List[str]] = Field(default_factory=dict)
    max_age_seconds: Dict[SourceCode, float] = Field(default_factory=dict)
    selected_sources_required: bool = True


class SelectionWaiver(BaseModel):
    case_id: str
    allowed_sources: List[SourceCode]
    rationale: str = Field(min_length=1)
    owner: Optional[str] = None
    expires_on: Optional[str] = None


class AssertionDetail(BaseModel):
    name: str
    passed: bool
    message: str


class CaseResult(BaseModel):
    case_id: str
    category: str
    persona: str
    question: str
    expected_sources: List[SourceCode]
    actual_sources: List[SourceCode] = Field(default_factory=list)
    status: str
    waiver_applied: bool = False
    waiver_rationale: Optional[str] = None
    correlation_id: Optional[str] = None
    sufficiency: Optional[EvidenceSufficiency] = None
    assertions: List[AssertionDetail] = Field(default_factory=list)
    elapsed_ms: Optional[int] = None
    error: Optional[str] = None


class RegressionSummary(BaseModel):
    total: int
    passed: int
    passed_with_waiver: int
    failed: int
    errors: int


class RegressionReport(BaseModel):
    report_version: str = "1.0"
    generated_at: datetime = Field(default_factory=utc_now)
    mode: str
    matrix_deck_version: str
    scenario: Optional[str] = None
    selection_policy: str = "exact"
    summary: RegressionSummary
    results: List[CaseResult]

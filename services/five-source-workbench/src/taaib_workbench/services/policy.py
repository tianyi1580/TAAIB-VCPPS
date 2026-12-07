from __future__ import annotations

import copy
from abc import ABC, abstractmethod
from typing import Dict, Iterable, List, Sequence

from taaib_workbench.domain.enums import EligibilityState, PolicyResultState, SourceCode
from taaib_workbench.domain.models import (
    ActorContext,
    EvidenceEnvelope,
    PolicyDecision,
    SourceDecision,
    SourcePolicyProfile,
)


class PolicyStore(ABC):
    @abstractmethod
    async def list(self) -> List[SourcePolicyProfile]:
        raise NotImplementedError

    @abstractmethod
    async def get(self, source: SourceCode) -> SourcePolicyProfile:
        raise NotImplementedError

    @abstractmethod
    async def put(self, profile: SourcePolicyProfile) -> SourcePolicyProfile:
        raise NotImplementedError


class InMemoryPolicyStore(PolicyStore):
    def __init__(self, profiles: Iterable[SourcePolicyProfile] | None = None) -> None:
        profiles = profiles or [SourcePolicyProfile(source=s) for s in SourceCode]
        self._profiles: Dict[SourceCode, SourcePolicyProfile] = {p.source: p for p in profiles}

    async def list(self) -> List[SourcePolicyProfile]:
        return [p.model_copy(deep=True) for p in self._profiles.values()]

    async def get(self, source: SourceCode) -> SourcePolicyProfile:
        return self._profiles.get(source, SourcePolicyProfile(source=source)).model_copy(deep=True)

    async def put(self, profile: SourcePolicyProfile) -> SourcePolicyProfile:
        self._profiles[profile.source] = profile.model_copy(deep=True)
        return profile.model_copy(deep=True)


def _redact_path(data: dict, dotted_path: str) -> bool:
    """Redact a dotted field path in-place. Supports dictionaries only by design.

    This is intentionally conservative; complex list paths should be handled by a
    source-specific normalizer or the existing Enforcement module.
    """
    parts = [p for p in dotted_path.split(".") if p]
    if not parts:
        return False
    cursor = data
    for part in parts[:-1]:
        value = cursor.get(part)
        if not isinstance(value, dict):
            return False
        cursor = value
    leaf = parts[-1]
    if leaf in cursor:
        cursor[leaf] = "[REDACTED]"
        return True
    return False


class SourcePolicyService:
    """Mechanical source eligibility, field redaction and freshness policy.

    This does NOT replace the existing Enforcement module. It protects adapter
    boundaries before evidence enters the 7-module flow; Enforcement remains the
    authority for final safety/evidence sufficiency and release decisions.
    """

    def __init__(self, store: PolicyStore) -> None:
        self.store = store

    async def evaluate_selection(
        self,
        decision: SourceDecision,
        actor: ActorContext,
    ) -> tuple[SourceDecision, List[PolicyDecision]]:
        profile = await self.store.get(decision.source)
        out = decision.model_copy(deep=True)
        decisions: List[PolicyDecision] = []

        if not profile.enabled:
            out.eligible = EligibilityState.INELIGIBLE
            out.policy_result = PolicyResultState.BLOCKED
            decisions.append(PolicyDecision(
                policy_id=f"source:{decision.source.value}:enabled",
                source=decision.source,
                result=PolicyResultState.BLOCKED,
                reason_code="SOURCE_DISABLED",
                message="Source is disabled by workbench source policy.",
            ))
            return out, decisions

        if profile.allowed_roles and not set(profile.allowed_roles).intersection(actor.roles):
            out.eligible = EligibilityState.INELIGIBLE
            out.policy_result = PolicyResultState.BLOCKED
            decisions.append(PolicyDecision(
                policy_id=f"source:{decision.source.value}:role",
                source=decision.source,
                result=PolicyResultState.BLOCKED,
                reason_code="ROLE_NOT_ALLOWED",
                message="Actor role is not permitted to access this source.",
            ))
            return out, decisions

        if profile.allowed_capabilities and decision.capability and decision.capability not in profile.allowed_capabilities:
            out.eligible = EligibilityState.INELIGIBLE
            out.policy_result = PolicyResultState.BLOCKED
            decisions.append(PolicyDecision(
                policy_id=f"source:{decision.source.value}:capability",
                source=decision.source,
                result=PolicyResultState.BLOCKED,
                reason_code="CAPABILITY_NOT_ALLOWED",
                message="Requested source capability is not permitted by workbench source policy.",
            ))
            return out, decisions

        out.eligible = EligibilityState.ELIGIBLE
        out.policy_result = PolicyResultState.ALLOWED
        decisions.append(PolicyDecision(
            policy_id=f"source:{decision.source.value}:access",
            source=decision.source,
            result=PolicyResultState.ALLOWED,
            reason_code="SOURCE_ACCESS_ALLOWED",
            message="Source access is mechanically eligible; existing Enforcement still governs final use.",
        ))
        return out, decisions

    async def apply_to_evidence(
        self,
        evidence: Sequence[EvidenceEnvelope],
    ) -> tuple[List[EvidenceEnvelope], List[PolicyDecision]]:
        output: List[EvidenceEnvelope] = []
        policy_events: List[PolicyDecision] = []
        for item in evidence:
            profile = await self.store.get(item.source)
            clone = item.model_copy(deep=True)
            redacted: List[str] = []
            data = copy.deepcopy(clone.structured_data)
            for field_path in profile.redact_fields:
                if _redact_path(data, field_path):
                    redacted.append(field_path)
            clone.structured_data = data
            if redacted:
                clone.redaction_state = "redacted"
                clone.policy_result = PolicyResultState.REDACTED
                if item.source == SourceCode.ERP and item.structured_data.get("contractVersion") == "1.1":
                    # Source-5 summaries/citations repeat business fields. A data-only
                    # redaction must not leave those values in prompts or replay.
                    clone.summary = "ERP evidence was withheld by the local field policy."
                    clone.structured_data = {"contractVersion": "1.1"}
                    clone.source_ref = "erp-source5:redacted"
                    clone.source_record_id = clone.raw_reference = None
                    clone.citations = []
                    clone.rejected_reason = "ERP_FIELD_POLICY_BLOCK"
                policy_events.append(PolicyDecision(
                    policy_id=f"source:{item.source.value}:redaction",
                    source=item.source,
                    result=PolicyResultState.REDACTED,
                    reason_code="FIELDS_REDACTED",
                    message="Configured protected fields were redacted before evidence packaging.",
                    redacted_fields=redacted,
                ))
            else:
                clone.policy_result = PolicyResultState.ALLOWED

            if profile.max_age_seconds is not None and clone.data_age_seconds is not None:
                if clone.data_age_seconds > profile.max_age_seconds:
                    clone.gaps.append(
                        f"Evidence exceeds configured freshness limit ({profile.max_age_seconds:.0f}s)."
                    )
                    clone.rejected_reason = "STALE_EVIDENCE"
                    clone.contributed = False
                    policy_events.append(PolicyDecision(
                        policy_id=f"source:{item.source.value}:freshness",
                        source=item.source,
                        result=PolicyResultState.BLOCKED,
                        reason_code="STALE_EVIDENCE",
                        message="Evidence exceeded configured maximum age and should not contribute.",
                    ))
            output.append(clone)
        return output, policy_events

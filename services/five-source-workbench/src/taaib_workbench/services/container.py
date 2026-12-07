from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, Optional

from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.core.settings import AppSettings
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.orchestration.ports import (
    AdminAuthorizerPort,
    ContextAuthorizerPort,
    IdentityPort,
    AnswerComposerPort,
    BoosterPort,
    BucketsPort,
    DirectorPort,
    QueryExecutionPort,
    EnforcementPort,
)
from taaib_workbench.services.health import SourceHealthService
from taaib_workbench.services.invocation import SourceInvocationManager
from taaib_workbench.services.policy import PolicyStore, SourcePolicyService
from taaib_workbench.services.sufficiency import EvidenceSufficiencyService
from taaib_workbench.storage.base import AuditStore


@dataclass
class WorkbenchServices:
    registry: SourceRegistry
    audit_store: AuditStore
    settings: AppSettings = field(default_factory=AppSettings)
    adapters: Dict[SourceCode, SourceAdapter] = field(default_factory=dict)
    policy_store: Optional[PolicyStore] = None
    query_execution: Optional[QueryExecutionPort] = None
    director: Optional[DirectorPort] = None
    buckets: Optional[BucketsPort] = None
    booster: Optional[BoosterPort] = None
    enforcement: Optional[EnforcementPort] = None
    answer_composer: Optional[AnswerComposerPort] = None
    admin_authorizer: Optional[AdminAuthorizerPort] = None
    identity: Optional[IdentityPort] = None
    context_authorizer: Optional[ContextAuthorizerPort] = None

    def policy_service(self) -> SourcePolicyService:
        if self.policy_store is None:
            raise RuntimeError("policy_store is required")
        return SourcePolicyService(self.policy_store)

    def health_service(self) -> SourceHealthService:
        if self.policy_store is None:
            raise RuntimeError("policy_store is required")
        return SourceHealthService(self.registry, self.adapters, self.policy_store)

    def invocation_manager(self) -> SourceInvocationManager:
        return SourceInvocationManager(
            self.adapters,
            self.policy_service(),
            max_parallel_calls=self.settings.max_parallel_source_calls,
        )

    def sufficiency_service(self) -> EvidenceSufficiencyService:
        return EvidenceSufficiencyService()

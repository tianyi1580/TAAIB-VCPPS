from __future__ import annotations

import asyncio
from typing import Dict, List

from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.domain.enums import EligibilityState, SourceCode, SourceLifecycleState
from taaib_workbench.domain.models import ActorContext, ContextSpine, SourceAvailability
from taaib_workbench.services.policy import PolicyStore


class SourceHealthService:
    def __init__(
        self,
        registry: SourceRegistry,
        adapters: Dict[SourceCode, SourceAdapter],
        policy_store: PolicyStore,
    ) -> None:
        self.registry = registry
        self.adapters = adapters
        self.policy_store = policy_store

    async def _one(self, source: SourceCode, context: ContextSpine, actor: ActorContext) -> SourceAvailability:
        descriptor = self.registry.get(source)
        adapter = self.adapters.get(source)
        profile = await self.policy_store.get(source)
        if adapter is None:
            return SourceAvailability(
                source=source,
                available=False,
                configured=False,
                eligible=EligibilityState.INELIGIBLE if not profile.enabled else EligibilityState.UNKNOWN,
                lifecycle_state=SourceLifecycleState.UNAVAILABLE,
                capabilities=descriptor.capabilities,
                health_message="Adapter is not bound to the deployed environment",
                metadata={
                    "displayName": descriptor.display_name,
                    "evidenceDomain": descriptor.evidence_domain,
                    "sourceClass": descriptor.source_class,
                    "contextSpineRequired": descriptor.context_spine_required,
                },
            )
        availability = await adapter.health(context, actor)
        availability.capabilities = descriptor.capabilities
        availability.metadata.update({
            "displayName": descriptor.display_name,
            "evidenceDomain": descriptor.evidence_domain,
            "sourceClass": descriptor.source_class,
            "contextSpineRequired": descriptor.context_spine_required,
        })
        if not profile.enabled:
            availability.eligible = EligibilityState.INELIGIBLE
            availability.lifecycle_state = SourceLifecycleState.BLOCKED
            availability.health_message = "Source is configured but disabled by policy"
        elif profile.allowed_roles and not set(profile.allowed_roles).intersection(actor.roles):
            availability.eligible = EligibilityState.INELIGIBLE
        else:
            availability.eligible = EligibilityState.ELIGIBLE
        return availability

    async def check_all(self, context: ContextSpine, actor: ActorContext) -> List[SourceAvailability]:
        tasks = [self._one(d.source, context, actor) for d in self.registry.list()]
        return list(await asyncio.gather(*tasks))

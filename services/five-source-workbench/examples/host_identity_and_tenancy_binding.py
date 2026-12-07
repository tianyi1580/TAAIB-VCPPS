"""Example only: bind the workbench to existing host identity/tenancy services.

Do not copy the placeholder header names or authorization logic into production. The point of
this example is the integration shape: the workbench consumes the host platform's trusted
identity and selected-vCPPS authorization instead of creating a parallel auth stack.
"""
from __future__ import annotations

from taaib_workbench.domain.models import ActorContext, ContextSpine


class ExistingIdentityBridge:
    def __init__(self, host_identity_service):
        self.host_identity_service = host_identity_service

    async def actor_from_headers(self, headers: dict[str, str]) -> ActorContext:
        # Replace with the existing deployed identity/session API.
        principal = await self.host_identity_service.resolve_from_request_headers(headers)
        if principal is None:
            raise PermissionError("No authenticated principal")
        return ActorContext(
            user_id=str(principal.user_id),
            display_name=getattr(principal, "display_name", None),
            roles=[str(x) for x in getattr(principal, "roles", [])],
        )


class ExistingContextAuthorizationBridge:
    def __init__(self, host_tenancy_service):
        self.host_tenancy_service = host_tenancy_service

    async def assert_context_access(
        self,
        actor: ActorContext,
        context: ContextSpine,
        operation: str,
    ) -> None:
        # Replace with the existing deployed tenant/site/plant/vCPPS authorization API.
        allowed = await self.host_tenancy_service.can_access_vcpps(
            user_id=actor.user_id,
            tenant_id=context.tenant_id,
            site_id=context.site_id,
            plant_id=context.plant_id,
            vcpps_id=context.vcpps_id,
            operation=operation,
        )
        if not allowed:
            raise PermissionError("Selected-vCPPS access denied")


# During host startup/composition after existing services are available:
# services.identity = ExistingIdentityBridge(existing_identity_service)
# services.context_authorizer = ExistingContextAuthorizationBridge(existing_tenancy_service)
# settings.require_host_identity = True            # construct settings with this enabled
# settings.require_context_authorizer = True       # construct settings with this enabled

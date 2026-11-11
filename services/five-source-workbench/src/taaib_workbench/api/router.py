from __future__ import annotations

from typing import List

from fastapi import APIRouter, HTTPException, Query, Request

from taaib_workbench.domain.enums import EligibilityState, SourceCode
from taaib_workbench.domain.models import (
    ActorContext,
    ContextSpine,
    PolicyUpdateRequest,
    QueryExecutionResponse,
    QueryPlanResponse,
    QueryRequest,
    ReplayRecord,
    SourceAvailability,
    SourceDecision,
    SourcePlan,
    SourcePolicyProfile,
    SourceTestRequest,
    SourceTestResponse,
    WorkbenchStatus,
)
from taaib_workbench.services.container import WorkbenchServices
from taaib_workbench.orchestration.ports import QueryExecutionPort
from taaib_workbench.services.execution import IntegrationNotReady, WorkbenchExecutionService
from taaib_workbench.core.ids import new_correlation_id
from taaib_workbench.integration.ws_a_security import HostAccessError


def _host_access_error(exc: HostAccessError) -> HTTPException:
    messages = {
        "IDENTITY_UNAUTHORIZED": "A valid platform session is required.",
        "CONTEXT_UNAUTHORIZED": "Access to the selected context is denied.",
        "CONTEXT_CHECK_UNAVAILABLE": "Cannot verify context access right now.",
    }
    return HTTPException(status_code=exc.status_code, detail={
        "code": exc.code,
        "message": messages[exc.code],
        "correlation_id": new_correlation_id(),
        "state": "UNAVAILABLE" if exc.status_code == 503 else "BLOCKED",
    })


def _source_code(value: str) -> SourceCode:
    try:
        return SourceCode(value.upper())
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Unknown source code") from exc


def _execution(services: WorkbenchServices) -> QueryExecutionPort | WorkbenchExecutionService:
    if services.query_execution is not None:
        return services.query_execution
    if services.director is None:
        raise IntegrationNotReady("Existing Agentic Director is not bound; Workbench execution is unavailable.")
    return WorkbenchExecutionService(
        settings=services.settings,
        health=services.health_service(),
        invocation=services.invocation_manager(),
        source_policy=services.policy_service(),
        sufficiency=services.sufficiency_service(),
        audit_store=services.audit_store,
        director=services.director,
        buckets=services.buckets,
        booster=services.booster,
        enforcement=services.enforcement,
        answer_composer=services.answer_composer,
    )


async def _resolve_actor(
    services: WorkbenchServices,
    request: Request,
    supplied: ActorContext | None = None,
) -> ActorContext:
    """Resolve actor identity from the host platform when a binding is supplied.

    The body-supplied actor exists only as a compatibility/development fallback. Production
    integrations should bind ``IdentityPort`` and enable ``require_host_identity`` so role
    claims cannot be spoofed by clients.
    """
    if services.identity is not None:
        try:
            return await services.identity.actor_from_headers(dict(request.headers))
        except HostAccessError as exc:
            raise _host_access_error(exc) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=401, detail="Host identity resolution denied") from exc
    if services.settings.require_host_identity:
        raise HTTPException(
            status_code=503,
            detail="Host identity is required but IdentityPort is not bound",
        )
    return supplied or ActorContext()


async def _authorize_context(
    services: WorkbenchServices,
    actor: ActorContext,
    context: ContextSpine,
    operation: str,
) -> None:
    """Delegate tenant/vCPPS authorization to the existing host platform boundary."""
    if services.context_authorizer is not None:
        try:
            await services.context_authorizer.assert_context_access(actor, context, operation)
            return
        except HostAccessError as exc:
            raise _host_access_error(exc) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail="Selected-vCPPS context access denied") from exc
    if services.settings.require_context_authorizer:
        raise HTTPException(
            status_code=503,
            detail="Context authorization is required but ContextAuthorizerPort is not bound",
        )


async def _assert_admin(services: WorkbenchServices, actor: ActorContext) -> None:
    if services.admin_authorizer is None:
        raise HTTPException(
            status_code=501,
            detail="Admin authorization is not bound. Bind existing platform authorization before using admin policy APIs.",
        )
    try:
        await services.admin_authorizer.assert_workbench_admin(actor)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="Workbench admin authorization denied") from exc


def build_router(services: WorkbenchServices) -> APIRouter:
    """Create a router that can be mounted inside the existing Python service.

    The router intentionally owns no authentication or tenancy model. Instead it can bind
    to the host Intelligence Layer's identity/context authorization ports. This makes the
    seed usable inside the deployed environment without creating a parallel security stack.
    """
    router = APIRouter()

    @router.get("/status", response_model=WorkbenchStatus)
    async def status() -> WorkbenchStatus:
        return WorkbenchStatus(
            release_version=services.settings.release_version,
            service_name=services.settings.service_name,
            adapters_bound=list(services.adapters.keys()),
            execution_bound=services.query_execution is not None,
            director_bound=services.director is not None,
            buckets_bound=services.buckets is not None,
            booster_bound=services.booster is not None,
            enforcement_bound=services.enforcement is not None,
            answer_composer_bound=services.answer_composer is not None,
            identity_bound=services.identity is not None,
            context_authorizer_bound=services.context_authorizer is not None,
            require_host_identity=services.settings.require_host_identity,
            require_context_authorizer=services.settings.require_context_authorizer,
            audit_store="ExistingAgenticBuckets(memory)" if services.query_execution is not None else type(services.audit_store).__name__,
        )

    @router.get("/sources/health", response_model=list[SourceAvailability])
    async def source_health(
        http_request: Request,
        tenant_id: str = Query(min_length=1),
        vcpps_id: str = Query(min_length=1),
        site_id: str | None = None,
        plant_id: str | None = None,
        aas_shell_id: str | None = None,
        aas_path: str | None = None,
        run_id: str | None = None,
    ) -> list[SourceAvailability]:
        context = ContextSpine(
            tenant_id=tenant_id,
            vcpps_id=vcpps_id,
            run_id=run_id,
            site_id=site_id,
            plant_id=plant_id,
            aas_shell_id=aas_shell_id,
            aas_path=aas_path,
        )
        actor = await _resolve_actor(services, http_request)
        await _authorize_context(services, actor, context, "sources.health")
        return await services.health_service().check_all(context, actor)

    @router.post("/query/plan", response_model=QueryPlanResponse)
    async def query_plan(http_request: Request, request: QueryRequest) -> QueryPlanResponse:
        actor = await _resolve_actor(services, http_request, request.actor)
        request = request.model_copy(update={"actor": actor})
        await _authorize_context(services, actor, request.context, "query.plan")
        try:
            return await _execution(services).plan(request)
        except IntegrationNotReady as exc:
            raise HTTPException(status_code=501, detail=str(exc)) from exc

    @router.post("/query/execute", response_model=QueryExecutionResponse)
    async def query_execute(http_request: Request, request: QueryRequest) -> QueryExecutionResponse:
        actor = await _resolve_actor(services, http_request, request.actor)
        request = request.model_copy(update={"actor": actor})
        await _authorize_context(services, actor, request.context, "query.execute")
        try:
            return await _execution(services).execute(request)
        except IntegrationNotReady as exc:
            raise HTTPException(status_code=501, detail=str(exc)) from exc

    @router.get("/evidence/{correlation_id}", response_model=ReplayRecord)
    async def replay(http_request: Request, correlation_id: str) -> ReplayRecord:
        if services.query_execution is not None:
            actor = await _resolve_actor(services, http_request)
            return await services.query_execution.replay(correlation_id, actor)
        record = await services.audit_store.get(correlation_id)
        if record is None:
            raise HTTPException(status_code=404, detail="Replay record not found")
        actor = await _resolve_actor(services, http_request)
        await _authorize_context(services, actor, record.context, "evidence.replay")
        return record

    @router.post("/sources/{source}/test", response_model=SourceTestResponse)
    async def source_test(source: str, http_request: Request, request: SourceTestRequest) -> SourceTestResponse:
        actor = await _resolve_actor(services, http_request, request.actor)
        request = request.model_copy(update={"actor": actor})
        await _authorize_context(services, actor, request.context, "sources.test")
        source_code = _source_code(source)
        adapter = services.adapters.get(source_code)
        descriptor = services.registry.get(source_code)
        if adapter is None:
            health = await services.health_service().check_all(request.context, request.actor)
            availability = next(x for x in health if x.source == source_code)
            return SourceTestResponse(source=source_code, availability=availability)
        availability = await adapter.readiness_test(
            context=request.context,
            actor=request.actor,
            capability=request.capability,
        )
        trace = None
        safe_details = {
            "capabilityRequested": request.capability,
            "advertisedCapabilities": descriptor.capabilities,
        }
        if request.capability:
            plan = SourcePlan(
                intent_class="controlled_source_test",
                decisions=[
                    SourceDecision(
                        source=source_code,
                        eligible=(
                            availability.eligible
                            if availability.eligible != EligibilityState.UNKNOWN
                            else EligibilityState.ELIGIBLE
                        ),
                        selected=True,
                        reason_code="CONTROLLED_READINESS_TEST",
                        rationale="Authorized developer/admin controlled source capability test.",
                        capability=request.capability,
                        parameters=request.parameters,
                        required=False,
                    )
                ],
                plan_version="source-test",
            )
            _, evidence, traces, policy_events, gaps = await services.invocation_manager().execute(
                plan,
                context=request.context,
                actor=request.actor,
                correlation_id=new_correlation_id(),
            )
            trace = traces[0] if traces else None
            safe_details.update(
                {
                    "evidenceCount": len(evidence),
                    "policyResults": [p.reason_code for p in policy_events],
                    "gaps": [g.code for g in gaps],
                }
            )
        return SourceTestResponse(
            source=source_code,
            availability=availability,
            trace=trace,
            safe_details=safe_details,
        )

    @router.get("/admin/policy", response_model=List[SourcePolicyProfile])
    async def policy_list(http_request: Request) -> List[SourcePolicyProfile]:
        actor = await _resolve_actor(services, http_request)
        await _assert_admin(services, actor)
        if services.policy_store is None:
            raise HTTPException(status_code=503, detail="Policy store is not configured")
        return await services.policy_store.list()

    @router.put("/admin/policy/{source}", response_model=SourcePolicyProfile)
    async def policy_update(
        source: str,
        http_request: Request,
        request: PolicyUpdateRequest,
    ) -> SourcePolicyProfile:
        source_code = _source_code(source)
        if source_code != request.profile.source:
            raise HTTPException(status_code=400, detail="Path source and policy profile source do not match")
        actor = await _resolve_actor(services, http_request, request.actor)
        await _assert_admin(services, actor)
        if services.policy_store is None:
            raise HTTPException(status_code=503, detail="Policy store is not configured")
        return await services.policy_store.put(request.profile)

    return router

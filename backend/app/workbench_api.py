"""Internal Workbench ingress to the existing AgenticService.

Uses the same trusted-network/forwarded-identity boundary as the host session
endpoint, and independently rechecks session and live membership on every call.
"""
from fastapi import HTTPException, Request


def mount_agentic_workbench(app, service, *, security=None):
    from taaib_workbench.domain.models import QueryRequest, ContextSpine, QueryPlanResponse, QueryExecutionResponse, ReplayRecord
    from taaib_workbench.integration.ws_a_security import WsASecurity, HostAccessError
    security = security or WsASecurity()
    # Resolve FastAPI annotations in this module without affecting legacy app models.
    async def actor_for(request):
        return await security.actor_from_headers(dict(request.headers))

    def safe_error(exc):
        if isinstance(exc, HostAccessError):
            return HTTPException(exc.status_code, detail=exc.code)
        if isinstance(exc, PermissionError):
            return HTTPException(403, detail="CONTEXT_UNAUTHORIZED")
        return HTTPException(503, detail="AGENTIC_WORKBENCH_UNAVAILABLE")

    async def query(request, body, execute):
        try:
            if len(body.question) > 8192:
                raise HTTPException(422, detail="QUESTION_TOO_LONG")
            actor = await actor_for(request)
            await security.assert_context_access(actor, body.context, "query.execute" if execute else "query.plan")
            if any(getattr(body.context, name) for name in ("aas_shell_id", "aas_path", "module_id", "submodule_id")):
                # The present AAS bindings are plant-level. Preserve a finer
                # selection by blocking until its actual routing is verified.
                raise HTTPException(422, detail="WORKBENCH_SCOPE_MAPPING_UNAVAILABLE")
            body = body.model_copy(update={"actor": actor})
            return await (service.execute_workbench(body) if execute else service.plan_workbench(body))
        except HTTPException:
            raise
        except Exception as exc:
            raise safe_error(exc) from exc

    async def plan(request: Request, body: QueryRequest):
        return await query(request, body, False)

    async def execute(request: Request, body: QueryRequest):
        return await query(request, body, True)

    async def replay(request: Request, correlation_id: str):
        try:
            actor = await actor_for(request)
            state, value = service.workbench_replay(correlation_id)
            if state == "missing":
                raise HTTPException(404, detail="REPLAY_NOT_FOUND")
            # Authorise the recorded scope before saying whether the record expired.
            await security.assert_context_access(actor, value if state == "expired" else value.context, "evidence.replay")
            if state == "expired":
                raise HTTPException(410, detail="REPLAY_EXPIRED")
            return value
        except HTTPException:
            raise
        except Exception as exc:
            raise safe_error(exc) from exc

    app.add_api_route("/internal/workbench/query/plan", plan, methods=["POST"], response_model=QueryPlanResponse)
    app.add_api_route("/internal/workbench/query/execute", execute, methods=["POST"], response_model=QueryExecutionResponse)
    app.add_api_route("/internal/workbench/evidence/{correlation_id}", replay, methods=["GET"], response_model=ReplayRecord)

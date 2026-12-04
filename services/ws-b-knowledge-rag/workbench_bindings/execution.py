"""Authenticated delegation to the existing Agentic query lifecycle; no fallback."""
import os
from urllib.parse import urlsplit, quote
import httpx
from fastapi import HTTPException
from taaib_workbench.domain.models import QueryPlanResponse, QueryExecutionResponse, ReplayRecord
from taaib_workbench.integration.ws_a_security import SessionActor


class ExistingAgenticExecution:
    def __init__(self, *, client=None, base_url=None):
        self.client = client  # injected client is caller-owned
        self.base_url = (base_url or os.getenv("WS_C_BASE_URL", "http://ws-c:8002")).rstrip("/")
        url = urlsplit(self.base_url)
        if url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password or url.query or url.fragment:
            raise ValueError("WS_C_BASE_URL must be a credential-free service URL")

    async def _call(self, path, actor, *, body=None):
        if not isinstance(actor, SessionActor) or not actor._identity_headers:
            raise HTTPException(401, detail="IDENTITY_UNAUTHORIZED")
        timeout_seconds = float(os.getenv("WS_C_QUERY_TIMEOUT_SECONDS", "240"))
        if timeout_seconds <= 0:
            timeout_seconds = 240.0
        kwargs = dict(headers=dict(actor._identity_headers), timeout=timeout_seconds, follow_redirects=False)
        if body is not None:
            kwargs["json"] = body
        async def send(client):
            return await client.request("POST" if body is not None else "GET",
                self.base_url + "/internal/workbench/" + path, **kwargs)
        try:
            if self.client is not None:
                response = await send(self.client)
            else:
                async with httpx.AsyncClient(trust_env=False) as client:
                    response = await send(client)
            if response.status_code != 200:
                code = response.status_code if response.status_code in {401, 403, 404, 410, 422} else 503
                detail = "AGENTIC_WORKBENCH_HTTP_" + str(code)
                try:
                    upstream = response.json().get("detail")
                    if upstream in {"WORKBENCH_SCOPE_MAPPING_UNAVAILABLE", "QUESTION_TOO_LONG",
                                    "REPLAY_NOT_FOUND", "REPLAY_EXPIRED"}:
                        detail = upstream
                except (ValueError, AttributeError, TypeError):
                    pass
                raise HTTPException(code, detail=detail)
            return response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(503, detail="AGENTIC_WORKBENCH_UNAVAILABLE") from exc

    async def _query(self, request, execute):
        # The browser's actor/roles are never accepted as ingress identity or forwarded.
        body = request.model_dump(mode="json", exclude={"actor"})
        data = await self._call("query/execute" if execute else "query/plan", request.actor, body=body)
        model = QueryExecutionResponse if execute else QueryPlanResponse
        try:
            result = model.model_validate(data)
            if result.context != request.context:
                raise ValueError("Response context mismatch")
            if execute and any(e.context != result.context or e.correlation_id != result.correlation_id for e in result.evidence):
                raise ValueError("Response evidence mismatch")
            return result
        except ValueError as exc:
            raise HTTPException(502, detail="AGENTIC_INVALID_RESPONSE") from exc

    async def plan(self, request):
        return await self._query(request, False)

    async def execute(self, request):
        return await self._query(request, True)

    async def replay(self, correlation_id, actor):
        data = await self._call("evidence/" + quote(correlation_id, safe=""), actor)
        try:
            record = ReplayRecord.model_validate(data)
            if record.correlation_id != correlation_id or record.context.tenant_id != actor.tenant_id:
                raise ValueError("Replay context mismatch")
            return record
        except ValueError as exc:
            raise HTTPException(502, detail="AGENTIC_INVALID_RESPONSE") from exc

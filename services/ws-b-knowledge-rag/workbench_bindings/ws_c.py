"""Private HTTP ports to the one existing AgenticService; no local fallbacks."""
from __future__ import annotations
import os
import httpx
from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.services.execution import IntegrationUnavailable
from taaib_workbench.domain.models import SourcePlan, EvidenceEnvelope, PolicyDecision, GapRecord

class WsCClient:
    def __init__(self, client=None):
        self.base_url = os.getenv("WS_C_BASE_URL", "http://ws-c:8002").rstrip("/")
        self.client = client

    async def post(self, path, body, request=None, evidence=()):
        if request:
            tenant, user = request.context.tenant_id, request.actor.user_id
        else:
            from taaib_workbench.integration.ws_a_security import current_host_actor
            actor = current_host_actor.get()
            tenant, user = (actor.tenant_id, actor.user_id) if actor else (None, None)
        if not tenant or not user:
            raise PermissionError("Verified host identity is required")
        from taaib_workbench.integration.ws_a_security import current_host_headers
        # Credentials stay in this request-local header channel, never the JSON/audit path.
        headers = {**(current_host_headers.get() or {}), "X-TAAIB-Tenant-ID": tenant, "X-TAAIB-User-ID": user}
        async def send(client):
            response = await client.post(self.base_url + "/internal/workbench/" + path,
                json=body, headers=headers, timeout=15, follow_redirects=False)
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError("Invalid module response")
            return data
        try:
            if self.client:
                return await send(self.client)
            async with httpx.AsyncClient(trust_env=False) as client:
                return await send(client)
        except (httpx.HTTPError, ValueError) as exc:
            raise IntegrationUnavailable("Existing ws-c module is unavailable") from exc

class WsCDirector:
    def __init__(self, client): self.client = client
    async def plan(self, request, availability):
        data = await self.client.post("plan", {"request": request.model_dump(mode="json"),
            "availability": [a.model_dump(mode="json") for a in availability]}, request)
        try:
            return SourcePlan.model_validate(data)
        except ValueError as exc:
            raise IntegrationUnavailable("Existing ws-c Director returned an invalid plan") from exc

class WsCBuckets:
    def __init__(self, client): self.client = client
    async def retain_evidence_handles(self, correlation_id, evidence):
        from taaib_workbench.integration.ws_a_security import current_host_context
        context = current_host_context.get()
        await self.client.post("buckets/retain", {"correlation_id": correlation_id, "context": context.model_dump(mode="json") if context else None,
            "evidence": [e.model_dump(mode="json") for e in evidence]}, evidence=evidence)

class WsCBooster:
    def __init__(self, client): self.client = client
    async def build_evidence_packet(self, request, evidence):
        return await self.client.post("booster/packet", {"request": request.model_dump(mode="json"),
            "evidence": [e.model_dump(mode="json") for e in evidence]}, request)

class WsCEnforcement:
    def __init__(self, client): self.client = client
    async def evaluate(self, request, plan, evidence):
        data = await self.client.post("enforcement/evaluate", {"request": request.model_dump(mode="json"),
            "plan": plan.model_dump(mode="json"), "evidence": [e.model_dump(mode="json") for e in evidence]}, request)
        try:
            return ([PolicyDecision.model_validate(p) for p in data["policy"]],
                    [GapRecord.model_validate(g) for g in data["gaps"]],
                    [EvidenceEnvelope.model_validate(e) for e in data["evidence"]])
        except (ValueError, KeyError, TypeError) as exc:
            raise IntegrationUnavailable("Existing ws-c Enforcement returned an invalid result") from exc


class WsCSourceAdapter(SourceAdapter):
    """Seed source port facade; actual adapter/normalizer runs once under ws-c Helpers."""
    def __init__(self, client, source):
        self.client, self.source = client, source

    async def health(self, context, actor):
        from taaib_workbench.domain.models import QueryRequest, SourceAvailability
        request = QueryRequest(question="Source readiness", context=context, actor=actor)
        try:
            data = await self.client.post("sources/health", {"request": request.model_dump(mode="json"),
                "source": self.source.value}, request)
            return SourceAvailability.model_validate(data)
        except (IntegrationUnavailable, ValueError):
            return SourceAvailability(source=self.source, available=False, configured=True,
                health_message="Existing source Helpers is unavailable", lifecycle_state="unavailable")

    async def invoke(self, *, capability, context, actor, parameters, correlation_id):
        from taaib_workbench.domain.models import QueryRequest, SourceTrace
        from taaib_workbench.core.ids import new_trace_id
        request = QueryRequest(question=str(parameters.get("question") or "Source evidence"), context=context, actor=actor)
        try:
            data = await self.client.post("sources/invoke", {"request": request.model_dump(mode="json"),
                "source": self.source.value, "capability": capability, "parameters": parameters,
                "correlation_id": correlation_id}, request)
            return [EvidenceEnvelope.model_validate(e) for e in data["evidence"]], SourceTrace.model_validate(data["trace"])
        except (IntegrationUnavailable, ValueError, KeyError, TypeError):
            return [], SourceTrace(trace_id=new_trace_id(), correlation_id=correlation_id, source=self.source,
                capability=capability, action="invoke", status="unavailable", error_code="HELPERS_UNAVAILABLE",
                safe_message="Existing source Helpers is unavailable")

    async def readiness_test(self, *, context, actor, capability=None):
        return await self.health(context, actor)

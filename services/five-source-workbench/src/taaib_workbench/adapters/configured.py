from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.adapters.transport import AdapterTransport, TransportRequest
from taaib_workbench.core.hashing import stable_hash
from taaib_workbench.core.ids import new_trace_id
from taaib_workbench.domain.enums import EligibilityState, SourceCode, SourceLifecycleState
from taaib_workbench.domain.models import ActorContext, ContextSpine, EvidenceEnvelope, SourceAvailability, SourceTrace, utc_now
from taaib_workbench.normalization.base import EvidenceNormalizer


# The Five-Source Workbench is an evidence plane, not an agency/write plane.
# POST is allowed because many search/query/analytics APIs are read-semantic POSTs.
SAFE_SOURCE_METHODS = frozenset({"GET", "HEAD", "POST"})


def is_safe_source_method(method: str) -> bool:
    return method.upper() in SAFE_SOURCE_METHODS


@dataclass(frozen=True)
class CapabilityBinding:
    capability: str
    method: str = "POST"
    path: str = ""
    operation: str = ""
    query_fields: List[str] = field(default_factory=list)
    # Query parameter or header name -> ContextSpine field. The context is already
    # authorized for the caller when an adapter runs, so these values are trusted.
    context_query: Dict[str, str] = field(default_factory=dict)
    context_headers: Dict[str, str] = field(default_factory=dict)
    timeout_seconds: float = 15.0


class ConfiguredSourceAdapter(SourceAdapter):
    """Concrete adapter driven by configuration rather than assumed production routes."""

    def __init__(
        self,
        *,
        source: SourceCode,
        display_name: str,
        capabilities: List[str],
        transport: AdapterTransport,
        normalizer: EvidenceNormalizer,
        base_url: str = "",
        bindings: Optional[Dict[str, CapabilityBinding]] = None,
        static_headers: Optional[Dict[str, str]] = None,
        health_binding: Optional[CapabilityBinding] = None,
        health_timeout_seconds: float = 5.0,
    ) -> None:
        self.source = source
        self.display_name = display_name
        self.capabilities = capabilities
        self.transport = transport
        self.normalizer = normalizer
        self.base_url = base_url
        self.bindings = bindings or {}
        self.static_headers = static_headers or {}
        self.health_binding = health_binding
        self.health_timeout_seconds = health_timeout_seconds

    def configured(self) -> bool:
        # Callable transports may not require base_url/path; any capability binding is sufficient.
        return bool(self.bindings) or bool(self.base_url)

    def _context_payload(self, context: ContextSpine) -> Dict[str, Any]:
        return context.model_dump(mode="json", exclude_none=True)

    async def health(self, context: ContextSpine, actor: ActorContext) -> SourceAvailability:
        start = time.perf_counter()
        configured = self.configured()
        if not configured:
            return SourceAvailability(
                source=self.source,
                available=False,
                configured=False,
                eligible=EligibilityState.UNKNOWN,
                lifecycle_state=SourceLifecycleState.UNAVAILABLE,
                capabilities=self.capabilities,
                health_message="Source adapter has no deployed binding yet",
                latency_ms=0,
            )

        binding = self.health_binding
        if binding is None:
            # Configuration-level readiness only. This avoids inventing a /health path.
            return SourceAvailability(
                source=self.source,
                available=True,
                configured=True,
                eligible=EligibilityState.UNKNOWN,
                lifecycle_state=SourceLifecycleState.READY,
                capabilities=self.capabilities,
                health_message="Configured; no source-specific health operation was supplied",
                latency_ms=int((time.perf_counter() - start) * 1000),
                metadata={"probeMode": "configuration"},
            )

        if not is_safe_source_method(binding.method):
            return SourceAvailability(
                source=self.source,
                available=False,
                configured=True,
                eligible=EligibilityState.UNKNOWN,
                lifecycle_state=SourceLifecycleState.BLOCKED,
                capabilities=self.capabilities,
                health_message=f"Unsafe source method {binding.method.upper()} is blocked by the evidence-plane boundary",
                latency_ms=int((time.perf_counter() - start) * 1000),
                metadata={"probeMode": "blocked", "reasonCode": "UNSAFE_SOURCE_METHOD"},
            )

        body = {"context": self._context_payload(context)}
        response = await self.transport.execute(TransportRequest(
            method=binding.method,
            operation=binding.operation or binding.capability,
            path=binding.path,
            base_url=self.base_url,
            headers=self.static_headers,
            body=body,
            timeout_seconds=min(binding.timeout_seconds, self.health_timeout_seconds),
        ))
        elapsed = int((time.perf_counter() - start) * 1000)
        return SourceAvailability(
            source=self.source,
            available=response.ok,
            configured=True,
            eligible=EligibilityState.UNKNOWN,
            lifecycle_state=SourceLifecycleState.READY if response.ok else SourceLifecycleState.UNAVAILABLE,
            capabilities=self.capabilities,
            health_message="Health/readiness probe succeeded" if response.ok else response.safe_error,
            latency_ms=elapsed,
            metadata={"probeMode": "active", "statusCode": response.status_code},
        )

    async def invoke(
        self,
        *,
        capability: str,
        context: ContextSpine,
        actor: ActorContext,
        parameters: Dict[str, Any],
        correlation_id: str,
    ) -> tuple[List[EvidenceEnvelope], SourceTrace]:
        started = utc_now()
        start = time.perf_counter()
        binding = self.bindings.get(capability)
        trace = SourceTrace(
            trace_id=new_trace_id(),
            correlation_id=correlation_id,
            source=self.source,
            capability=capability,
            action="invoke",
            endpoint_or_tool=None,
            parameters_hash=stable_hash({"context": self._context_payload(context), "parameters": parameters}),
            status="started",
            started_at=started,
        )
        if capability not in self.capabilities:
            trace.status = "blocked"
            trace.error_code = "UNSUPPORTED_CAPABILITY"
            trace.safe_message = f"{self.display_name} does not advertise capability {capability}"
            trace.finished_at = utc_now()
            return [], trace
        if binding is None:
            trace.status = "unavailable"
            trace.error_code = "CAPABILITY_NOT_BOUND"
            trace.safe_message = f"Capability {capability} has not been bound to the deployed source"
            trace.finished_at = utc_now()
            return [], trace

        if not is_safe_source_method(binding.method):
            trace.status = "blocked"
            trace.error_code = "UNSAFE_SOURCE_METHOD"
            trace.safe_message = (
                f"HTTP method {binding.method.upper()} is blocked: the Five-Source Workbench is read/evidence oriented"
            )
            trace.finished_at = utc_now()
            return [], trace

        query: Dict[str, Any] = {}
        body_params = dict(parameters)
        for key in binding.query_fields:
            if key in body_params:
                query[key] = body_params.pop(key)
        scope = self._context_payload(context)
        for key, context_field in binding.context_query.items():
            if scope.get(context_field) not in (None, ""):
                query[key] = scope[context_field]
        headers = dict(self.static_headers)
        for name, context_field in binding.context_headers.items():
            if scope.get(context_field) not in (None, ""):
                headers[name] = str(scope[context_field])

        body = {
            "context": self._context_payload(context),
            "actor": actor.model_dump(mode="json", exclude_none=True),
            "parameters": body_params,
        }
        trace.endpoint_or_tool = binding.path or binding.operation or capability
        response = await self.transport.execute(TransportRequest(
            method=binding.method,
            operation=binding.operation or capability,
            path=binding.path,
            base_url=self.base_url,
            headers=headers,
            query=query,
            body=body,
            timeout_seconds=binding.timeout_seconds,
        ))
        trace.latency_ms = int((time.perf_counter() - start) * 1000)
        trace.finished_at = utc_now()
        if not response.ok:
            trace.status = "error"
            trace.error_code = f"UPSTREAM_{response.status_code}"
            trace.safe_message = response.safe_error
            return [], trace

        evidence = self.normalizer.normalize(
            payload=response.data,
            capability=capability,
            context=context,
            correlation_id=correlation_id,
            source_ref=trace.endpoint_or_tool or capability,
        )
        trace.status = "success" if evidence else "no_data"
        trace.record_count = len(evidence)
        if evidence:
            ages = [e.data_age_seconds for e in evidence if e.data_age_seconds is not None]
            trace.freshness_seconds = max(ages) if ages else None
        elif self.source == SourceCode.RAG_DOCUMENTS and isinstance(response.data, dict):
            searched_scope = response.data.get("searched_scope")
            if isinstance(searched_scope, dict) and (
                "approved_documents" in searched_scope or "indexed_documents" in searched_scope
            ):
                indexed_docs = int(searched_scope.get("indexed_documents") or 0)
                approved_docs = int(searched_scope.get("approved_documents") or 0)
                if approved_docs == 0:
                    trace.error_code = "R_NO_SCOPED_EVIDENCE"
                    trace.safe_message = (
                        f"No approved documents in scope "
                        f"(indexed_documents={indexed_docs}, approved_documents={approved_docs})."
                    )
                else:
                    trace.error_code = "R_NO_MATCH"
                    trace.safe_message = (
                        f"No passage met retrieval threshold across {approved_docs} approved document(s) "
                        f"({indexed_docs} indexed)."
                    )
        if evidence and self.source == SourceCode.RAG_DOCUMENTS and isinstance(response.data, dict):
            searched = response.data.get("searched_scope")
            incomplete = searched.get("incomplete_documents", 0) if isinstance(searched, dict) else 0
            if type(incomplete) is int and incomplete > 0:
                trace.status = "partial"
                trace.error_code = "R_CORPUS_INCOMPLETE"
                trace.safe_message = f"{incomplete} scoped document(s) are not indexed and approved."
        return evidence, trace

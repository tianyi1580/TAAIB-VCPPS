from __future__ import annotations

from typing import Any, Dict, Type

from taaib_workbench.adapters.aas import AASAdapter
from taaib_workbench.adapters.configured import CapabilityBinding, ConfiguredSourceAdapter, is_safe_source_method
from taaib_workbench.adapters.descriptive_ai import DescriptiveAIAdapter
from taaib_workbench.adapters.erp import ERPAdapter
from taaib_workbench.adapters.rag_documents import RAGDocumentsAdapter
from taaib_workbench.adapters.telemetry import TelemetryAdapter
from taaib_workbench.adapters.transport import AdapterTransport, CallableTransport, HttpJsonTransport
from taaib_workbench.core.settings import AppSettings
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.domain.enums import SourceCode


SENSITIVE_STATIC_HEADER_NAMES = frozenset({
    "authorization",
    "proxy-authorization",
    "cookie",
    "set-cookie",
    "x-api-key",
    "api-key",
    "apikey",
    "x-auth-token",
})


def _validate_static_headers(headers: Dict[str, str], source: SourceCode) -> None:
    risky = sorted(k for k in headers if k.lower() in SENSITIVE_STATIC_HEADER_NAMES)
    if risky:
        names = ", ".join(risky)
        raise ValueError(
            f"Static secret-bearing headers are not allowed for source {source.value}: {names}. "
            "Inject short-lived credentials through the host transport/auth layer instead."
        )


def _validate_binding_safety(binding: CapabilityBinding, source: SourceCode) -> None:
    if not is_safe_source_method(binding.method):
        raise ValueError(
            f"Unsafe source binding blocked for {source.value}/{binding.capability}: {binding.method.upper()}. "
            "The Five-Source Adapter Workbench is an evidence/read plane; plant/business writes belong "
            "in a separately governed agency plane."
        )


ADAPTER_CLASSES: Dict[SourceCode, Type[ConfiguredSourceAdapter]] = {
    SourceCode.AAS: AASAdapter,
    SourceCode.TELEMETRY: TelemetryAdapter,
    SourceCode.DESCRIPTIVE_AI: DescriptiveAIAdapter,
    SourceCode.RAG_DOCUMENTS: RAGDocumentsAdapter,
    SourceCode.ERP: ERPAdapter,
}


def _binding_from_dict(capability: str, value: Dict[str, Any], default_timeout: float) -> CapabilityBinding:
    return CapabilityBinding(
        capability=capability,
        method=str(value.get("method", "POST")).upper(),
        path=str(value.get("path", "")),
        operation=str(value.get("operation", capability)),
        query_fields=[str(x) for x in value.get("query_fields", value.get("queryFields", []))],
        context_query={str(k): str(v) for k, v in value.get("context_query", {}).items()},
        context_headers={str(k): str(v) for k, v in value.get("context_headers", {}).items()},
        timeout_seconds=float(value.get("timeout_seconds", value.get("timeoutSeconds", default_timeout))),
    )


def build_configured_adapters(settings: AppSettings, registry: SourceRegistry, *, transport: AdapterTransport | None = None) -> Dict[SourceCode, ConfiguredSourceAdapter]:
    """Build all five adapters from audited deployment configuration.

    No endpoint name is fabricated. A capability is callable only when a binding exists.
    """
    transport = transport or HttpJsonTransport(verify_tls=settings.verify_tls)
    adapters: Dict[SourceCode, ConfiguredSourceAdapter] = {}
    for descriptor in registry.list():
        raw_source = settings.source_capability_bindings.get(descriptor.source.value, {})
        static_headers = settings.source_static_headers.get(descriptor.source.value, {})
        _validate_static_headers(static_headers, descriptor.source)
        bindings: Dict[str, CapabilityBinding] = {}
        health_binding = None
        for capability, value in raw_source.items():
            if not isinstance(value, dict):
                continue
            binding = _binding_from_dict(capability, value, settings.request_timeout_seconds)
            _validate_binding_safety(binding, descriptor.source)
            if capability in {"__health__", "health", "readiness"}:
                health_binding = binding
            else:
                bindings[capability] = binding
        cls = ADAPTER_CLASSES[descriptor.source]
        adapters[descriptor.source] = cls(
            transport=transport,
            base_url=settings.source_base_urls.get(descriptor.source, ""),
            bindings=bindings,
            static_headers=static_headers,
            health_binding=health_binding,
            health_timeout_seconds=settings.health_timeout_seconds,
        )
    return adapters


def build_callable_source_adapter(*, source: SourceCode, registry: SourceRegistry, operations: Dict[str, Any]) -> ConfiguredSourceAdapter:
    """Build a source adapter directly over audited existing Python helpers."""
    descriptor = registry.get(source)
    bindings = {
        capability: CapabilityBinding(capability=capability, operation=capability, path="")
        for capability in operations
        if capability in descriptor.capabilities
    }
    cls = ADAPTER_CLASSES[source]
    return cls(transport=CallableTransport(operations), bindings=bindings)

"""Source transport and policy infrastructure used by existing Agentic Helpers.

This module creates no query controller, identity store or persistence namespace.
"""
from dataclasses import dataclass, replace
import json
import os
from pathlib import Path


@dataclass
class WorkbenchInfrastructure:
    settings: object
    health: object
    invocation: object
    policy: object
    sufficiency: object


def build_workbench_infrastructure():
    from taaib_workbench.adapters.factory import build_configured_adapters
    from taaib_workbench.core.settings import AppSettings
    from taaib_workbench.core.source_registry import SourceRegistry
    from taaib_workbench.domain.enums import SourceCode
    from taaib_workbench.integration.saved_run_descriptive import SavedRunDescriptiveAdapter
    from taaib_workbench.integration.ws_a_security import WsASecurity
    from taaib_workbench.integration.ws_a_telemetry import WsATelemetryAdapter
    from taaib_workbench.integration.erp_source5 import build_source5_adapter
    from taaib_workbench.services.health import SourceHealthService
    from taaib_workbench.services.invocation import SourceInvocationManager
    from taaib_workbench.services.policy import InMemoryPolicyStore, SourcePolicyService
    from taaib_workbench.services.sufficiency import EvidenceSufficiencyService

    settings = AppSettings.from_env()
    if not settings.verify_tls:
        raise ValueError("Platform source TLS verification is required")
    path = Path(os.getenv("WORKBENCH_SOURCE_BINDINGS_FILE", str(Path(__file__).resolve().parents[2] /
        "services/ws-b-knowledge-rag/workbench_bindings/bindings.json")))
    config = json.loads(path.read_text())
    urls = {SourceCode[key]: value for key, value in config.get("base_urls", {}).items()}
    urls.update({key: value for key, value in settings.source_base_urls.items() if value})
    bindings = {SourceCode[key].value: value for key, value in config.get("capability_bindings", {}).items()}
    bindings.update(settings.source_capability_bindings)
    settings = replace(settings, source_base_urls=urls, source_capability_bindings=bindings)
    registry = SourceRegistry()
    adapters = build_configured_adapters(settings, registry)
    security = WsASecurity()
    adapters[SourceCode.TELEMETRY] = WsATelemetryAdapter(security)
    adapters[SourceCode.DESCRIPTIVE_AI] = SavedRunDescriptiveAdapter(security)
    # A server-approved deployment/key mapping is mandatory for ERP activation.
    adapters.pop(SourceCode.ERP, None)
    erp = build_source5_adapter(security)
    if erp is not None:
        adapters[SourceCode.ERP] = erp
    store = InMemoryPolicyStore()
    policy = SourcePolicyService(store)
    return WorkbenchInfrastructure(settings, SourceHealthService(registry, adapters, store),
        SourceInvocationManager(adapters, policy, max_parallel_calls=settings.max_parallel_source_calls),
        policy, EvidenceSufficiencyService())

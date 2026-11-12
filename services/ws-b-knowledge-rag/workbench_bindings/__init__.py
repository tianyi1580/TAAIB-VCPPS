from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Mapping

import httpx

from taaib_workbench.core.settings import AppSettings
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.services.container import WorkbenchServices
from taaib_workbench.services.factory import build_seed_services
from taaib_workbench.integration.saved_run_descriptive import SavedRunDescriptiveAdapter
from taaib_workbench.integration.erp_source5 import build_source5_adapter
from taaib_workbench.integration.ws_a_security import bind_ws_a_security
from taaib_workbench.integration.ws_a_telemetry import WsATelemetryAdapter
from .utils import normalize_source_code

logger = logging.getLogger(__name__)

REQUIRED_PRODUCTION_SWITCHES = (
    "TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY",
    "TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER",
    "TAAIB_WORKBENCH_VERIFY_TLS",
)


def assert_production_security_switches(environ: Mapping[str, str] | None = None) -> None:
    """Enforce CP05 §9 / DEP-01 fail-closed startup switches when running in production."""
    env = os.environ if environ is None else environ
    env_mode = (env.get("TAAIB_WORKBENCH_ENVIRONMENT") or "").strip().lower()
    if env_mode != "production":
        return
    missing = [
        name
        for name in REQUIRED_PRODUCTION_SWITCHES
        if (env.get(name) or "").strip().lower() not in {"1", "true", "yes", "on"}
    ]
    if missing:
        raise RuntimeError(
            "Production startup requires explicit true CP05 §9 security switches: "
            + ", ".join(missing)
        )


def build_platform_workbench_services(*, host_client: httpx.AsyncClient | None = None, agentic_client: httpx.AsyncClient | None = None) -> WorkbenchServices:
    """Build WorkbenchServices configured for the TAAIB platform stack."""
    assert_production_security_switches()
    bindings_file = Path(__file__).resolve().parent / "bindings.json"
    source_bindings = {}
    base_urls = {}

    if bindings_file.exists():
        try:
            with open(bindings_file, "r", encoding="utf-8") as f:
                cfg = json.load(f)
                raw_bindings = cfg.get("capability_bindings", {})
                for k, v in raw_bindings.items():
                    code = normalize_source_code(k)
                    if code and isinstance(v, dict):
                        source_bindings[code.value] = v

                raw_urls = cfg.get("base_urls", {})
                for k, v in raw_urls.items():
                    code = normalize_source_code(k)
                    if code:
                        base_urls[code] = v
        except Exception as exc:
            logger.warning(f"Could not load bindings.json: {exc}")

    # Build settings with environment overrides
    from dataclasses import replace

    settings = AppSettings.from_env()
    updates = {}
    if source_bindings:
        updates["source_capability_bindings"] = source_bindings
    if base_urls:
        updates["source_base_urls"] = base_urls

    settings = replace(settings, **updates)

    services = build_seed_services(settings)

    # Bind host platform ports
    # The platform boundary always requires a verified session and live membership.
    # host_client is caller-owned and permits isolated transport tests of this factory.
    security = bind_ws_a_security(services, client=host_client)
    services.adapters[SourceCode.TELEMETRY] = WsATelemetryAdapter(security)
    services.adapters[SourceCode.DESCRIPTIVE_AI] = SavedRunDescriptiveAdapter(security)
    services.adapters.pop(SourceCode.ERP, None)
    erp = build_source5_adapter(security)
    if erp is not None:
        services.adapters[SourceCode.ERP] = erp
    from .execution import ExistingAgenticExecution
    services.query_execution = ExistingAgenticExecution(client=agentic_client)
    # Source diagnostics stay local; query plan/execute/replay delegate to ws-c.
    # No competing Director or development execution ports are installed.

    return services

from __future__ import annotations

import json
import logging
from pathlib import Path

import httpx

from taaib_workbench.core.settings import AppSettings
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.services.container import WorkbenchServices
from taaib_workbench.services.factory import build_seed_services
from taaib_workbench.integration.ws_a_security import bind_ws_a_security
from taaib_workbench.integration.ws_a_telemetry import WsATelemetryAdapter
from taaib_workbench.development.stubs import (
    DevelopmentAnswerComposer,
    DevelopmentBooster,
    DevelopmentBuckets,
    DevelopmentEnforcement,
)

from .director import WsDDirectorAdapter
from .utils import normalize_source_code

logger = logging.getLogger(__name__)


def build_platform_workbench_services(*, host_client: httpx.AsyncClient | None = None) -> WorkbenchServices:
    """Build WorkbenchServices configured for the TAAIB platform stack."""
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
    services.director = WsDDirectorAdapter()

    # Development stubs until the workbench runs through the existing seven-module path.
    services.buckets = DevelopmentBuckets()
    services.booster = DevelopmentBooster()
    services.enforcement = DevelopmentEnforcement()
    services.answer_composer = DevelopmentAnswerComposer()

    return services

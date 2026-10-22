from __future__ import annotations

import json
import logging
import os
from pathlib import Path

from taaib_workbench.core.settings import AppSettings
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.services.container import WorkbenchServices
from taaib_workbench.services.factory import build_seed_services
from taaib_workbench.development.stubs import (
    DevelopmentAnswerComposer,
    DevelopmentBooster,
    DevelopmentBuckets,
    DevelopmentEnforcement,
)

from .identity import HostIdentityAdapter
from .context import HostContextAuthorizer
from .director import WsDDirectorAdapter
from .utils import normalize_source_code

logger = logging.getLogger(__name__)


def build_platform_workbench_services() -> WorkbenchServices:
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

    updates["require_host_identity"] = os.getenv("TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY", "false").lower() in {"1", "true", "yes"}
    updates["require_context_authorizer"] = os.getenv("TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER", "false").lower() in {"1", "true", "yes"}

    settings = replace(settings, **updates)

    services = build_seed_services(settings)

    # Bind host platform ports
    services.identity = HostIdentityAdapter()
    services.context_authorizer = HostContextAuthorizer()
    services.director = WsDDirectorAdapter()

    # Seven-module compatibility stubs (to be connected to live ws-d endpoints in Phase B)
    services.buckets = DevelopmentBuckets()
    services.booster = DevelopmentBooster()
    services.enforcement = DevelopmentEnforcement()
    services.answer_composer = DevelopmentAnswerComposer()

    return services

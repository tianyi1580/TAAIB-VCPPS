from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from typing import Any, Dict

from taaib_workbench.domain.enums import SourceCode


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def _env_int(name: str, default: int) -> int:
    value = _env(name)
    return int(value) if value else default


def _env_float(name: str, default: float) -> float:
    value = _env(name)
    return float(value) if value else default


def _env_bool(name: str, default: bool = False) -> bool:
    value = _env(name)
    if not value:
        return default
    return value.lower() in {"1", "true", "yes", "on"}


def _env_json(name: str, default: Any) -> Any:
    value = _env(name)
    if not value:
        return default
    try:
        return json.loads(value)
    except json.JSONDecodeError as exc:
        raise ValueError(f"{name} must be valid JSON") from exc


@dataclass(frozen=True)
class AppSettings:
    """Non-invasive settings for mounting the workbench into the deployed service.

    The seed intentionally does not assume production endpoint names. Team 6347 should
    fill `source_capability_bindings` after auditing the currently deployed helpers/routes.
    """

    api_prefix: str = "/api/intelligence"
    service_name: str = "taaib-five-source-workbench"
    release_version: str = "seed-v1.0.0"
    ui_version: str = "seed-v1.0.0"
    model_route: str = "existing-agentic-layer"

    # Production hardening hooks. The host Intelligence Layer can resolve identity and
    # authorize selected-vCPPS context using existing auth/tenancy services. Defaults
    # remain permissive for the isolated seed so it can be grafted incrementally.
    require_host_identity: bool = False
    require_context_authorizer: bool = False

    request_timeout_seconds: float = 15.0
    health_timeout_seconds: float = 5.0
    max_parallel_source_calls: int = 5
    verify_tls: bool = True

    audit_store: str = "memory"
    mongo_uri: str = ""
    mongo_database: str = ""
    mongo_collection: str = "agentic_evidence_replay"

    source_base_urls: Dict[SourceCode, str] = field(default_factory=dict)
    # Shape: {"A": {"resolve_asset": {"method":"POST","path":"/actual/path"}}, ...}
    source_capability_bindings: Dict[str, Dict[str, Dict[str, Any]]] = field(default_factory=dict)
    # Optional source headers containing non-secret static values only. Secrets should be
    # injected by the deployed auth/integration layer, not surfaced to the UI or audit log.
    source_static_headers: Dict[str, Dict[str, str]] = field(default_factory=dict)

    @classmethod
    def from_env(cls) -> "AppSettings":
        return cls(
            api_prefix=_env("TAAIB_WORKBENCH_API_PREFIX", "/api/intelligence"),
            service_name=_env("TAAIB_WORKBENCH_SERVICE_NAME", "taaib-five-source-workbench"),
            release_version=_env("TAAIB_WORKBENCH_RELEASE_VERSION", "seed-v1.0.0"),
            ui_version=_env("TAAIB_WORKBENCH_UI_VERSION", "seed-v1.0.0"),
            model_route=_env("TAAIB_WORKBENCH_MODEL_ROUTE", "existing-agentic-layer"),
            require_host_identity=_env_bool("TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY", False),
            require_context_authorizer=_env_bool("TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER", False),
            request_timeout_seconds=_env_float("TAAIB_WORKBENCH_REQUEST_TIMEOUT_SECONDS", 15.0),
            health_timeout_seconds=_env_float("TAAIB_WORKBENCH_HEALTH_TIMEOUT_SECONDS", 5.0),
            max_parallel_source_calls=_env_int("TAAIB_WORKBENCH_MAX_PARALLEL_SOURCE_CALLS", 5),
            verify_tls=_env_bool("TAAIB_WORKBENCH_VERIFY_TLS", True),
            audit_store=_env("TAAIB_WORKBENCH_AUDIT_STORE", "memory"),
            mongo_uri=_env("TAAIB_WORKBENCH_MONGO_URI"),
            mongo_database=_env("TAAIB_WORKBENCH_MONGO_DATABASE"),
            mongo_collection=_env("TAAIB_WORKBENCH_MONGO_COLLECTION", "agentic_evidence_replay"),
            source_base_urls={
                SourceCode.AAS: _env("TAAIB_SOURCE_AAS_BASE_URL"),
                SourceCode.TELEMETRY: _env("TAAIB_SOURCE_TELEMETRY_BASE_URL"),
                SourceCode.DESCRIPTIVE_AI: _env("TAAIB_SOURCE_DAI_BASE_URL"),
                SourceCode.RAG_DOCUMENTS: _env("TAAIB_SOURCE_RAG_BASE_URL"),
                SourceCode.ERP: _env("TAAIB_SOURCE_ERP_BASE_URL"),
            },
            source_capability_bindings=_env_json("TAAIB_SOURCE_CAPABILITY_BINDINGS_JSON", {}),
            source_static_headers=_env_json("TAAIB_SOURCE_STATIC_HEADERS_JSON", {}),
        )

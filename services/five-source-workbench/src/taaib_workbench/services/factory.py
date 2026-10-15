from __future__ import annotations

from taaib_workbench.adapters.factory import build_configured_adapters
from taaib_workbench.core.settings import AppSettings
from taaib_workbench.core.source_registry import SourceRegistry
from taaib_workbench.services.container import WorkbenchServices
from taaib_workbench.services.policy import InMemoryPolicyStore
from taaib_workbench.storage.memory import InMemoryAuditStore
from taaib_workbench.storage.mongo import MongoAuditStore


def build_seed_services(settings: AppSettings | None = None) -> WorkbenchServices:
    """Create infrastructure services without binding the existing 7-module ports.

    Production code should build this object and then inject the actual Director,
    Buckets, Booster, Enforcement and answer-composition bindings discovered during
    the baseline audit.
    """
    settings = settings or AppSettings.from_env()
    registry = SourceRegistry()
    adapters = build_configured_adapters(settings, registry)
    if settings.audit_store.lower() == "mongo":
        audit_store = MongoAuditStore(settings.mongo_uri, settings.mongo_database, settings.mongo_collection)
    else:
        audit_store = InMemoryAuditStore()
    return WorkbenchServices(
        registry=registry,
        audit_store=audit_store,
        settings=settings,
        adapters=adapters,
        policy_store=InMemoryPolicyStore(),
    )

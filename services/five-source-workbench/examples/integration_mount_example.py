"""Illustrative graft into the EXISTING FastAPI Intelligence Layer service.

Replace every example module/function and source binding with the actual deployed names
found during Team 6347's baseline audit. Do not create a second production startup path.
"""

from taaib_workbench.adapters import build_callable_source_adapter
from taaib_workbench.core.settings import AppSettings
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.integration.mount import mount_workbench
from taaib_workbench.orchestration import ExistingModuleBindings, bind_existing_modules
from taaib_workbench.services.factory import build_seed_services


def attach_five_source_workbench(existing_fastapi_app, *, existing_rag_search, existing_rag_get_card):
    settings = AppSettings.from_env()
    services = build_seed_services(settings)

    # Prefer direct helper binding when the inherited RAG helpers already run in-process.
    services.adapters[SourceCode.RAG_DOCUMENTS] = build_callable_source_adapter(
        source=SourceCode.RAG_DOCUMENTS,
        registry=services.registry,
        operations={
            "search": existing_rag_search,
            "get_card": existing_rag_get_card,
        },
    )

    # EXAMPLE NAMES ONLY. Use audited current module:function names.
    bind_existing_modules(
        services,
        ExistingModuleBindings(
            director_plan="your_current_code.director:plan",
            buckets_retain="your_current_code.buckets:retain_evidence_handles",
            booster_build_packet="your_current_code.booster:build_evidence_packet",
            enforcement_evaluate="your_current_code.enforcement:evaluate",
            answer_compose="your_current_code.storygame:compose",
        ),
    )

    # Bind the current platform's admin authorization to services.admin_authorizer.
    # Do not enable policy mutation without it.

    mount_workbench(existing_fastapi_app, services)
    return services

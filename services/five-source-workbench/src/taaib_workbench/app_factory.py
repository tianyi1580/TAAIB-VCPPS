from __future__ import annotations

from fastapi import FastAPI

from taaib_workbench.core.settings import AppSettings
from taaib_workbench.development.stubs import (
    DevelopmentAdminAuthorizer,
    DevelopmentAnswerComposer,
    DevelopmentBooster,
    DevelopmentBuckets,
    DevelopmentDirector,
    DevelopmentEnforcement,
)
from taaib_workbench.integration.mount import mount_workbench
from taaib_workbench.services.factory import build_seed_services


def create_development_app() -> FastAPI:
    """Standalone shell for local seed testing only.

    Production integration must mount the router into the existing service and replace
    every Development* port with the deployed seven-module implementation.
    """
    settings = AppSettings.from_env()
    app = FastAPI(title="TAAIB Five-Source Adapter Workbench Seed")
    services = build_seed_services(settings)
    services.director = DevelopmentDirector(services.registry)
    services.buckets = DevelopmentBuckets()
    services.booster = DevelopmentBooster()
    services.enforcement = DevelopmentEnforcement()
    services.answer_composer = DevelopmentAnswerComposer()
    services.admin_authorizer = DevelopmentAdminAuthorizer()
    mount_workbench(app, services)
    return app

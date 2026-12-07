from __future__ import annotations

from fastapi import FastAPI

from taaib_workbench.api.router import build_router
from taaib_workbench.services.container import WorkbenchServices


def mount_workbench(app: FastAPI, services: WorkbenchServices, *, prefix: str | None = None) -> FastAPI:
    """Mount the workbench into the already-deployed Python service.

    This function does not create auth, tenancy, startup or migration behavior. Those
    remain owned by the host service. Route-level policies should inherit host middleware.
    """
    app.include_router(
        build_router(services),
        prefix=prefix or services.settings.api_prefix,
        tags=["Five-Source Adapter Workbench"],
    )
    return app

"""Example: run the Version 2 matrix against audited existing Python bindings.

Set module:function specs only after Team 6347 has mapped the deployed implementation.
This example does not assume endpoint/module names and does not change application startup.
"""
from __future__ import annotations

import asyncio
import os

from taaib_workbench.orchestration.bindings import ExistingModuleBindings
from taaib_workbench.orchestration.bridges import bind_existing_modules
from taaib_workbench.regression.matrix import load_question_matrix
from taaib_workbench.regression.runner import MatrixRegressionRunner
from taaib_workbench.services.execution import WorkbenchExecutionService
from taaib_workbench.services.factory import build_seed_services


def execution_service(services) -> WorkbenchExecutionService:
    return WorkbenchExecutionService(
        settings=services.settings,
        health=services.health_service(),
        invocation=services.invocation_manager(),
        source_policy=services.policy_service(),
        sufficiency=services.sufficiency_service(),
        audit_store=services.audit_store,
        director=services.director,
        buckets=services.buckets,
        booster=services.booster,
        enforcement=services.enforcement,
        answer_composer=services.answer_composer,
    )


async def main() -> None:
    services = build_seed_services()
    bind_existing_modules(services, ExistingModuleBindings(
        director_plan=os.environ["TAAIB_EXISTING_DIRECTOR_BINDING"],
        buckets_retain=os.getenv("TAAIB_EXISTING_BUCKETS_BINDING", ""),
        booster_build_packet=os.getenv("TAAIB_EXISTING_BOOSTER_BINDING", ""),
        enforcement_evaluate=os.getenv("TAAIB_EXISTING_ENFORCEMENT_BINDING", ""),
        answer_compose=os.getenv("TAAIB_EXISTING_ANSWER_BINDING", ""),
    ))
    execution = execution_service(services)
    matrix = load_question_matrix()
    report = await MatrixRegressionRunner(
        matrix,
        plan_callable=execution.plan,
        execute_callable=execution.execute,
        mode="existing-python-bindings",
    ).run(execute=False)
    print(report.model_dump_json(indent=2))


if __name__ == "__main__":
    asyncio.run(main())

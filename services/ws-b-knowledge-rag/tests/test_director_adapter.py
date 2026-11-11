"""The ws-c execution binding serializes workflow scope and never substitutes a local plan."""
import json
import sys
from pathlib import Path

import httpx
import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from workbench_bindings.execution import ExistingAgenticExecution
from taaib_workbench.domain.models import ContextSpine, QueryRequest
from taaib_workbench.integration.ws_a_security import SessionActor


def _actor(headers: dict[str, str] | None = None) -> SessionActor:
    actor = SessionActor(
        user_id="operator-a",
        tenant_id="tenant-a",
        roles=[],
    )
    actor._identity_headers.update(headers or {"authorization": "Bearer synthetic-not-a-real-token"})
    return actor


def _request(question: str, context: ContextSpine, headers: dict[str, str] | None = None) -> QueryRequest:
    return QueryRequest(question=question, context=context).model_copy(update={"actor": _actor(headers)})


async def test_plan_request_encodes_workflow_and_uses_private_route():
    context = ContextSpine(
        tenant_id="tenant-a",
        vcpps_id="line-01",
        run_id="run-1",
        time_window={"start": "2026-11-01T00:00:00Z", "end": "2026-11-02T00:00:00Z"},
    )
    request = _request("What does the manual say?", context)

    def host(req):
        body = json.loads(req.content)
        assert req.url.path == "/internal/workbench/query/plan"
        assert "actor" not in body
        assert body["context"]["run_id"] == "run-1"
        window = body["context"]["time_window"]
        assert window["start"].startswith("2026-11-01T00:00:00")
        assert window["end"].startswith("2026-11-02T00:00:00")
        return httpx.Response(
            200,
            json={
                "correlation_id": "corr-1",
                "request_id": "req-1",
                "context": context.model_dump(mode="json"),
                "availability": [],
                "plan": {"intent_class": "manual_lookup", "decisions": [], "plan_version": "ws-c-v1"},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as client:
        response = await ExistingAgenticExecution(client=client).plan(request)
        assert response.plan.plan_version == "ws-c-v1"


async def test_module_failure_has_no_local_planner():
    def down(_req):
        raise httpx.ConnectError("synthetic failure")

    request = _request(
        "manual",
        ContextSpine(tenant_id="tenant-a", vcpps_id="line-01"),
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(down)) as client:
        with pytest.raises(HTTPException) as exc:
            await ExistingAgenticExecution(client=client).plan(request)
        assert exc.value.status_code == 503


async def test_private_hop_forwards_identity_only_in_request_headers():
    credential = "Bearer synthetic-not-a-real-token"
    context = ContextSpine(tenant_id="tenant-a", vcpps_id="line-01")
    request = _request(
        "manual",
        context,
        {"authorization": credential},
    )

    def host(req):
        assert req.headers["authorization"] == credential
        assert credential not in req.content.decode()
        assert "authorization" not in json.loads(req.content)
        return httpx.Response(
            200,
            json={
                "correlation_id": "corr-1",
                "request_id": "req-1",
                "context": context.model_dump(mode="json"),
                "availability": [],
                "plan": {"intent_class": "manual_lookup", "decisions": []},
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as client:
        await ExistingAgenticExecution(client=client).plan(request)

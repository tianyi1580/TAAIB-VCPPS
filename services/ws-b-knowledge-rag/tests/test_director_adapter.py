"""The ws-d Director adapter sends the workflow time window as JSON."""
import asyncio
import json
from unittest.mock import patch

from taaib_workbench.domain.models import ActorContext, ContextSpine, QueryRequest
from workbench_bindings.director import WsDDirectorAdapter


class _Response:
    def __init__(self, payload):
        self._body = json.dumps(payload).encode()

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def test_plan_request_encodes_the_workflow_time_window():
    context = ContextSpine(tenant_id="tenant-a", vcpps_id="line-01", time_window={
        "start": "2026-11-01T00:00:00Z", "end": "2026-11-02T00:00:00Z",
    })
    request = QueryRequest(question="What does the manual say?", context=context, actor=ActorContext(user_id="operator-a"))
    sent = {}

    def fake_urlopen(req, timeout):
        sent["body"] = json.loads(req.data)
        return _Response({"intent_class": "manual_lookup", "decisions": [], "plan_version": "ws-d-v1"})

    with patch("workbench_bindings.director.urlopen", fake_urlopen):
        plan = asyncio.run(WsDDirectorAdapter("http://ws-d").plan(request, []))

    assert plan.plan_version == "ws-d-v1"
    window = sent["body"]["user_context"]["time_window"]
    assert window["start"].startswith("2026-11-01T00:00:00")
    assert window["end"].startswith("2026-11-02T00:00:00")

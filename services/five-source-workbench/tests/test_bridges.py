from taaib_workbench.domain.models import ActorContext, ContextSpine, QueryRequest, SourcePlan
from taaib_workbench.orchestration.bridges import CallableDirectorBridge


def sync_director(*, request, availability):
    return {"intent_class": "x", "decisions": []}


async def test_callable_director_bridge_accepts_sync_dict_result():
    bridge = CallableDirectorBridge(sync_director)
    result = await bridge.plan(QueryRequest(question="q", context=ContextSpine(tenant_id="t", vcpps_id="v")), [])
    assert isinstance(result, SourcePlan)
    assert result.intent_class == "x"

"""The ws-c binding serializes workflow scope and never substitutes a local plan."""
import sys
from pathlib import Path
import httpx
import pytest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from workbench_bindings.ws_c import WsCClient, WsCDirector
from taaib_workbench.domain.models import ActorContext, ContextSpine, QueryRequest
from taaib_workbench.services.execution import IntegrationUnavailable

async def test_plan_request_encodes_workflow_and_uses_private_route():
    request=QueryRequest(question='manual',actor=ActorContext(user_id='user'),context=ContextSpine(
        tenant_id='tenant-a',vcpps_id='line-01',run_id='run-1',time_window={'start':'2026-11-01T00:00:00Z'}))
    def host(req):
        import json
        body=json.loads(req.content)
        assert req.url.path=='/internal/workbench/plan'
        assert req.headers['X-TAAIB-User-ID']=='user'
        assert body['request']['context']['time_window']['start'].startswith('2026-11-01')
        return httpx.Response(200,json={'intent_class':'manual_lookup','decisions':[],'plan_version':'ws-c-v1'})
    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as client:
        assert (await WsCDirector(WsCClient(client)).plan(request,[])).plan_version=='ws-c-v1'

async def test_module_failure_has_no_local_planner():
    def down(req): raise httpx.ConnectError('synthetic failure')
    async with httpx.AsyncClient(transport=httpx.MockTransport(down)) as client:
        with pytest.raises(IntegrationUnavailable):
            await WsCDirector(WsCClient(client)).plan(QueryRequest(question='manual',actor=ActorContext(user_id='user'),
                context=ContextSpine(tenant_id='tenant-a',vcpps_id='line-01')),[])

async def test_private_hop_forwards_identity_only_in_request_headers():
    import json
    from taaib_workbench.integration.ws_a_security import current_host_headers
    credential='Bearer ' + 'synthetic-ephemeral-identity'
    token=current_host_headers.set({'authorization':credential})
    def host(req):
        assert req.headers['authorization']==credential
        assert credential not in req.content.decode()
        assert 'authorization' not in json.loads(req.content)
        return httpx.Response(200,json={'intent_class':'manual_lookup','decisions':[]})
    try:
        async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as client:
            await WsCDirector(WsCClient(client)).plan(QueryRequest(question='manual',actor=ActorContext(user_id='user'),
                context=ContextSpine(tenant_id='tenant-a',vcpps_id='line-01')),[])
    finally:
        current_host_headers.reset(token)

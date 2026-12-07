"""Exercise the real ws-b factory and app/router mount with a fake ws-a transport only."""
import importlib.util
from pathlib import Path
import sys
from unittest.mock import AsyncMock, Mock

import httpx
import pytest

sys.dont_write_bytecode = True
SERVICE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE))
import workbench_bindings
from taaib_workbench.domain.models import ReplayRecord, SourcePlan
from taaib_workbench.domain.enums import EvidenceSufficiency
from taaib_workbench.integration.ws_a_security import WsASecurity


def request(tenant='tenant-a', line='line-01'):
    return {'question': 'Find startup evidence', 'context': {'tenant_id': tenant, 'vcpps_id': line},
            'actor': {'user_id': 'forged-admin', 'roles': ['admin']}}


@pytest.fixture
async def mounted(monkeypatch):
    monkeypatch.setenv('TAAIB_WORKBENCH_AUDIT_STORE', 'memory')
    monkeypatch.setenv('TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY', 'false')
    monkeypatch.setenv('TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER', 'false')
    state = {'session': {'authenticated': True, 'userId': 'operator-a', 'tenantId': 'tenant-a',
                        'tenantSource': 'vcpps_api_subscription_tenant'},
             'listing': {'source': 'live', 'items': [{'id': 'line-01', 'tenant_id': 'tenant-a'}]}}
    calls = []

    def host(req):
        calls.append(req.url.path)
        value = state['session' if req.url.path == '/api/session' else 'listing']
        if isinstance(value, Exception):
            raise value
        return httpx.Response(200, json=value)

    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as upstream:
        services = workbench_bindings.build_platform_workbench_services(host_client=upstream)
        # Explicit source-only fixture; remote Agentic execution is tested separately.
        services.query_execution = None
        # Source calls are outside authorization tests; denied requests must not reach these hooks.
        services.health_service = Mock(side_effect=AssertionError('source health called before authorization'))
        services.invocation_manager = Mock(side_effect=AssertionError('source called before authorization'))
        monkeypatch.setattr(workbench_bindings, 'build_platform_workbench_services', lambda: services)
        spec = importlib.util.spec_from_file_location('sprint1_ws_b_mount', SERVICE / 'app.py')
        module = importlib.util.module_from_spec(spec)
        monkeypatch.setitem(sys.modules, spec.name, module)
        spec.loader.exec_module(module)
        assert '/rag/workbench/query/execute' in module.app.openapi()['paths']
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=module.app), base_url='http://test') as api:
            yield api, services, state, calls


@pytest.mark.parametrize('path', ['query/plan', 'query/execute', 'sources/R/test', 'sources/health'])
async def test_empty_identity_denied_by_actual_mount(mounted, path):
    api, services, _, calls = mounted
    assert isinstance(services.identity, WsASecurity)
    assert services.context_authorizer is services.identity
    assert services.settings.require_host_identity and services.settings.require_context_authorizer
    if path == 'sources/health':
        response = await api.get('/rag/workbench/' + path, params=request()['context'])
    else:
        response = await api.post('/rag/workbench/' + path, json=request())
    assert response.status_code == 401
    assert response.json()['detail']['code'] == 'IDENTITY_UNAUTHORIZED'
    assert calls == []
    services.health_service.assert_not_called()
    services.invocation_manager.assert_not_called()


@pytest.mark.parametrize('path', ['query/plan', 'query/execute', 'sources/R/test', 'sources/health'])
@pytest.mark.parametrize('mode', ['tenant-mismatch', 'wrong-vcpps', 'upstream-down', 'fallback-listing'])
async def test_actual_mount_denials_precede_any_source_call(mounted, path, mode):
    api, services, state, _ = mounted
    payload = request()
    if mode == 'tenant-mismatch':
        payload = request('tenant-b', 'line-03')
    elif mode == 'wrong-vcpps':
        payload = request(line='line-03')
    elif mode == 'upstream-down':
        state['listing'] = httpx.ConnectError('synthetic local outage')
    else:
        state['listing']['source'] = 'fallback'
    headers = {'X-Forwarded-Email': 'operator@example.invalid'}
    if path == 'sources/health':
        response = await api.get('/rag/workbench/' + path, params=payload['context'], headers=headers)
    else:
        response = await api.post('/rag/workbench/' + path, json=payload, headers=headers)
    assert response.status_code == (503 if mode in {'upstream-down', 'fallback-listing'} else 403)
    assert response.json()['detail']['correlation_id']
    services.health_service.assert_not_called()
    services.invocation_manager.assert_not_called()


async def test_actual_mount_replaces_browser_actor_before_planning(mounted):
    api, services, _, _ = mounted
    services.health_service = Mock(return_value=Mock(check_all=AsyncMock(return_value=[])))
    services.invocation_manager = Mock()
    services.director = Mock(plan=AsyncMock(return_value=SourcePlan(intent_class='context_only', required_evidence=[], decisions=[])))
    response = await api.post('/rag/workbench/query/plan', json=request(),
                              headers={'X-Forwarded-Email': 'operator@example.invalid'})
    assert response.status_code == 200
    actual = services.director.plan.call_args.args[0]
    assert actual.actor.user_id == 'operator-a' and actual.actor.roles == []


async def test_actual_replay_uses_stored_context_and_checks_current_membership(mounted):
    api, services, state, _ = mounted
    from taaib_workbench.domain.models import ContextSpine
    record = ReplayRecord(correlation_id='review-record', request_id='review-request',
        context=ContextSpine(tenant_id='tenant-a', vcpps_id='line-01'), availability=[],
        plan=SourcePlan(intent_class='context_only', required_evidence=[], decisions=[]),
        sufficiency=EvidenceSufficiency.INSUFFICIENT)
    await services.audit_store.save(record)
    headers = {'X-Forwarded-Email': 'operator@example.invalid'}
    path = '/rag/workbench/evidence/review-record'
    assert (await api.get(path, headers=headers)).status_code == 200
    state['session']['tenantId'] = 'tenant-b'
    assert (await api.get(path, params={'tenant_id':'tenant-a', 'vcpps_id':'line-01'}, headers=headers)).status_code == 403
    state['session']['tenantId'] = 'tenant-a'
    state['listing']['items'] = []
    assert (await api.get(path, headers=headers)).status_code == 403


def test_dead_host_identity_fallback_module_is_removed():
    assert not (SERVICE / 'workbench_bindings' / 'identity.py').exists()


@pytest.mark.parametrize('missing_switch', workbench_bindings.REQUIRED_PRODUCTION_SWITCHES)
def test_production_startup_requires_all_cp05_security_switches(monkeypatch, missing_switch):
    monkeypatch.setenv('TAAIB_WORKBENCH_ENVIRONMENT', 'production')
    monkeypatch.setenv('TAAIB_WORKBENCH_AUDIT_STORE', 'memory')
    for switch in workbench_bindings.REQUIRED_PRODUCTION_SWITCHES:
        monkeypatch.setenv(switch, 'true')
    monkeypatch.setenv(missing_switch, 'false')
    with pytest.raises(RuntimeError, match=missing_switch):
        workbench_bindings.build_platform_workbench_services()


def test_production_app_import_fails_closed_when_workbench_mount_raises(monkeypatch):
    monkeypatch.setenv('TAAIB_WORKBENCH_ENVIRONMENT', 'production')
    for switch in workbench_bindings.REQUIRED_PRODUCTION_SWITCHES:
        monkeypatch.setenv(switch, 'true')

    def _boom():
        raise RuntimeError('simulated workbench startup failure')

    monkeypatch.setattr(workbench_bindings, 'build_platform_workbench_services', _boom)
    spec = importlib.util.spec_from_file_location('ws_b_prod_mount_fail', SERVICE / 'app.py')
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)
    with pytest.raises(RuntimeError, match='simulated workbench startup failure'):
        spec.loader.exec_module(module)

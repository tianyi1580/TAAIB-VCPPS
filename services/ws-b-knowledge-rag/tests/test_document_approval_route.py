"""Workbench approval of a document for AI use: checks run before any write, the platform keeps the record."""
import json
import sys
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

sys.dont_write_bytecode = True
SERVICE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE))
import documents as documents_module

HEADERS = {'X-Forwarded-Email': 'admin@example.invalid'}
URL = '/rag/documents/doc-1/ai-approval?vcpps_id=line-01'
RECORDED = {'ok': True, 'approvedForAi': True, 'approverRole': 'Admin', 'approverUserId': 'user-1',
            'approverName': 'Tenant Admin', 'approvedAt': '2026-11-23T10:00:00.000Z'}


class Services:
    identity = None
    context_authorizer = None


@pytest.fixture
async def mounted():
    state = {'session': {'authenticated': True, 'userId': 'admin-a', 'tenantId': 'tenant-a',
                         'tenantSource': 'vcpps_api_subscription_tenant'},
             'listing': {'source': 'live', 'items': [{'id': 'line-01', 'tenant_id': 'tenant-a'}]},
             'slot': {'doc_id': 'doc-1', 'source_system': 'vcpps', 'submodel_kind': 'machinery',
                      'id_short': 'OperatingManual', 'sku_id': None, 'status': 'indexed'},
             'write': httpx.Response(200, json=RECORDED),
             'mirror': None}
    calls = []

    def host(req):
        if req.url.path == documents_module.APPROVAL_PATH:
            calls.append(('ws-a', json.loads(req.content), dict(req.headers)))
            return state['write']
        value = state['session' if req.url.path == '/api/session' else 'listing']
        return httpx.Response(200, json=value)

    def ws_d(req):
        body = json.loads(req.content)
        calls.append(('ws-d' + req.url.path, body, None))
        if req.url.path == '/rag/documents/slot':
            return httpx.Response(200, json=state['slot'])
        if state['mirror'] is not None:
            return state['mirror']
        approved = body['approval']['approvedForAi']
        return httpx.Response(200, json={'index_updated': True, 'document': {
            'doc_id': 'doc-1', 'approval_status': 'approved' if approved else 'pending'}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as upstream, \
            httpx.AsyncClient(transport=httpx.MockTransport(ws_d)) as internal:
        import workbench_bindings
        services = Services()
        built = workbench_bindings.build_platform_workbench_services(host_client=upstream)
        services.identity = services.context_authorizer = built.identity
        app = FastAPI()
        documents_module.mount_documents(app, services, 'http://ws-d.invalid', client=internal,
                                         ws_a_base_url='http://ws-a.invalid', ws_a_client=upstream)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as api:
            yield api, state, calls


def _paths(calls):
    return [c[0] for c in calls]


async def test_approval_is_written_as_the_session_user_then_mirrored(mounted):
    api, _state, calls = mounted
    response = await api.post(URL, json={'approvedForAi': True, 'userId': 'someone-else', 'tenantId': 'tenant-b'},
                              headers=HEADERS)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body['approval']['approverUserId'] == 'user-1' and body['search_updated'] is True
    assert _paths(calls) == ['ws-d/rag/documents/slot', 'ws-a', 'ws-d/rag/documents/approval']
    sent = calls[1][1]
    assert sent == {'vcppsId': 'line-01', 'submodelKind': 'machinery', 'idShort': 'OperatingManual',
                    'skuId': None, 'approvedForAi': True}
    assert calls[1][2]['x-forwarded-email'] == 'admin@example.invalid'  # ws-a resolves the user itself
    assert calls[2][1]['context'] == {'tenant_id': 'tenant-a', 'vcpps_id': 'line-01'}


async def test_bom_slot_sends_the_sku(mounted):
    api, state, calls = mounted
    state['slot'].update(submodel_kind='bom', id_short='SourceFile', sku_id='SKU1')
    await api.post(URL, json={'approvedForAi': False}, headers=HEADERS)
    assert calls[1][1]['skuId'] == 'SKU1' and calls[1][1]['approvedForAi'] is False


async def test_no_session_or_other_vcpps_writes_nothing(mounted):
    api, state, calls = mounted
    assert (await api.post(URL, json={'approvedForAi': True})).status_code == 401
    state['listing'] = {'source': 'live', 'items': [{'id': 'line-02', 'tenant_id': 'tenant-a'}]}
    assert (await api.post(URL, json={'approvedForAi': True}, headers=HEADERS)).status_code == 403
    assert 'ws-a' not in _paths(calls)


@pytest.mark.parametrize('body', [{}, {'approvedForAi': 'true'}, {'approvedForAi': 1}, None])
async def test_flag_must_be_boolean(mounted, body):
    api, _state, calls = mounted
    response = await api.post(URL, json=body, headers=HEADERS)
    assert response.status_code == 400 and not calls


async def test_erp_document_is_not_approved_through_the_platform(mounted):
    api, state, calls = mounted
    state['slot']['source_system'] = 'erp'
    response = await api.post(URL, json={'approvedForAi': True}, headers=HEADERS)
    assert response.status_code == 409 and response.json()['detail']['code'] == 'DOCUMENT_NOT_PLATFORM'
    assert 'ws-a' not in _paths(calls)


@pytest.mark.parametrize('status,detail,expected,code', [
    (403, {'code': 'APPROVAL_FORBIDDEN'}, 403, 'APPROVAL_FORBIDDEN'),
    (403, {'code': 'CONTEXT_UNAUTHORIZED'}, 403, 'CONTEXT_UNAUTHORIZED'),
    (401, None, 401, 'IDENTITY_UNAUTHORIZED'),
    (404, None, 404, 'DOCUMENT_NOT_FOUND'),
    (502, None, 502, 'APPROVAL_NOT_RECORDED'),
    (500, None, 503, 'APPROVAL_UNAVAILABLE'),
])
async def test_platform_refusals_change_nothing(mounted, status, detail, expected, code):
    api, state, calls = mounted
    state['write'] = httpx.Response(status, json={'detail': detail})
    response = await api.post(URL, json={'approvedForAi': True}, headers=HEADERS)
    assert response.status_code == expected and response.json()['detail']['code'] == code
    assert 'ws-d/rag/documents/approval' not in _paths(calls)
    assert 'secret' not in response.text


async def test_mirror_failure_is_reported_not_hidden(mounted):
    api, state, _calls = mounted
    state['mirror'] = httpx.Response(503, json={'detail': {'code': 'R_UNAVAILABLE'}})
    response = await api.post(URL, json={'approvedForAi': True}, headers=HEADERS)
    assert response.status_code == 200
    body = response.json()
    assert body['approval']['approvedForAi'] is True
    assert (body['document'], body['search_updated'], body['index_updated']) == (None, False, False)


async def test_bad_document_id_is_not_found(mounted):
    api, _state, calls = mounted
    response = await api.post('/rag/documents/..%2Fx/ai-approval?vcpps_id=line-01', json={'approvedForAi': True},
                              headers=HEADERS)
    assert response.status_code == 404 and not calls

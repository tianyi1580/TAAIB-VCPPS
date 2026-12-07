"""Public /rag/documents routes: session and vCPPS checks happen before any ws-d call."""
import sys
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

sys.dont_write_bytecode = True
SERVICE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE))
import documents as documents_module
from taaib_workbench.integration.ws_a_security import WsASecurity

PDF = b"%PDF-1.4 synthetic\n%%EOF\n"
HEADERS = {'X-Forwarded-Email': 'operator@example.invalid'}


class Services:
    identity = None
    context_authorizer = None


@pytest.fixture
async def mounted():
    state = {'session': {'authenticated': True, 'userId': 'operator-a', 'tenantId': 'tenant-a',
                        'tenantSource': 'vcpps_api_subscription_tenant'},
             'listing': {'source': 'live', 'items': [{'id': 'line-01', 'tenant_id': 'tenant-a'}]},
             'ws_d': None}
    ws_d_calls = []

    def host(req):
        value = state['session' if req.url.path == '/api/session' else 'listing']
        if isinstance(value, Exception):
            raise value
        return httpx.Response(200, json=value)

    def ws_d(req):
        import json
        ws_d_calls.append((req.url.path, json.loads(req.content)))
        if isinstance(state['ws_d'], Exception):
            raise state['ws_d']
        if state['ws_d'] is not None:
            return state['ws_d']
        if req.url.path == '/rag/documents':
            return httpx.Response(200, json={'documents': [{'doc_id': 'doc-1', 'status': 'indexed'}]})
        return httpx.Response(200, content=PDF, headers={'content-type': 'application/pdf'})

    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as upstream, \
            httpx.AsyncClient(transport=httpx.MockTransport(ws_d)) as internal:
        security = _security(upstream)
        services = Services()
        services.identity = services.context_authorizer = security
        app = FastAPI()
        documents_module.mount_documents(app, services, 'http://ws-d.invalid', client=internal)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as api:
            yield api, state, ws_d_calls, services


def _security(upstream):
    import workbench_bindings
    services = workbench_bindings.build_platform_workbench_services(host_client=upstream)
    assert isinstance(services.identity, WsASecurity)
    return services.identity


PATHS = ['/rag/documents', '/rag/documents/doc-1/file']


@pytest.mark.parametrize('path', PATHS)
async def test_no_session_is_401_before_ws_d(mounted, path):
    api, _, ws_d_calls, _ = mounted
    response = await api.get(path, params={'vcpps_id': 'line-01'})
    assert response.status_code == 401
    assert response.json()['detail']['code'] == 'IDENTITY_UNAUTHORIZED'
    assert ws_d_calls == []


@pytest.mark.parametrize('path', PATHS)
@pytest.mark.parametrize('mode', ['wrong-vcpps', 'other-tenant-line', 'upstream-down', 'fallback-listing'])
async def test_denials_precede_ws_d(mounted, path, mode):
    api, state, ws_d_calls, _ = mounted
    line = 'line-01'
    if mode == 'wrong-vcpps':
        line = 'line-03'
    elif mode == 'other-tenant-line':
        state['listing']['items'] = [{'id': 'line-01', 'tenant_id': 'tenant-b'}]
    elif mode == 'upstream-down':
        state['listing'] = httpx.ConnectError('synthetic local outage')
    else:
        state['listing']['source'] = 'fallback'
    response = await api.get(path, params={'vcpps_id': line}, headers=HEADERS)
    assert response.status_code == (503 if mode in {'upstream-down', 'fallback-listing'} else 403)
    assert response.json()['detail']['correlation_id']
    assert ws_d_calls == []


async def test_tenant_comes_from_the_session_not_the_browser(mounted):
    api, _, ws_d_calls, _ = mounted
    response = await api.get('/rag/documents', headers={**HEADERS, 'X-TAAIB-Tenant-ID': 'tenant-b'},
                             params={'vcpps_id': 'line-01', 'tenant_id': 'tenant-b'})
    assert response.status_code == 200
    assert response.json() == {'vcpps_id': 'line-01', 'documents': [{'doc_id': 'doc-1', 'status': 'indexed'}]}
    assert ws_d_calls == [('/rag/documents', {'context': {'tenant_id': 'tenant-a', 'vcpps_id': 'line-01'}})]


async def test_file_is_returned_inline_as_pdf(mounted):
    api, _, ws_d_calls, _ = mounted
    response = await api.get('/rag/documents/doc-1/file', params={'vcpps_id': 'line-01'}, headers=HEADERS)
    assert response.status_code == 200 and response.content == PDF
    assert response.headers['content-type'] == 'application/pdf'
    assert response.headers['content-disposition'].startswith('inline')
    assert response.headers['x-content-type-options'] == 'nosniff'
    assert response.headers['cache-control'] == 'private, no-store'
    assert ws_d_calls == [('/rag/documents/file',
                           {'context': {'tenant_id': 'tenant-a', 'vcpps_id': 'line-01'}, 'doc_id': 'doc-1'})]


@pytest.mark.parametrize('status,code,expected', [
    (404, 'DOCUMENT_NOT_FOUND', (404, 'DOCUMENT_NOT_FOUND')),
    (404, 'DOCUMENT_FILE_UNAVAILABLE', (404, 'DOCUMENT_FILE_UNAVAILABLE')),
    (409, 'DOCUMENT_NOT_VIEWABLE', (409, 'DOCUMENT_NOT_VIEWABLE')),
    (503, 'R_UNAVAILABLE', (503, 'DOCUMENTS_UNAVAILABLE')),
    (500, None, (503, 'DOCUMENTS_UNAVAILABLE')),
])
async def test_ws_d_errors_are_mapped_without_upstream_text(mounted, status, code, expected):
    api, state, _, _ = mounted
    state['ws_d'] = httpx.Response(status, json={'detail': {'code': code, 'message': 'SECRET upstream text'}})
    response = await api.get('/rag/documents/doc-1/file', params={'vcpps_id': 'line-01'}, headers=HEADERS)
    assert (response.status_code, response.json()['detail']['code']) == expected
    assert 'SECRET' not in response.text


async def test_ws_d_down_non_pdf_and_bad_ids(mounted):
    api, state, ws_d_calls, _ = mounted
    state['ws_d'] = httpx.ConnectError('down')
    assert (await api.get('/rag/documents', params={'vcpps_id': 'line-01'}, headers=HEADERS)).status_code == 503
    state['ws_d'] = httpx.Response(200, content=b'<html>', headers={'content-type': 'text/html'})
    response = await api.get('/rag/documents/doc-1/file', params={'vcpps_id': 'line-01'}, headers=HEADERS)
    assert response.json()['detail']['code'] == 'DOCUMENT_FILE_UNAVAILABLE'
    ws_d_calls.clear()
    response = await api.get('/rag/documents/..%2Fx/file', params={'vcpps_id': 'line-01'}, headers=HEADERS)
    assert response.status_code == 404 and ws_d_calls == []
    assert (await api.get('/rag/documents', headers=HEADERS)).status_code == 422


async def test_unbound_identity_fails_closed(mounted):
    api, _, ws_d_calls, services = mounted
    services.identity = None
    response = await api.get('/rag/documents', params={'vcpps_id': 'line-01'}, headers=HEADERS)
    assert response.status_code == 503 and ws_d_calls == []

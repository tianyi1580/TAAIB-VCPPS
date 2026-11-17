"""Legacy queries must authorize the exact selected vCPPS before document retrieval."""
from unittest.mock import Mock

import httpx
import pytest

from test_platform_mount import mounted

HEADERS = {'X-Forwarded-Email': 'operator@example.invalid'}
BODY = {'query': 'Find startup evidence', 'plantId': 'line-01'}


def retrieval_spy(api, monkeypatch):
    import sys
    module = sys.modules['sprint1_ws_b_mount']
    # The optional legacy gateway-header setting must never bypass host checks.
    monkeypatch.setattr(module, 'TRUST_GATEWAY_IDENTITY_HEADERS', False)
    spy = Mock(return_value={'evidence_cards': [{'card_id': 'card-1', 'content': 'Start safely',
                       'metadata': {'title': 'Manual', 'approval_status': 'approved'}}],
                       'session_id': 'saved-query', 'evidence_prompt': 'Manual passage'})
    monkeypatch.setattr(module, '_http_json', spy)
    return spy


@pytest.mark.parametrize('mode,status,code', [
    ('no-identity', 401, 'IDENTITY_UNAUTHORIZED'),
    ('forged-headers', 401, 'IDENTITY_UNAUTHORIZED'),
    ('anonymous-session', 401, 'IDENTITY_UNAUTHORIZED'),
    ('unverified-tenant', 403, 'CONTEXT_UNAUTHORIZED'),
    ('body-tenant', 403, 'CONTEXT_UNAUTHORIZED'),
    ('body-user', 403, 'CONTEXT_UNAUTHORIZED'),
    ('missing-scope', 400, 'CONTEXT_UNRESOLVED'),
    ('blank-scope', 400, 'CONTEXT_UNRESOLVED'),
    ('physical-plant', 403, 'CONTEXT_UNAUTHORIZED'),
    ('unowned-vcpps', 403, 'CONTEXT_UNAUTHORIZED'),
    ('other-tenant', 403, 'CONTEXT_UNAUTHORIZED'),
    ('host-down', 503, 'CONTEXT_CHECK_UNAVAILABLE'),
    ('session-down', 503, 'CONTEXT_CHECK_UNAVAILABLE'),
    ('fallback-list', 503, 'CONTEXT_CHECK_UNAVAILABLE'),
    ('malformed-list', 503, 'CONTEXT_CHECK_UNAVAILABLE'),
    ('missing-binding', 503, 'CONTEXT_CHECK_UNAVAILABLE'),
])
async def test_denied_query_never_retrieves(mounted, monkeypatch, mode, status, code):
    api, services, state, calls = mounted
    spy = retrieval_spy(api, monkeypatch)
    body = dict(BODY)
    headers = dict(HEADERS)
    if mode == 'no-identity': headers = {}
    elif mode == 'forged-headers':
        headers = {'X-TAAIB-User-ID': 'operator-a', 'X-TAAIB-Tenant-ID': 'tenant-a'}
        body.update(tenantId='tenant-a', userId='operator-a')
    elif mode == 'anonymous-session': state['session']['authenticated'] = False
    elif mode == 'unverified-tenant': state['session']['tenantSource'] = 'fallback'
    elif mode == 'body-tenant': body['tenantId'] = 'tenant-b'
    elif mode == 'body-user': body['userId'] = 'administrator'
    elif mode == 'missing-scope': del body['plantId']
    elif mode == 'blank-scope': body['plantId'] = '  '
    elif mode == 'physical-plant': body['plantId'] = 'physical-plant-without-vcpps-membership'
    elif mode == 'unowned-vcpps': body['plantId'] = 'line-other'
    elif mode == 'other-tenant': state['listing']['items'][0]['tenant_id'] = 'tenant-b'
    elif mode == 'host-down': state['listing'] = httpx.ConnectError('private upstream details')
    elif mode == 'session-down': state['session'] = httpx.ConnectError('private upstream details')
    elif mode == 'fallback-list': state['listing']['source'] = 'fallback'
    elif mode == 'malformed-list': state['listing']['items'].append({'id': 'unknown'})
    elif mode == 'missing-binding': services.context_authorizer = None
    response = await api.post('/rag/query', json=body, headers=headers)
    assert response.status_code == status
    assert response.json()['detail']['code'] == code
    assert 'private upstream' not in response.text
    spy.assert_not_called()
    if mode in {'no-identity', 'forged-headers', 'missing-binding'}: assert calls == []


async def test_authorized_query_preserves_legacy_response_and_scope(mounted, monkeypatch):
    api, _, _, calls = mounted
    spy = retrieval_spy(api, monkeypatch)
    response = await api.post('/rag/query', json={**BODY, 'tenantId': 'tenant-a', 'assetId': 'machine-1'},
                              headers={**HEADERS, 'X-TAAIB-Tenant-ID': 'forged-tenant', 'X-TAAIB-User-ID': 'forged-user'})
    assert response.status_code == 200
    assert calls == ['/api/session', '/api/vcpps-list']
    spy.assert_called_once_with('POST', '/rag/retrieve', {'query': BODY['query'], 'user_context': {
        'user_id': 'operator-a', 'tenant_id': 'tenant-a', 'plant_id': 'line-01',
        'asset_ids': ['machine-1'], 'user_role': 'operator'}})
    assert response.json() == {'rag_triggered': True, 'director': {
        'rag_needed': True, 'strategy': 'ws-d-retrieve', 'query': BODY['query'], 'scope': 'tenant-a'},
        'telemetry': [], 'mongo_evidence': [{'source': 'ws-d-runtime', 'doc_id': 'card-1',
            'doc_type': 'document', 'title': 'Manual', 'snippet': 'Start safely', 'approval_status': 'approved'}],
        'aas_injected': None, 'explanation': 'Manual passage', 'session_id': 'saved-query',
        'runtime_source': 'ws-d-http', 'runtime_note': None}


async def test_revoked_membership_is_checked_again(mounted, monkeypatch):
    api, _, state, _ = mounted
    spy = retrieval_spy(api, monkeypatch)
    assert (await api.post('/rag/query', json=BODY, headers=HEADERS)).status_code == 200
    spy.reset_mock()
    state['listing']['items'] = []
    assert (await api.post('/rag/query', json=BODY, headers=HEADERS)).status_code == 403
    spy.assert_not_called()


async def test_revoked_membership_is_rechecked_on_next_query(mounted, monkeypatch):
    api, _, state, _ = mounted
    spy = retrieval_spy(api, monkeypatch)
    assert (await api.post('/rag/query', json=BODY, headers=HEADERS)).status_code == 200
    spy.reset_mock()
    state['listing']['items'] = []
    assert (await api.post('/rag/query', json=BODY, headers=HEADERS)).status_code == 403
    spy.assert_not_called()


async def test_legacy_boundary_to_scoped_document_repository(mounted, monkeypatch):
    import importlib.util
    import importlib
    import sys
    from pathlib import Path
    from fastapi.testclient import TestClient

    api, _, _, _ = mounted
    retrieval_spy(api, monkeypatch)
    path = Path(__file__).resolve().parents[2] / 'ws-d-knowledge-rag/tests/test_doc03_retrieval.py'
    spec = importlib.util.spec_from_file_location('legacy_scoped_repository_fixture', path)
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)
    repo, db, calls, _ = fixture.make_repo()
    runtime = importlib.import_module('doc03_wsd.app')
    monkeypatch.setattr(runtime, 'orchestrator', fixture.PACKAGE.RAGOrchestrator(repository=repo))
    # Real ws-d route/orchestrator/repository; only stores and HTTP transport are synthetic.
    internal = TestClient(runtime.app)
    def retrieve(method, path, payload):
        response = internal.request(method, path, json=payload)
        response.raise_for_status()
        return response.json()
    monkeypatch.setattr(sys.modules['sprint1_ws_b_mount'], '_http_json', retrieve)
    try:
        response = await api.post('/rag/query', json={**BODY, 'query': 'What procedure should I follow?'}, headers=HEADERS)
    finally:
        internal.close()
    assert response.status_code == 200
    assert response.json()['mongo_evidence'][0]['title'] == 'Manual'
    assert response.json()['mongo_evidence'][0]['approval_status'] == 'approved'
    assert 'Check the guard' in response.json()['mongo_evidence'][0]['snippet']
    conditions = {entry['key']: entry['match']['value'] for entry in calls[1][2]['filter']['must']}
    assert conditions['tenant_id'] == 'tenant-a' and conditions['vcpps_id'] == 'line-01'
    assert db['knowledge_cards'].queries


async def test_membership_revocation_blocks_next_query(mounted, monkeypatch):
    api, _, state, calls = mounted
    spy = retrieval_spy(api, monkeypatch)
    assert (await api.post('/rag/query', json=BODY, headers=HEADERS)).status_code == 200
    spy.reset_mock()
    state['listing']['items'] = []
    response = await api.post('/rag/query', json=BODY, headers=HEADERS)
    assert response.status_code == 403
    assert calls == ['/api/session', '/api/vcpps-list', '/api/session', '/api/vcpps-list']
    spy.assert_not_called()

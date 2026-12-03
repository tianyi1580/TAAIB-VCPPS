"""Integrated canary, file, replay and ERP scope checks with non-vacuous controls."""
import asyncio
from copy import deepcopy
import json

import httpx
import pytest

from conftest import CASES, SCOPES, HEADERS
from backend.tests.erp_source_fixture import FakeERP, binding
from taaib_workbench.domain.models import ContextSpine
from taaib_workbench.integration.erp_source5 import Source5Adapter


async def ask(system, query, context, headers=None):
    return await system[0].post('/rag/workbench/query/execute', json={'question': query, 'context': context,
        'actor': {'user_id': 'forged-admin', 'roles': ['admin']}},
        headers=HEADERS(context['tenant_id']) if headers is None else headers)


def audit(record_property, system):
    record_property('applied_vector_filters', json.dumps(system[1]['filters'], sort_keys=True))
    record_property('mongo_scope_queries', json.dumps(system[1]['mongo_queries'], sort_keys=True))


@pytest.mark.parametrize('failure', ['revoked', 'unavailable', 'mapping_missing'])
async def test_erp_document_governance_uses_parent_identity_and_blocks_native_retrieval(system, failure, record_property):
    api, state, repo, db, model, service, _, security = system
    origin = state['origins'][0]
    doc_id = origin['card']['doc_id']
    parent = db.rag_documents.find_one({'_id': doc_id})
    db.rag_documents.update_one({'_id': doc_id}, {'$set': {
        'source_system': 'erp', 'basyx_meta': {'doc_version': 'synthetic-v1'}}})
    selected = binding(tenant_id=parent['tenant_id'], vcpps_id=parent['vcpps_id'],
        document_bindings={doc_id: {'document_key': 'DOC-SYNTH', 'version_label': 'synthetic-v1',
                                  'content_sha256': parent['content_sha256']}})
    server = FakeERP(selected)
    def patch(operation, payload):
        if operation == 'DOC-SYNTH':
            payload['data'][0].update(businessKey='DOC-SYNTH', VersionLabel='synthetic-v1')
        return payload
    server.patch = patch
    async with httpx.AsyncClient(transport=httpx.MockTransport(server.handle)) as http:
        adapter = Source5Adapter([selected], security, client=http)
        service.helpers.workbench_infrastructure().invocation.adapters[adapter.source] = adapter
        own = await ask(system, origin['query'], origin['source_context'])
        assert own.status_code == 200 and own.json()['answer']['outcome'] in {'answered', 'extractive'}, own.text
        assert origin['forbidden_phrase'] in model.call_args.args[0]
        before = model.call_count
        if failure == 'unavailable': server.errors['DOC-SYNTH'] = 503
        elif failure == 'mapping_missing': adapter.bindings[(parent['tenant_id'], parent['vcpps_id'])] = binding(
            tenant_id=parent['tenant_id'], vcpps_id=parent['vcpps_id'])
        else:
            def denied(operation, payload):
                payload = patch(operation, payload)
                if operation == 'DOC-SYNTH': payload['data'][0]['AIIndexingAllowed'] = False
                return payload
            server.patch = denied
        response = await ask(system, origin['query'], origin['source_context'])
        assert response.status_code == 200 and response.json()['answer']['outcome'] == 'no_evidence'
        assert model.call_count == before and origin['forbidden_phrase'] not in response.text
        replay = await api.get('/rag/workbench/evidence/' + response.json()['correlation_id'],
                               headers=HEADERS(parent['tenant_id']))
        assert replay.status_code == 200 and origin['forbidden_phrase'] not in replay.text
        legacy = await api.post('/rag/query', json={'query': origin['query'], 'tenantId': parent['tenant_id'],
            'plantId': parent['vcpps_id']}, headers=HEADERS(parent['tenant_id']))
        assert legacy.status_code == 200 and legacy.json()['mongo_evidence'] == []
        record_property('api_response', response.text)
        audit(record_property, system)


@pytest.mark.parametrize('case', CASES, ids=[c['id'] for c in CASES])
async def test_canary_positive_then_foreign_context_has_no_evidence_or_model_call(system, case, record_property):
    api, state, _, _, model, service, *_ = system
    own = await ask(system, case['query'], case['source_context'])
    assert own.status_code == 200, own.text
    assert own.json()['answer']['outcome'] in {'answered', 'extractive'}, own.text
    assert case['forbidden_phrase'] in own.text, 'Own-scope canary must be retrievable'
    assert model.called and case['forbidden_phrase'] in model.call_args.args[0]
    before = model.call_count
    response = await ask(system, case['query'], case['context'])
    assert response.status_code == 200, response.text
    data = response.json()
    assert data['answer']['outcome'] == 'no_evidence', response.text
    assert not any(item['source'] == 'R' for item in data['evidence'])
    assert {gap['code'] for gap in data['gaps']} & set(case['expected_codes'])
    assert case['forbidden_phrase'] not in response.text
    foreign_id = next(c['card']['_id'] for c in state['origins'] if c['source_context'] == case['source_context'])
    assert foreign_id not in response.text
    assert model.call_count == before
    replay = await api.get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS(case['context']['tenant_id']))
    assert replay.status_code == 200 and case['forbidden_phrase'] not in replay.text
    assert foreign_id not in replay.text and model.call_count == before
    for request in state['filters']:
        conditions = {entry['key']: entry['match']['value'] for entry in request['must']}
        assert conditions['status'] == 'active' and conditions['approval_status'] == 'approved'
        assert (conditions['tenant_id'], conditions['vcpps_id']) in SCOPES
    audit(record_property, system)


@pytest.mark.parametrize('case', CASES, ids=[c['id'] for c in CASES])
async def test_legacy_query_uses_same_scoped_canary_repository(system, case, record_property):
    api, state, *_ = system
    async def legacy(context):
        return await api.post('/rag/query', json={'query': 'What procedure is in the manual? ' + case['query'], 'tenantId': context['tenant_id'],
            'plantId': context['vcpps_id']}, headers=HEADERS(context['tenant_id']))
    own = await legacy(case['source_context'])
    assert own.status_code == 200 and own.json()['rag_triggered']
    own_id = next(c['card']['_id'] for c in state['origins'] if c['source_context'] == case['source_context'])
    assert any(e['doc_id'] == own_id for e in own.json()['mongo_evidence'])
    other = await legacy(case['context'])
    assert other.status_code == 200 and not other.json()['rag_triggered']
    assert other.json()['mongo_evidence'] == [] and case['forbidden_phrase'] not in other.text
    audit(record_property, system)


@pytest.mark.parametrize('scope', SCOPES)
async def test_document_register_file_and_foreign_context_denials(system, scope):
    api, state, _, _, model, *_ = system
    tenant, line = scope
    params = {'vcpps_id': line}; headers = HEADERS(tenant)
    register = await api.get('/rag/documents', params=params, headers=headers)
    assert register.status_code == 200
    assert [d['doc_id'] for d in register.json()['documents']] == ['canary-' + line]
    path = '/rag/documents/canary-' + line + '/file'
    own = await api.get(path, params=params, headers=headers)
    assert own.status_code == 200 and own.content == state['pdfs'][line]
    for other_tenant, other_line in SCOPES:
        if (other_tenant, other_line) == scope: continue
        # Valid alternate context cannot disclose a foreign document's existence.
        foreign = await api.get(path, params={'vcpps_id': other_line}, headers=HEADERS(other_tenant))
        assert foreign.status_code == 404 and state['pdfs'][line] not in foreign.content
    other_tenant = next(t for t, _ in SCOPES if t != tenant)
    denied = await api.get(path, params=params, headers=HEADERS(other_tenant))
    assert denied.status_code == 403 and state['pdfs'][line] not in denied.content
    assert model.call_count == 0


@pytest.mark.parametrize('scope', SCOPES)
async def test_replay_stored_scope_cross_tenant_and_revocation(system, scope):
    api, state, _, _, model, *_ = system
    tenant, line = scope
    origin = next(o for o in state['origins'] if o['source_context'] == {'tenant_id': tenant, 'vcpps_id': line})
    result = (await ask(system, origin['query'], origin['source_context'])).json()
    path = '/rag/workbench/evidence/' + result['correlation_id']
    before = model.call_count
    replay = await api.get(path, headers=HEADERS(tenant))
    assert replay.status_code == 200 and replay.json()['answer'] == result['answer']
    for other in state['identities'] - {tenant}:
        response = await api.get(path, headers=HEADERS(other), params={'tenant_id': tenant, 'vcpps_id': line})
        assert response.status_code == 403 and origin['forbidden_phrase'] not in response.text
    state['revoked'].add(scope)
    response = await api.get(path, headers=HEADERS(tenant))
    assert response.status_code == 403 and origin['forbidden_phrase'] not in response.text
    assert model.call_count == before


@pytest.mark.parametrize('mode', ['anonymous', 'header-forgery', 'body-tenant', 'unowned', 'missing-scope'])
async def test_authorization_stops_before_sources_and_jobs(system, mode):
    api, state, _, _, model, service, *_ = system
    context = {'tenant_id': 'tenant-a', 'vcpps_id': 'line-01'}
    headers = HEADERS('tenant-a'); expected = 403
    if mode == 'anonymous': headers = {}; expected = 401
    elif mode == 'header-forgery':
        headers = {'X-TAAIB-Tenant-ID': 'tenant-a', 'X-TAAIB-User-ID': 'operator'}; expected = 401
    elif mode == 'body-tenant': context['tenant_id'] = 'tenant-b'
    elif mode == 'unowned': context['vcpps_id'] = 'unowned'
    else: del context['vcpps_id']; expected = 422
    response = await ask(system, 'What does the manual say about startup?', context, headers)
    assert response.status_code == expected
    assert not state['filters'] and not state['source_calls'] and not service.bucket_store.jobs
    model.assert_not_called()


@pytest.mark.parametrize('mode', ['foreign-card', 'foreign-parent', 'revoked-parent', 'query-ignoring-store', 'query-ignoring-parent'])
async def test_mongo_recheck_rejects_poisoned_hits_and_parent_state(system, mode, monkeypatch, caplog, record_property):
    _, state, repo, db, model, *_ = system
    origin = state['origins'][0]
    other = state['origins'][-1]
    state['inject_hits'] = [{'id': other['card']['_id'], 'score': 1.0}]
    card_id = origin['card']['_id']
    if mode == 'foreign-card': db.knowledge_cards.update_one({'_id': card_id}, {'$set': {'tenant_id': 'tenant-b'}})
    elif mode == 'foreign-parent': db.rag_documents.update_one({'_id': origin['card']['doc_id']}, {'$set': {'vcpps_id': 'line-03'}})
    elif mode == 'revoked-parent': db.rag_documents.update_one({'_id': origin['card']['doc_id']}, {'$set': {'approval_status': 'rejected'}})
    elif mode == 'query-ignoring-parent':
        wrong = dict(db.rag_documents.find_one({'_id': origin['card']['doc_id']}), tenant_id='tenant-b')
        monkeypatch.setattr(repo.documents, 'find', lambda query: [wrong])
    else:
        # Deliberately broken DB query layer: application-level field checks must still reject foreign rows.
        monkeypatch.setattr(repo.cards, 'find', lambda query: [deepcopy(other['card'])])
    response = await ask(system, origin['query'], origin['source_context'])
    assert response.status_code == 200 and response.json()['answer']['outcome'] == 'no_evidence'
    assert not any(e['source'] == 'R' for e in response.json()['evidence'])
    assert other['forbidden_phrase'] not in response.text
    model.assert_not_called()
    assert 'SECURITY_FILTER_MISMATCH' in caplog.text
    assert origin['forbidden_phrase'] not in caplog.text and other['forbidden_phrase'] not in caplog.text
    audit(record_property, system)


async def test_concurrent_erp_requests_use_server_side_deployment_and_keys(system, record_property):
    *_, security = system
    servers = [FakeERP(binding(tenant_id=t, vcpps_id=l, deployment_code='SYNTHETIC-' + l,
        api_key=['synthetic-token', 'synthetic-password', 'synthetic-not-a-real-token'][i],
        business_keys={**binding().business_keys, 'sku': 'SKU-' + l})) for i, (t, l) in enumerate(SCOPES)]
    async def dispatch(request):
        selected = next(s for s in servers if request.headers['x-api-key'] == s.binding.api_key.get_secret_value())
        await asyncio.sleep(0)
        return await selected.handle(request)
    async with httpx.AsyncClient(transport=httpx.MockTransport(dispatch)) as client:
        adapter = Source5Adapter([s.binding for s in servers], security, client=client)
        actors = [await security.actor_from_headers(HEADERS(s.binding.tenant_id)) for s in servers]
        results = await asyncio.gather(*(adapter.invoke(capability='get_order_context',
            context=ContextSpine(tenant_id=s.binding.tenant_id, vcpps_id=s.binding.vcpps_id), actor=a,
            parameters={'deploymentCode': 'FORGED', 'sku': 'FORGED', 'headers': {'X-API-Key': 'FORGED'}},
            correlation_id='synthetic-' + s.binding.vcpps_id) for s, a in zip(servers, actors)))
    for server, (evidence, trace) in zip(servers, results):
        assert trace.status == 'success' and evidence
        assert all(e.source_ref.startswith('erp://' + server.binding.deployment_code + '/') for e in evidence)
        for request in server.requests:
            assert request.headers['x-api-key'] == server.binding.api_key.get_secret_value()
            assert 'FORGED' not in str(request.url) + request.content.decode()
            if '/deployments/' in request.url.path:
                assert '/deployments/' + server.binding.deployment_code + '/' in request.url.path
        assert server.binding.api_key.get_secret_value() not in json.dumps([e.model_dump(mode='json') for e in evidence])
    record_property('erp_deployments', json.dumps([s.binding.deployment_code for s in servers]))


async def test_concurrent_workbench_queries_never_mix_contexts_or_model_packets(system):
    _, state, _, _, model, *_ = system
    results = await asyncio.gather(*(ask(system, origin['query'], origin['source_context'])
                                   for origin in state['origins']))
    assert model.call_count == 3
    for response, origin in zip(results, state['origins']):
        assert response.status_code == 200 and response.json()['answer']['outcome'] in {'answered', 'extractive'}
        assert origin['forbidden_phrase'] in response.text
        for foreign in state['origins']:
            if foreign is not origin:
                assert foreign['forbidden_phrase'] not in response.text
                assert foreign['card']['_id'] not in response.text
    for call in model.call_args_list:
        assert sum(o['forbidden_phrase'] in call.args[0] for o in state['origins']) == 1


@pytest.mark.parametrize('case', CASES, ids=[c['id'] for c in CASES])
async def test_direct_card_rehydration_cannot_cross_scope(system, case, record_property):
    *_, client, security = system
    state = system[1]
    card_id = next(o['card']['_id'] for o in state['origins'] if o['source_context'] == case['source_context'])
    own = await client.post('/rag/cards', json={'chunk_ids': [card_id], 'context': case['source_context']})
    assert own.status_code == 200 and len(own.json()['cards']) == 1
    foreign = await client.post('/rag/cards', json={'chunk_ids': [card_id], 'context': case['context']})
    assert foreign.status_code == 200 and foreign.json()['cards'] == []
    assert case['forbidden_phrase'] not in foreign.text
    audit(record_property, system)

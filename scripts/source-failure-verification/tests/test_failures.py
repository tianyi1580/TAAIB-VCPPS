"""Failure contracts through actual ws-b/internal ws-c Agentic composition."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
from unittest.mock import Mock

import httpx
import pytest
import requests

from backend.tests.test_workbench_agentic_flow import ask, CONTEXT, HEADERS
from backend.app.agentic_service import AgenticService
from taaib_workbench.adapters.transport import TransportResponse
from taaib_workbench.domain.enums import SourceCode

QUERIES = {'A': 'What does the manual say about startup?', 'R': 'What does the manual say about startup?',
           'T': 'What is happening right now?', 'D': 'What is the root cause of the throughput drop?',
           'E': 'What customer commitments does ERP report?'}


def saved(flow):
    return {**CONTEXT, 'run_id': 'run-a', 'time_window': deepcopy(flow[3]['window'])}


def verify(response, source, state, gap, model, record_property):
    assert response.status_code == 200, response.text
    data = response.json()
    decision = next(d for d in data['plan']['decisions'] if d['source'] == source)
    assert decision['selected'] and decision['state'] == state, (decision, data['gaps'])
    assert any(g['code'] == gap and g.get('source') == source for g in data['gaps']), data['gaps']
    assert data['answer']['outcome'] == 'no_evidence' and not data['answer']['cited_evidence_ids']
    assert not any(e['contributed'] for e in data['evidence'])
    assert 'synthetic-private-error' not in response.text
    model.assert_not_called()
    record_property('failure_contract', json.dumps({'source': source, 'state': state, 'gaps': data['gaps'],
        'trace_errors': [t.get('error_code') for t in data['trace'] if t['source'] == source],
        'outcome': data['answer']['outcome'], 'model_calls': model.call_count}))
    record_property('api_response',response.text)
    return data


@pytest.mark.parametrize('source', ['A', 'T', 'D', 'R', 'E'])
async def test_required_source_unbound_has_visible_gap_without_model(erp_flow, source, record_property):
    flow, _ = erp_flow
    infra = flow[1].helpers.workbench_infrastructure()
    code = SourceCode(source)
    infra.invocation.adapters.pop(code, None); infra.health.adapters.pop(code, None)
    response = await ask(flow, question=QUERIES[source], context=saved(flow))
    verify(response, source, 'unavailable', 'SOURCE_UNAVAILABLE', flow[4], record_property)


@pytest.mark.parametrize('source', ['A', 'R'])
@pytest.mark.parametrize('status', [503, 504])
async def test_context_or_document_transport_failure_is_not_no_data(flow, source, status, monkeypatch, record_property):
    adapter = flow[1].helpers.workbench_infrastructure().invocation.adapters[SourceCode(source)]
    original = adapter.transport.execute
    async def failed(req):
        if req.operation != 'health':
            return TransportResponse(ok=False, status_code=status, safe_error='Dependency unavailable')
        return await original(req)
    monkeypatch.setattr(adapter.transport, 'execute', failed)
    response = await ask(flow, question=QUERIES[source])
    data = verify(response, source, 'unavailable', 'SOURCE_CALL_FAILED', flow[4], record_property)
    assert not any(g['code'] in {'R_NO_MATCH', 'R_NO_SCOPED_EVIDENCE'} for g in data['gaps'])


@pytest.mark.parametrize('operation', ['query/plan', 'query/execute'])
async def test_internal_planning_or_execution_outage_stops_without_seed_answer(flow, operation, monkeypatch):
    async def down(*args, **kwargs): raise httpx.ReadTimeout('synthetic-private-error')
    monkeypatch.setattr(flow[5], 'request', down)
    response = await flow[0].post('/rag/workbench/' + operation, headers=HEADERS,
                  json={'question': QUERIES['R'], 'context': CONTEXT})
    assert response.status_code == 503 and 'synthetic-private-error' not in response.text
    assert not flow[1].bucket_store.jobs
    flow[4].assert_not_called()


@pytest.mark.parametrize('source', ['T', 'D'])
async def test_saved_source_transport_failure_is_a_visible_gap(flow, source, monkeypatch, record_property):
    security = flow[1].helpers.workbench_infrastructure().invocation.adapters[SourceCode(source)].security
    original = security.client.send
    async def send(request, **kwargs):
        if request.url.path != '/api/session' and request.url.path != '/api/vcpps-list':
            raise httpx.ConnectError('synthetic-private-error')
        return await original(request, **kwargs)
    monkeypatch.setattr(security.client, 'send', send)
    response = await ask(flow, question=QUERIES[source], context=saved(flow))
    verify(response, source, 'unavailable', 'SOURCE_CALL_FAILED', flow[4], record_property)


@pytest.mark.parametrize('case', ['stale', 'truncated', 'no-data'])
async def test_telemetry_failure_has_no_fresh_answer(flow, case, record_property):
    packet = flow[3]['telemetry_packet']
    if case == 'stale': packet['freshness_limit_seconds'] = 1
    elif case == 'truncated': packet['truncated'] = True
    else: packet.update(status='no_data', items=[])
    response = await ask(flow, question=QUERIES['T'], context=saved(flow))
    data = response.json()
    assert response.status_code == 200 and data['answer']['outcome'] == 'no_evidence'
    assert data['gaps'] and data['sufficiency'] == 'insufficient'
    flow[4].assert_not_called()
    record_property('failure_contract', json.dumps({'source':'T','case':case,'gaps':data['gaps'],
        'trace_errors':[t.get('error_code') for t in data['trace'] if t['source']=='T']}))


@pytest.mark.parametrize('reject_stale', [False, True])
async def test_saved_descriptive_age_is_visible_and_not_silently_fresh(flow, reject_stale, record_property):
    adapter = flow[1].helpers.workbench_infrastructure().invocation.adapters[SourceCode.DESCRIPTIVE_AI]
    adapter.reject_stale = reject_stale; adapter.freshness_limit_seconds = 1
    old = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
    flow[3]['descriptive_dashboard']['meta']['evidence_saved_at'] = old
    flow[3]['descriptive_pipeline']['updated_at'] = old
    response = await ask(flow, question=QUERIES['D'], context=saved(flow))
    assert response.status_code == 200
    data = response.json()
    if reject_stale:
        assert data['answer']['outcome'] == 'no_evidence'
        assert any(t.get('error_code') == 'D_SAVED_RUN_STALE' for t in data['trace'])
        flow[4].assert_not_called()
    else:
        items = [e for e in data['evidence'] if e['source'] == 'D']
        assert items and all(e['structured_data']['freshness_status'] == 'stale' for e in items)
        assert all('stale' in e['summary'].lower() for e in items)
    record_property('failure_contract', json.dumps({'source':'D','strict':reject_stale,'gaps':data['gaps'],
        'outcome':data['answer']['outcome']}))


@pytest.mark.parametrize('operation,status,state,gap,error', [
    ('handshake',401,'unavailable','SOURCE_CALL_FAILED','ERP_CREDENTIAL_REJECTED'),
    ('resources',403,'blocked','SOURCE_BLOCKED','ERP_POLICY_DENIED'),
    ('demand',404,'no_data','SOURCE_NO_DATA','ERP_NO_DATA'),
    ('demand',503,'unavailable','SOURCE_CALL_FAILED','ERP_UNAVAILABLE'),
])
async def test_erp_http_failures_are_visible_without_retry_or_cross_deployment(erp_flow, operation,status,state,gap,error,record_property):
    flow, server = erp_flow; server.errors[operation] = status
    response = await ask(flow, question=QUERIES['E'])
    data = verify(response, 'E', state, gap, flow[4], record_property)
    assert any(t.get('error_code') == error for t in data['trace'])
    assert sum(req.url.path.endswith('/' + operation) for req in server.requests) == 1
    assert not any(req.url.path.endswith(('/rag-audit','/usage')) for req in server.requests)
    for req in server.requests:
        if '/deployments/' in req.url.path: assert '/deployments/SYNTHETIC-ERP/' in req.url.path


@pytest.mark.parametrize('case', ['empty', 'stale', 'policy-drift'])
async def test_erp_unusable_evidence_never_reaches_model(erp_flow, case, record_property):
    flow, server = erp_flow
    def change(operation, payload):
        if case == 'policy-drift' and operation == 'modules': payload['effectivePolicy']['hash'] = 'changed-policy'
        elif operation == 'demand':
            if case == 'empty': payload['data'] = []
            else: payload['asOf'] = (datetime.now(timezone.utc)-timedelta(days=2)).isoformat()
        return payload
    server.patch = change
    response = await ask(flow, question=QUERIES['E'])
    assert response.status_code == 200 and response.json()['answer']['outcome'] == 'no_evidence'
    assert any(g['source'] == 'E' for g in response.json()['gaps'])
    flow[4].assert_not_called()
    assert not any(req.url.path.endswith(('/rag-audit','/usage')) for req in server.requests)
    record_property('failure_contract', json.dumps({'source':'E','case':case,'gaps':response.json()['gaps']}))


@pytest.mark.parametrize('case', ['timeout', 'tls', '503', 'wrapped-error', 'echo', 'malformed', 'ungrounded'])
async def test_actual_llm_client_failures_use_labelled_scoped_fallback(flow, case, monkeypatch, record_property):
    service = flow[1]; raw = Mock()
    if case == 'timeout': raw.side_effect = requests.Timeout('synthetic-private-error')
    elif case == 'tls': raw.side_effect = requests.exceptions.SSLError('synthetic-private-error')
    else:
        response = Mock()
        response.raise_for_status.side_effect = requests.HTTPError('synthetic-private-error') if case == '503' else None
        response.json.return_value = {'result': {'wrapped-error': 'Error calling LLM: synthetic-private-error',
           'echo':'Echo: system: synthetic-private-error', 'malformed':'{invalid json',
           'ungrounded':'Invented conclusion [999].'}.get(case, '')}
        raw.return_value = response
    monkeypatch.setattr(requests, 'post', raw)
    actual = Mock(wraps=lambda prompt, **kw: AgenticService._call_llm(service, prompt, **kw))
    monkeypatch.setattr(service, '_call_llm', actual)
    response = await ask(flow)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data['answer']['outcome'] == 'extractive' and data['answer']['cited_evidence_ids']
    assert 'Invented conclusion' not in response.text and 'synthetic-private-error' not in response.text
    assert 'Generated answer unavailable' in data['answer']['text'] or case in {'malformed','ungrounded'}
    expected = 'ANSWER_NOT_GROUNDED' if case in {'malformed','ungrounded'} else 'LLM_UNAVAILABLE'
    assert any(g['code']==expected for g in data['gaps'])
    record_property('api_response',response.text)
    raw.assert_called_once(); assert raw.call_args.kwargs['verify'] is True
    record_property('failure_contract', json.dumps({'model_case':case,'outcome':data['answer']['outcome'],
                           'model_calls':raw.call_count,'gaps':data['gaps']}))


@pytest.mark.parametrize('failure', ['timeout', 'http-503'])
async def test_host_authorization_failure_is_safe_and_precedes_any_source(flow,failure,monkeypatch):
    host = flow[2].identity.client
    original = host.send
    async def send(request, **kwargs):
        if request.url.path == '/api/session':
            if failure == 'timeout': raise httpx.ReadTimeout('synthetic-private-error')
            return httpx.Response(503, text='synthetic-private-error', request=request)
        return await original(request, **kwargs)
    monkeypatch.setattr(host,'send',send)
    response=await ask(flow)
    assert response.status_code==503 and 'synthetic-private-error' not in response.text
    assert 'CONTEXT_CHECK_UNAVAILABLE' in response.text
    assert not flow[3]['source_calls'] and not flow[1].bucket_store.jobs
    flow[4].assert_not_called()

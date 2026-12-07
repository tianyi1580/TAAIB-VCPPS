"""Actual ws-b router → internal ws-c ingress → existing Agentic modules.

Host session/membership, source transports and the LLM use isolated synthetic
seams. Neither a Seed execution loop nor development module ports may run.
"""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
from unittest.mock import Mock, AsyncMock

import httpx
from fastapi import FastAPI
import pytest

from backend.app.agentic_service import AgenticService
from backend.app.telemetry_evidence import telemetry_evidence_router
from backend.app.workbench_api import mount_agentic_workbench
from backend.app.workbench_runtime import build_workbench_infrastructure
from taaib_workbench.adapters.transport import TransportResponse
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.domain.models import ContextSpine
from taaib_workbench.integration.mount import mount_workbench
from taaib_workbench.integration.ws_a_security import WsASecurity
from taaib_workbench.services.execution import WorkbenchExecutionService

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'services/ws-b-knowledge-rag'))
import workbench_bindings

HEADERS = {'Authorization': 'Bearer synthetic-identity'}
CONTEXT = {'tenant_id': 'tenant-a', 'vcpps_id': 'line-a'}
QUESTION = 'What does the manual say about startup?'


@pytest.fixture
async def flow(monkeypatch):
    state = {'tenant': 'tenant-a', 'lines': ['line-a'], 'session_ok': True,
             'doc_status': 'active', 'approval': 'approved', 'empty': False, 'cross': False,
             'model': 'Close the valve before startup [2].', 'source_calls': [], 'host_calls': []}

    now = datetime.now(timezone.utc) - timedelta(seconds=5)
    start = now - timedelta(hours=1)
    state['window'] = {'start': start.isoformat(), 'end': now.isoformat()}
    state['telemetry_packet'] = {'source': 'timescale', 'source_ref': 'sensor_telemetry',
        'status': 'returned', 'truncated': False, 'freshness_limit_seconds': 300,
        'scope': {'machine_ids': ['M1']}, 'items': [{'id': 'series-a', 'signal_id': 'temperature',
        'signal_type': 'sensor', 'process_area_id': 'P1', 'machine_id': 'M1', 'points': 10,
        'min': 0, 'max': 2, 'mean': 1, 'unit': None, 'first_observed_at': start.isoformat(), 'observed_at': now.isoformat()}]}
    record = {'tenant': 'tenant-a', 'vcpps': 'line-a', 'run_id': 'run-a', 'sku_mode': 'all',
        'stream': 'stream-1', 'horizon': 'shift', 'goals': ['anomaly_detection', 'forecasting'],
        'sku_values': [], 'selected_descriptive_models': ['anomaly_detection', 'forecasting'],
        'time_window': {'start_utc': start.isoformat(), 'end_utc': now.isoformat()}}
    state['descriptive_dashboard'] = {
        'kpis': [],
        'zoneStatus': [{'zoneId': '1', 'zoneName': 'Mixing', 'severity': 'high', 'statusLabel': 'Alert', 'updatedAt': now.isoformat(), 'alertsCount': 1, 'source': 'live'}],
        'insight': {'zoneId': '1', 'zoneName': 'Mixing', 'timestampUtc': now.isoformat(),
                    'summary': 'Isolation Forest detected high anomaly pressure in Mixing.',
                    'actual': 0.85, 'predicted': 0.88, 'residual': 0.18, 'regime': 'TRANSIENT',
                    'anomalyScore': 0.88, 'threshold': 0.70, 'isAnomaly': True, 'confidenceScore': 0.88,
                    'evidenceUsed': [], 'modelUsed': 'LIVE_INFLUX_IF', 'policyProfile': 'balanced', 'dqi': 0.91},
        'forecast': {'points': [], 'summary': 'Throughput may decrease over the next shift.',
                     'avgActual': 120.0, 'avgPredicted': 108.0, 'avgResidual': -2.1, 'trend': 'decreasing',
                     'horizon': 'shift', 'provenanceMode': 'runtime_trained_baseline',
                     'provenanceLabel': 'Runtime-trained baseline (unvalidated)'},
        'meta': {
            'run_compute_status': 'completed',
            'scope_validation_status': 'ok',
            'evidence_saved_at': now.isoformat(),
            'model_execution_status': {'anomaly_detection': 'executed', 'forecasting': 'executed'},
            'forecast_provenance_mode': 'runtime_trained_baseline',
            'anomaly_provenance_mode': 'validated_model_artifact',
            'grasp_rl_provenance_mode': 'rule_based_heuristic',
            'grasp_rl_artifacts': {
                'status': 'unavailable',
                'provenance_mode': 'rule_based_heuristic',
                'missing_inputs': ['quality_yield'],
                'regime_segmentation': {'current_regime': 'unavailable'},
                'policy_candidates': [],
                'selected_policy': None,
            },
        },
    }
    state['descriptive_pipeline'] = {
        'tenant': 'tenant-a',
        'vcpps': 'line-a',
        'run_id': 'run-a',
        'updated_at': now.isoformat(),
        'gold': {
            'live_anomaly_model': {'status': 'ok', 'provenance_mode': 'validated_model_artifact'},
            'live_forecast_model': {'status': 'ok', 'provenanceMode': 'runtime_trained_baseline', 'provenance_mode': 'runtime_trained_baseline'},
            'grasp_rl_artifacts': state['descriptive_dashboard']['meta']['grasp_rl_artifacts'],
        },
    }
    store = Mock()
    store.get_session.return_value = (record, 'memory', 'retrieved', [])
    reader = Mock(side_effect=lambda ctx, rec: {**deepcopy(state['telemetry_packet']), 'context': ctx.model_dump(mode='json')})
    state['telemetry_reader'] = reader
    telemetry_app = FastAPI()
    telemetry_app.include_router(telemetry_evidence_router(store=store,
        session_provider=lambda **kw: {'authenticated': True, 'tenantId': state['tenant'],
            'userId': 'operator-a', 'tenantSource': 'vcpps_api_subscription_tenant'},
        listing_provider=lambda tenant: {'source': 'live', 'items': [{'id': l, 'tenant_id': tenant} for l in state['lines']]}, reader=reader))

    async def host(request):
        state['host_calls'].append(request)
        if request.url.path == '/api/session':
            if not state['session_ok'] or request.headers.get('authorization') != HEADERS['Authorization']:
                return httpx.Response(401)
            return httpx.Response(200, json={'authenticated': True, 'tenantId': state['tenant'],
                'userId': 'operator-a', 'tenantSource': 'vcpps_api_subscription_tenant'})
        if request.url.path == '/api/vcpps-list':
            return httpx.Response(200, json={'source': 'live', 'items': [
                {'id': line, 'tenant_id': state['tenant']} for line in state['lines']]})
        if request.url.path == '/api/telemetry-evidence':
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=telemetry_app), base_url='http://host') as client:
                return await client.post('/api/telemetry-evidence', content=request.content, headers=request.headers)
        if request.url.path == '/internal/workbench/runs/run-a/context':
            if not state['session_ok'] or request.headers.get('authorization') != HEADERS['Authorization']:
                return httpx.Response(401)
            return httpx.Response(200, json=deepcopy(record))
        if request.url.path == '/api/dashboard':
            if request.url.params.get('evidenceOnly') != 'true':
                return httpx.Response(422)
            return httpx.Response(200, json=deepcopy(state['descriptive_dashboard']))
        if request.url.path == '/api/run-pipeline':
            return httpx.Response(200, json=deepcopy(state['descriptive_pipeline']))
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(host), base_url='http://ws-a:8000') as host_client:
        service = AgenticService()
        infrastructure = build_workbench_infrastructure()
        service.helpers._workbench_infrastructure = infrastructure

        async def transport(request):
            state['source_calls'].append(request)
            if request.operation == 'describe_context':
                payload = {'vcpps_id': 'line-a', 'available_skus': [], 'display_name': 'Selected line'}
            else:
                payload = {'results': [] if state['empty'] else [{'score': 0.9, 'chunk_id': 'chunk-a', 'card': {
                    'doc_id': 'manual-a', 'doc_title': 'Startup Manual', 'text': 'Close the valve before startup.',
                    'locations': [{'page': 3}], 'status': state['doc_status'], 'approval_status': state['approval'],
                    **state.get('document_fields', {})}}]}
            return TransportResponse(ok=True, status_code=200, data=payload)

        for code in (SourceCode.AAS, SourceCode.RAG_DOCUMENTS):
            infrastructure.invocation.adapters[code].transport.execute = AsyncMock(side_effect=transport)
        security = WsASecurity(client=host_client)
        # T and D stay bound to the real saved-run adapters; their host transport is synthetic.
        infrastructure.invocation.adapters[SourceCode.TELEMETRY].security = security
        infrastructure.invocation.adapters[SourceCode.DESCRIPTIVE_AI].security = security
        model = Mock(side_effect=lambda *args, **kwargs: state['model'])
        monkeypatch.setattr(service, '_call_llm', model)
        # Calling this loop would violate the production integration contract.
        monkeypatch.setattr(WorkbenchExecutionService, 'execute', AsyncMock(side_effect=AssertionError('Seed loop ran')))
        monkeypatch.setattr(WorkbenchExecutionService, 'plan', AsyncMock(side_effect=AssertionError('Seed loop ran')))
        internal = FastAPI()
        mount_agentic_workbench(internal, service, security=security)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=internal), base_url='http://ws-c:8002') as ws_c:
            services = workbench_bindings.build_platform_workbench_services(host_client=host_client, agentic_client=ws_c)
            api_app = FastAPI()
            mount_workbench(api_app, prefix='/rag/workbench', services=services)
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api_app), base_url='http://test') as api:
                yield api, service, services, state, model, ws_c


async def ask(flow, *, question=QUESTION, context=None, headers=None):
    return await flow[0].post('/rag/workbench/query/execute', headers=HEADERS if headers is None else headers,
        json={'question': question, 'context': context or CONTEXT,
              'actor': {'user_id': 'browser-admin', 'roles': ['admin']}})


async def test_real_modules_answer_retain_and_replay_without_seed_loop(flow):
    response = await ask(flow)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data['answer']['outcome'] == 'answered', json.dumps(data['gaps'])
    assert len(data['answer']['cited_evidence_ids']) == 1
    doc = next(e for e in data['evidence'] if e['source'] == 'R')
    assert doc['citations'][0]['page'] == 3 and doc['contributed']
    job = flow[1].bucket_store.get_job(data['correlation_id'])
    assert job.scope.user_id == 'operator-a'
    assert 'evidence_plan' in [s['stage'] for s in job.stage_history]
    assert {p['reason_code'] for p in data['policy_decisions']} >= {'PRE_ANSWER_ALLOWED', 'POST_ANSWER_ALLOWED'}
    assert 'synthetic-identity' not in json.dumps(data) + repr(job)
    source_count, model_count = len(flow[3]['source_calls']), flow[4].call_count
    replay = await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)
    assert replay.status_code == 200, replay.text
    assert replay.json()['answer'] == data['answer']
    assert replay.json()['question'] == QUESTION
    assert len(flow[3]['source_calls']) == source_count and flow[4].call_count == model_count


async def test_plan_uses_existing_director_without_retrieval_or_model(flow):
    response = await flow[0].post('/rag/workbench/query/plan', headers=HEADERS,
        json={'question': QUESTION, 'context': CONTEXT})
    assert response.status_code == 200, response.text
    assert {d['source'] for d in response.json()['plan']['decisions'] if d['selected']} == {'A', 'R'}
    assert all(call.operation == 'health' for call in flow[3]['source_calls']) and not flow[4].called
    assert not flow[1].bucket_store.jobs


@pytest.mark.parametrize('context,headers,code', [
    ({'tenant_id': 'tenant-b', 'vcpps_id': 'line-a'}, HEADERS, 403),
    ({'tenant_id': 'tenant-a', 'vcpps_id': 'other-line'}, HEADERS, 403),
    (CONTEXT, {}, 401),
])
async def test_authorization_before_job_sources_and_model(flow, context, headers, code):
    response = await ask(flow, context=context, headers=headers)
    assert response.status_code == code, response.text
    assert not flow[1].bucket_store.jobs and not flow[3]['source_calls'] and not flow[4].called


async def test_ws_c_independently_authenticates_and_ignores_actor_body(flow):
    response = await flow[5].post('/internal/workbench/query/execute', json={
        'question': QUESTION, 'context': CONTEXT, 'actor': {'user_id': 'forged', 'roles': ['admin']}})
    assert response.status_code == 401
    assert not flow[1].bucket_store.jobs


@pytest.mark.parametrize('patch', [{'empty': True}, {'doc_status': 'superseded'}, {'approval': 'pending'}])
async def test_missing_or_ineligible_evidence_never_calls_model(flow, patch):
    flow[3].update(patch)
    response = await ask(flow)
    assert response.status_code == 200, response.text
    assert response.json()['answer']['outcome'] == 'no_evidence', response.json()
    flow[4].assert_not_called()


async def test_invalid_citations_use_labelled_extractive_fallback(flow):
    flow[3]['model'] = 'Invented answer [99].'
    response = await ask(flow)
    assert response.status_code == 200, response.text
    answer = response.json()['answer']
    assert answer['outcome'] == 'extractive' and 'Invented answer' not in answer['text']


async def test_replay_rechecks_current_membership_and_tenant(flow):
    data = (await ask(flow)).json()
    flow[3]['lines'] = []
    response = await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)
    assert response.status_code == 403
    flow[3]['lines'] = ['line-a']
    flow[3]['tenant'] = 'tenant-b'
    response = await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)
    assert response.status_code == 403


async def test_no_bound_descriptive_or_erp_becomes_explicit_gap(flow):
    response = await ask(flow, question='What is the root cause of the throughput drop?')
    assert response.status_code == 200, response.text
    assert response.json()['answer']['outcome'] == 'no_evidence'
    assert any(g['source'] == 'D' for g in response.json()['gaps'])
    flow[4].assert_not_called()


async def test_model_outage_returns_source_passages_without_fabricated_answer(flow):
    flow[4].side_effect = RuntimeError('synthetic-private-model-error')
    response = await ask(flow)
    assert response.status_code == 200
    answer = response.json()['answer']
    assert answer['outcome'] == 'extractive'
    assert 'Generated answer unavailable' in answer['text']
    assert 'synthetic-private-model-error' not in response.text


async def test_post_answer_gate_rejects_composer_citations_outside_booster(flow, monkeypatch):
    monkeypatch.setattr(flow[1], 'compose_workbench_answer', Mock(return_value={
        'text': 'Forged output', 'outcome': 'answered', 'cited_evidence_ids': ['unknown-id']}))
    response = await ask(flow)
    assert response.status_code == 200
    assert response.json()['answer']['outcome'] == 'no_evidence'
    assert 'Forged output' not in response.text
    assert any(p['reason_code'] == 'POST_ANSWER_BLOCKED' for p in response.json()['policy_decisions'])


async def test_budget_omission_blocks_incomplete_answer_before_llm(flow, monkeypatch):
    monkeypatch.setenv('WORKBENCH_EVIDENCE_BYTE_BUDGET', '1')
    response = await ask(flow)
    assert response.status_code == 200
    assert response.json()['answer']['outcome'] == 'no_evidence'
    assert any(g['code'] == 'EVIDENCE_BUDGET_LIMIT' for g in response.json()['gaps'])
    flow[4].assert_not_called()


async def test_lost_internal_identity_blocks_even_after_browser_gateway_check(flow):
    # First actor resolution on ws-b succeeds; second independent check on ws-c fails.
    original = flow[2].identity.actor_from_headers
    async def expire(headers):
        actor = await original(headers)
        flow[3]['session_ok'] = False
        return actor
    flow[2].identity.actor_from_headers = expire
    response = await ask(flow)
    assert response.status_code == 401
    assert not flow[1].bucket_store.jobs and not flow[4].called


async def test_expired_job_is_not_replayed(flow):
    data = (await ask(flow)).json()
    flow[1].bucket_store.get_job(data['correlation_id']).last_updated_at -= timedelta(days=2)
    source_count, model_count = len(flow[3]['source_calls']), flow[4].call_count
    response = await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)
    assert response.status_code == 410 and response.json()['detail'] == 'REPLAY_EXPIRED'
    assert len(flow[3]['source_calls']) == source_count and flow[4].call_count == model_count


async def test_replay_reports_its_expiry_and_keeps_expired_distinct_from_unknown(flow):
    data = (await ask(flow)).json()
    replay = await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)
    expires = datetime.fromisoformat(replay.json()['expires_at'].replace('Z', '+00:00'))
    assert timedelta(hours=23) < expires - datetime.now(timezone.utc) <= timedelta(hours=24)
    unknown = await flow[0].get('/rag/workbench/evidence/never-recorded', headers=HEADERS)
    assert unknown.status_code == 404 and unknown.json()['detail'] == 'REPLAY_NOT_FOUND'
    # A later query clears the expired job; its scope is kept so the answer stays "expired".
    flow[1].bucket_store.get_job(data['correlation_id']).last_updated_at -= timedelta(days=2)
    assert (await ask(flow)).status_code == 200
    assert flow[1].bucket_store.get_job(data['correlation_id']) is None
    response = await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)
    assert response.status_code == 410 and response.json()['detail'] == 'REPLAY_EXPIRED'


async def test_expired_replay_is_authorised_before_it_is_disclosed(flow):
    data = (await ask(flow)).json()
    flow[1].bucket_store.get_job(data['correlation_id']).last_updated_at -= timedelta(days=2)
    flow[3]['tenant'] = 'tenant-b'
    response = await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)
    assert response.status_code == 403
    flow[3]['tenant'] = 'tenant-a'
    flow[3]['lines'] = []
    response = await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)
    assert response.status_code == 403


async def test_replay_record_carries_no_identity_or_credentials(flow):
    data = (await ask(flow)).json()
    replay = (await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)).json()
    text = json.dumps(replay)
    assert 'actor' not in replay
    for value in ('operator-a', 'browser-admin', 'synthetic-identity', 'Bearer'):
        assert value not in text


async def test_internal_outage_has_no_seed_fallback(flow, monkeypatch):
    async def down(*args, **kwargs):
        raise httpx.ReadTimeout('synthetic-internal-secret')
    monkeypatch.setattr(flow[5], 'request', down)
    response = await ask(flow)
    assert response.status_code == 503 and 'synthetic-internal-secret' not in response.text
    flow[4].assert_not_called()


async def test_status_reports_remote_lifecycle_without_fake_module_ports(flow):
    response = await flow[0].get('/rag/workbench/status')
    assert response.json()['execution_bound']
    assert flow[2].director is flow[2].buckets is flow[2].booster is flow[2].enforcement is None


async def test_saved_telemetry_reaches_shared_workbench_flow_and_source_refs(flow):
    flow[3]['model'] = 'Observed mean 1 with unknown units [2].'
    context = {**CONTEXT, 'run_id': 'run-a', 'time_window': flow[3]['window']}
    response = await ask(flow, question='What is happening right now?', context=context)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data['answer']['outcome'] == 'answered', json.dumps(data['gaps'])
    source = next(item for item in data['evidence'] if item['source'] == 'T')
    assert source['source_record_id'] == 'series-a' and source['contributed']
    assert 'min 0' in source['summary']
    assert flow[3]['telemetry_reader'].call_count == 1
    assert 'synthetic-identity' not in json.dumps(data)


@pytest.mark.parametrize('case', ['stale', 'truncated', 'empty', 'window_mismatch'])
async def test_saved_telemetry_failure_blocks_answer_in_shared_flow(flow, case):
    context = {**CONTEXT, 'run_id': 'run-a', 'time_window': deepcopy(flow[3]['window'])}
    packet = flow[3]['telemetry_packet']
    if case == 'stale':
        packet['freshness_limit_seconds'] = 1
    elif case == 'truncated':
        packet['truncated'] = True
    elif case == 'empty':
        packet.update(status='no_data', items=[])
    else:
        context['time_window']['start'] = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
    response = await ask(flow, question='What is happening right now?', context=context)
    assert response.status_code == 200, response.text
    assert response.json()['answer']['outcome'] == 'no_evidence'
    assert response.json()['sufficiency'] == 'insufficient'
    flow[4].assert_not_called()
    if case == 'window_mismatch':
        flow[3]['telemetry_reader'].assert_not_called()


@pytest.mark.parametrize('case', [
    'invalid_mean', 'duplicate_series', 'duplicate_id', 'first_outside_window',
    'first_after_last', 'fractional_count', 'boolean_count', 'boolean_measurement',
    'blank_id', 'invalid_scope', 'string_truncation', 'unknown_unit',
])
async def test_invalid_saved_telemetry_is_withheld_before_workbench_model(flow, case):
    context = {**CONTEXT, 'run_id': 'run-a', 'time_window': deepcopy(flow[3]['window'])}
    packet = flow[3]['telemetry_packet']
    item = packet['items'][0]
    if case == 'invalid_mean':
        item['mean'] = 100
    elif case == 'duplicate_series':
        packet['items'].append({**item, 'id': 'series-b'})
    elif case == 'duplicate_id':
        packet['items'].append({**item, 'signal_id': 'other-signal'})
    elif case == 'first_outside_window':
        item['first_observed_at'] = (datetime.fromisoformat(context['time_window']['start']) - timedelta(seconds=1)).isoformat()
    elif case == 'first_after_last':
        item['first_observed_at'] = (datetime.fromisoformat(item['observed_at']) + timedelta(seconds=1)).isoformat()
    elif case == 'fractional_count':
        item['points'] = 1.5
    elif case == 'boolean_count':
        item['points'] = True
    elif case == 'boolean_measurement':
        item['mean'] = True
    elif case == 'blank_id':
        item['id'] = ' '
    elif case == 'invalid_scope':
        packet['scope'] = {'machine_ids': 'M1'}
    elif case == 'string_truncation':
        packet['truncated'] = 'false'
    else:
        item['unit'] = 'invented-unit'
    response = await ask(flow, question='What is happening right now?', context=context)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data['answer']['outcome'] == 'no_evidence'
    assert not any(item['source'] == 'T' for item in data['evidence'])
    trace = next(item for item in data['trace'] if item['source'] == 'T')
    assert trace['error_code'] == 'TELEMETRY_INVALID_EVIDENCE'
    flow[4].assert_not_called()


async def test_saved_telemetry_replay_retains_exact_window_without_source_or_model_reread(flow):
    flow[3]['model'] = 'Observed mean 1 with unknown units [2].'
    context = {**CONTEXT, 'run_id': 'run-a', 'time_window': deepcopy(flow[3]['window'])}
    data = (await ask(flow, question='What is happening right now?', context=context)).json()
    assert data['answer']['outcome'] == 'answered'
    item = next(item for item in data['evidence'] if item['source'] == 'T')
    expected = ContextSpine.model_validate(context).model_dump(mode='json')
    assert item['context'] == expected
    assert item['structured_data']['time_window'] == expected['time_window']
    assert item['structured_data']['min'] == 0
    counts = (flow[3]['telemetry_reader'].call_count, flow[4].call_count)
    replay = await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)
    assert replay.status_code == 200
    assert replay.json()['evidence'] == data['evidence']
    assert replay.json()['answer'] == data['answer']
    assert (flow[3]['telemetry_reader'].call_count, flow[4].call_count) == counts
    flow[3]['lines'] = []
    assert (await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)).status_code == 403
    assert (flow[3]['telemetry_reader'].call_count, flow[4].call_count) == counts


@pytest.fixture
async def erp_flow(flow):
    from backend.tests.erp_source_fixture import FakeERP, binding
    from taaib_workbench.integration.erp_source5 import Source5Adapter
    selected = binding().model_copy(update={'run_business_keys': {'run-a': binding().business_keys}})
    server = FakeERP(selected)
    async with httpx.AsyncClient(transport=httpx.MockTransport(server.handle)) as http:
        adapter = Source5Adapter([selected], flow[2].identity, client=http)
        adapter._sleep = AsyncMock()
        infrastructure = flow[1].helpers.workbench_infrastructure()
        infrastructure.invocation.adapters[SourceCode.ERP] = adapter
        infrastructure.health.adapters[SourceCode.ERP] = adapter
        yield flow, server


async def test_erp_business_answer_uses_existing_agentic_path_and_audits_only_final_citations(erp_flow, record_property):
    flow, server = erp_flow
    flow[3]['model'] = 'The ERP demand record reports an open customer commitment [2].'
    response = await ask(flow, question='What customer commitments does ERP report?')
    record_property('api_response', response.text)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data['answer']['outcome'] == 'answered', data['gaps']
    item = next(item for item in data['evidence'] if item['source'] == 'E')
    assert item['contributed'] and item['structured_data']['deploymentCode'] == 'SYNTHETIC-ERP'
    assert item['structured_data']['realityClass'] == 'ACTUAL'
    assert [trace['action'] for trace in data['trace'] if trace['source'] == 'E'] == ['invoke', 'rag-audit', 'usage']
    callback = json.loads(next(req for req in server.requests if req.url.path.endswith('/rag-audit')).content)
    assert callback['correlationId'] == data['correlation_id']
    assert callback['evidenceReferences'] == [item['source_ref']]
    assert 'What customer commitments' not in json.dumps(callback)
    assert 'synthetic-erp-key' not in response.text
    count, model_count = len(server.requests), flow[4].call_count
    replay = await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)
    assert replay.status_code == 200 and replay.json()['answer'] == data['answer']
    assert len(server.requests) == count and flow[4].call_count == model_count
    flow[3]['tenant'] = 'tenant-b'
    assert (await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)).status_code == 403
    assert len(server.requests) == count


@pytest.mark.parametrize('status, attempts', [(503, 3), (403, 1)])
@pytest.mark.parametrize('failure', ['rag-audit', 'usage'])
async def test_erp_callback_failure_withholds_final_answer_and_remains_visible(erp_flow, failure, status, attempts, record_property):
    flow, server = erp_flow
    server.errors[failure] = status
    flow[3]['model'] = 'The demand record reports a customer commitment [2].'
    response = await ask(flow, question='What customer commitments does ERP report?')
    record_property('api_response', response.text)
    assert response.status_code == 200
    data = response.json()
    assert data['answer']['outcome'] == 'no_evidence'
    assert not data['answer']['cited_evidence_ids']
    assert not any(item['contributed'] for item in data['evidence'])
    assert any(gap['code'] == 'ERP_AUDIT_FAILED' for gap in data['gaps'])
    # Only a callback the ERP did not accept (503) is sent again, within the limit.
    assert sum(req.url.path.endswith('/' + failure) for req in server.requests) == attempts
    failed = [trace for trace in data['trace'] if trace['source'] == 'E' and trace['status'] == 'error']
    assert failed[-1]['action'] == failure and failed[-1]['safe_message'].endswith(f'{attempts} attempt' + ('s' if attempts > 1 else ''))
    replay = (await flow[0].get('/rag/workbench/evidence/' + data['correlation_id'], headers=HEADERS)).json()
    assert replay['trace'] == data['trace']


async def test_unused_erp_evidence_sends_no_callback(erp_flow):
    flow, server = erp_flow
    flow[3]['model'] = 'The selected line identity is available [1].'
    response = await ask(flow, question='What customer commitments does ERP report?')
    assert response.status_code == 200 and response.json()['answer']['outcome'] == 'no_evidence'
    assert any(gap['code'] == 'ERP_REQUIRED_CITATION_MISSING' for gap in response.json()['gaps'])
    assert not any(req.url.path.endswith(('/rag-audit', '/usage')) for req in server.requests)


async def test_erp_local_field_policy_also_removes_summary_and_citation_copies(erp_flow):
    from taaib_workbench.domain.models import SourcePolicyProfile
    flow, server = erp_flow
    infrastructure = flow[1].helpers.workbench_infrastructure()
    await infrastructure.policy.store.put(SourcePolicyProfile(source=SourceCode.ERP, redact_fields=['OrderedQuantity']))
    response = await ask(flow, question='What customer commitments does ERP report?')
    assert response.status_code == 200
    data = response.json()
    assert data['answer']['outcome'] == 'no_evidence'
    item = next(item for item in data['evidence'] if item['source'] == 'E')
    assert item['rejected_reason'] == 'ERP_FIELD_POLICY_BLOCK'
    assert item['citations'] == [] and 'SYNTHETIC-RECORD' not in json.dumps(item)
    flow[4].assert_not_called()
    assert not any(req.url.path.endswith(('/rag-audit', '/usage')) for req in server.requests)


async def test_erp_policy_denial_is_blocked_not_reported_as_an_outage(erp_flow):
    flow, server = erp_flow
    server.errors['resources'] = 403
    response = await ask(flow, question='What customer commitments does ERP report?')
    data = response.json()
    decision = next(item for item in data['plan']['decisions'] if item['source'] == 'E')
    assert decision['state'] == 'blocked' and decision['policy_result'] == 'blocked'
    assert any(gap['code'] == 'SOURCE_BLOCKED' and gap['source'] == 'E' for gap in data['gaps'])
    flow[4].assert_not_called()


async def test_q010_saved_run_includes_erp_demand_and_confirms_evidence_use(erp_flow):
    flow, server = erp_flow
    flow[3]['model'] = 'The ERP demand record provides customer commitments [4].'
    context = {**CONTEXT, 'run_id': 'run-a', 'time_window': flow[3]['window']}
    response = await ask(flow, question='Is current plant operation putting business commitments at risk?', context=context)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data['answer']['outcome'] == 'answered', data['gaps']
    assert {item['source'] for item in data['evidence']} == {'A', 'T', 'D', 'E'}
    assert any(item['source'] == 'E' and item['contributed'] for item in data['evidence'])
    assert any(trace['action'] == 'rag-audit' and trace['status'] == 'success' for trace in data['trace'])


@pytest.mark.parametrize('question,capability', [
    ('What is the cost impact on business commitments?', 'get_financial_context'),
    ('What inventory is available for our business commitments?', 'get_inventory_context'),
    ('What maintenance work orders affect customer commitments?', 'get_maintenance_context'),
])
async def test_existing_director_selects_specific_erp_capability(flow, question, capability):
    response = await flow[0].post('/rag/workbench/query/plan', headers=HEADERS,
        json={'question': question, 'context': CONTEXT})
    assert response.status_code == 200, response.text
    decision = next(item for item in response.json()['plan']['decisions'] if item['source'] == 'E')
    assert decision['selected'] and decision['capability'] == capability


async def test_bucket_capacity_fails_closed_and_expires_only_workbench_jobs(flow, monkeypatch):
    monkeypatch.setenv('WORKBENCH_MAX_ACTIVE_JOBS', '1')
    first = (await ask(flow)).json()
    calls = flow[4].call_count
    response = await ask(flow)
    assert response.status_code == 503 and flow[4].call_count == calls
    job = flow[1].bucket_store.get_job(first['correlation_id'])
    job.last_updated_at -= timedelta(days=2)
    response = await ask(flow)
    assert response.status_code == 200
    assert flow[1].bucket_store.get_job(first['correlation_id']) is None


@pytest.mark.parametrize('field', ['aas_shell_id', 'aas_path', 'module_id', 'submodule_id'])
async def test_unverified_fine_scope_mapping_blocks_without_widening(flow, field):
    response = await ask(flow, context={**CONTEXT, field: 'narrow-selection'})
    assert response.status_code == 422
    assert response.json()['detail'] == 'WORKBENCH_SCOPE_MAPPING_UNAVAILABLE'
    assert not flow[3]['source_calls'] and not flow[1].bucket_store.jobs
    flow[4].assert_not_called()


async def test_saved_descriptive_reaches_shared_workbench_flow_with_provenance(flow):
    flow[3]['model'] = 'Throughput drop aligns with Mixing anomaly (validated_model_artifact) and runtime-trained baseline forecast [2, 3].'
    context = {**CONTEXT, 'run_id': 'run-a', 'time_window': flow[3]['window']}
    response = await ask(flow, question='What is the root cause of the throughput drop?', context=context)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data['answer']['outcome'] == 'answered', json.dumps(data['gaps'])
    d_item = next(item for item in data['evidence'] if item['source'] == 'D')
    assert d_item['source_ref'] == 'run:run-a'
    assert d_item['contributed']
    assert d_item['structured_data']['provenance_modes'] == {
        'anomaly_detection': 'validated_model_artifact',
        'forecasting': 'runtime_trained_baseline',
    }
    assert 'grasp_rl_artifacts' not in d_item['structured_data']
    assert 'runtime_trained_baseline' in d_item['summary']
    assert 'synthetic-identity' not in json.dumps(data)


def test_bucket_store_retains_scoped_handles_and_rejects_cross_scope_reuse(monkeypatch):
    from backend.app.rag.agentic_buckets import InMemoryBucketStore
    from taaib_workbench.domain.models import ContextSpine, EvidenceEnvelope

    store = InMemoryBucketStore()
    ctx_a = ContextSpine(tenant_id='tenant-a', vcpps_id='line-a', run_id='run-a')
    ctx_b = ContextSpine(tenant_id='tenant-a', vcpps_id='line-b', run_id='run-a')
    env_a = EvidenceEnvelope(
        evidence_id='ev-1',
        correlation_id='corr-1',
        source=SourceCode.AAS,
        capability='describe_context',
        context=ctx_a,
        source_ref='vcpps:line-a',
        source_record_id='line-a',
        summary='Line A context',
    )
    store.retain_workbench('corr-1', [env_a], ctx_a)
    assert store._workbench_records['corr-1']['scope'] == ('tenant-a', 'line-a', 'run-a')
    with pytest.raises(ValueError, match='BUCKET_SCOPE_MISMATCH'):
        store.retain_workbench('corr-1', [env_a], ctx_b)

    monkeypatch.setenv('TAAIB_WORKBENCH_AUDIT_STORE', 'mongo')
    monkeypatch.setenv('TAAIB_WORKBENCH_MONGO_URI', 'mongodb://synthetic.invalid')
    monkeypatch.setenv('TAAIB_WORKBENCH_MONGO_DATABASE', 'vcpps')
    with pytest.raises(ValueError, match='Invalid workbench persistence configuration'):
        store.retain_workbench('corr-2', [env_a], ctx_a)


def test_four_source_booster_packet_compacts_envelopes_and_supports_tokenizer_fallback(monkeypatch):
    from backend.app.rag.agentic_booster import PromptPackageBuilder
    from taaib_workbench.domain.models import Citation, ContextSpine, EvidenceEnvelope, QueryRequest

    ctx = ContextSpine(tenant_id='tenant-a', vcpps_id='line-a', run_id='run-a')
    req = QueryRequest(question='Which constraint is limiting the selected vCPPS most strongly?', context=ctx)
    envelopes = []
    for idx in range(18):
        source = [SourceCode.AAS, SourceCode.TELEMETRY, SourceCode.DESCRIPTIVE_AI, SourceCode.RAG_DOCUMENTS][idx % 4]
        envelopes.append(
            EvidenceEnvelope(
                evidence_id=f'ev-{idx}',
                correlation_id='corr-4src',
                source=source,
                capability='search' if source == SourceCode.RAG_DOCUMENTS else 'read',
                context=ctx,
                source_ref=f'ref-{idx}',
                source_record_id=f'rec-{idx}',
                summary='Operating limit and thermal variance observation across packaging line. ' * 4,
                citations=[
                    Citation(
                        label=f'Doc {idx}',
                        source_ref=f'ref-{idx}',
                        page=1 + (idx % 4),
                        bbox=[36.0, 100.0, 540.0, 240.0],
                    )
                ],
                raw_reference='x' * 600,
                structured_data={
                    'doc_title': 'Operating Manual',
                    'provenance_modes': {'forecasting': 'runtime_trained_baseline'},
                    'unused_large_nested': {'payload': 'y' * 600},
                },
            )
        )
    # Even under the earlier 16 KB byte limit, 18 multi-source envelopes now fit cleanly.
    monkeypatch.setenv('WORKBENCH_EVIDENCE_BYTE_BUDGET', '16384')
    packet = PromptPackageBuilder.build_workbench_packet(req, envelopes)
    assert packet['omitted_evidence_ids'] == []
    assert len(packet['evidence']) == 18
    assert packet['budget_unit'] == 'utf8_bytes'

    # Configured tokenizer supplies token counts; tokenizer failure falls back safely to utf8_bytes.
    tok_packet = PromptPackageBuilder.build_workbench_packet(req, envelopes, token_counter=lambda txt: len(txt.split()))
    assert tok_packet['budget_unit'] == 'tokens'
    assert tok_packet['omitted_evidence_ids'] == []

    def _broken_tokenizer(_txt: str) -> int:
        raise RuntimeError('tokenizer unreachable')

    fallback_packet = PromptPackageBuilder.build_workbench_packet(req, envelopes, token_counter=_broken_tokenizer)
    assert fallback_packet['budget_unit'] == 'utf8_bytes'
    assert fallback_packet['omitted_evidence_ids'] == []


def test_booster_default_budgets_fit_large_rag_top_k_20_and_five_sources(monkeypatch):
    from backend.app.rag.agentic_booster import PromptPackageBuilder
    from taaib_workbench.domain.models import Citation, ContextSpine, EvidenceEnvelope, QueryRequest

    monkeypatch.delenv('WORKBENCH_EVIDENCE_TOKEN_BUDGET', raising=False)
    monkeypatch.delenv('WORKBENCH_EVIDENCE_BYTE_BUDGET', raising=False)
    ctx = ContextSpine(tenant_id='tenant-a', vcpps_id='line-01', run_id='run-a')
    req = QueryRequest(question='Summarize full five-source plant context and all 20 retrieved passages.', context=ctx)
    sources = (
        [SourceCode.RAG_DOCUMENTS] * 20
        + [SourceCode.TELEMETRY] * 5
        + [SourceCode.DESCRIPTIVE_AI] * 3
        + [SourceCode.AAS, SourceCode.ERP]
    )
    envelopes = [
        EvidenceEnvelope(
            evidence_id=f'large-{idx}',
            correlation_id='corr-large',
            source=src,
            capability='search_documents' if src == SourceCode.RAG_DOCUMENTS else 'summary',
            source_ref=f'ref-{idx}',
            context=ctx,
            summary=f'Passage {idx}: ' + ('operating procedure limit and sensor window observation ' * 24),
            citations=[Citation(label=f'Doc {idx}', source_ref=f'ref-{idx}', page=1 + (idx % 10))],
        )
        for idx, src in enumerate(sources)
    ]

    byte_packet = PromptPackageBuilder.build_workbench_packet(req, envelopes)
    assert byte_packet['budget'] == 65536
    assert byte_packet['budget_unit'] == 'utf8_bytes'
    assert len(byte_packet['evidence']) == 30
    assert byte_packet['omitted_evidence_ids'] == []

    calls = 0

    def _counting_tokenizer(txt: str) -> int:
        nonlocal calls
        calls += 1
        return len(txt.split())

    tok_packet = PromptPackageBuilder.build_workbench_packet(req, envelopes, token_counter=_counting_tokenizer)
    assert tok_packet['budget'] == 16384
    assert tok_packet['budget_unit'] == 'tokens'
    assert len(tok_packet['evidence']) == 30
    assert tok_packet['omitted_evidence_ids'] == []
    assert calls == 1  # single-pass fast path when entire packet fits within budget

    monkeypatch.setenv('WORKBENCH_EVIDENCE_TOKEN_BUDGET', '600')
    tight_packet = PromptPackageBuilder.build_workbench_packet(req, envelopes, token_counter=_counting_tokenizer)
    assert len(tight_packet['evidence']) > 0
    assert len(tight_packet['omitted_evidence_ids']) > 0
    assert len(tight_packet['evidence']) + len(tight_packet['omitted_evidence_ids']) == 30

    # Default expanded budgets (16,384 tokens / 65,536 UTF-8 bytes) fit high-volume 5-source
    # packets (e.g., RAG_TOP_K=20 passages + telemetry + descriptive + ERP) in 1 /tokenize call.
    monkeypatch.delenv('WORKBENCH_EVIDENCE_BYTE_BUDGET', raising=False)
    monkeypatch.delenv('WORKBENCH_EVIDENCE_TOKEN_BUDGET', raising=False)
    large_envelopes = [
        EvidenceEnvelope(
            evidence_id=f'ev-large-{idx}',
            correlation_id='corr-large',
            source=[SourceCode.RAG_DOCUMENTS, SourceCode.TELEMETRY, SourceCode.DESCRIPTIVE_AI, SourceCode.ERP, SourceCode.AAS][idx % 5],
            capability='retrieve_sop',
            source_ref=f'ref-large-{idx}',
            context=ctx,
            summary=f'Detailed passage {idx}: ' + ('operating procedure limit 37C and pressure 4.2 bar ' * 12),
        )
        for idx in range(40)
    ]
    calls = {'n': 0}

    def _counting_tokenizer(txt: str) -> int:
        calls['n'] += 1
        return len(txt.split())

    default_byte_pkt = PromptPackageBuilder.build_workbench_packet(req, large_envelopes)
    assert default_byte_pkt['budget'] == 65536
    assert default_byte_pkt['omitted_evidence_ids'] == []
    assert len(default_byte_pkt['evidence']) == 40

    default_tok_pkt = PromptPackageBuilder.build_workbench_packet(req, large_envelopes, token_counter=_counting_tokenizer)
    assert default_tok_pkt['budget'] == 16384
    assert default_tok_pkt['omitted_evidence_ids'] == []
    assert len(default_tok_pkt['evidence']) == 40
    assert calls['n'] == 1


def test_enforcement_allows_q037_and_q093_multi_source_while_blocking_ar_out_of_scope():
    from backend.app.rag.agentic_enforcement import AgenticEnforcement
    from taaib_workbench.domain.enums import EligibilityState
    from taaib_workbench.domain.models import ContextSpine, EvidenceEnvelope, QueryRequest, SourceDecision, SourcePlan

    enforcement = AgenticEnforcement()
    ctx = ContextSpine(tenant_id='tenant-a', vcpps_id='line-01', run_id='run-a')

    def _env(eid: str, src: SourceCode, cap: str, summary: str) -> EvidenceEnvelope:
        return EvidenceEnvelope(
            evidence_id=eid,
            correlation_id='corr-enf',
            source=src,
            capability=cap,
            context=ctx,
            source_ref=f'{src.value}:{eid}',
            source_record_id=eid,
            summary=summary,
            approval_status='approved' if src == SourceCode.RAG_DOCUMENTS else None,
            structured_data={'status': 'active', 'doc_title': 'Operating Manual'} if src == SourceCode.RAG_DOCUMENTS else {},
        )

    plan_4 = SourcePlan(
        intent_class='root_cause',
        decisions=[
            SourceDecision(
                source=s,
                eligible=EligibilityState.ELIGIBLE,
                selected=True,
                required=True,
                capability='search',
                reason_code='TEST',
                rationale='test',
            )
            for s in (SourceCode.AAS, SourceCode.TELEMETRY, SourceCode.DESCRIPTIVE_AI, SourceCode.RAG_DOCUMENTS)
        ],
    )
    items_4 = [
        _env('a1', SourceCode.AAS, 'describe_context', 'Amber Carton Line line-01 context.'),
        _env('t1', SourceCode.TELEMETRY, 'get_latest_window', 'Seal temperature mean 44.5 max 48.6 over saved window.'),
        _env('d1', SourceCode.DESCRIPTIVE_AI, 'rank_constraints', 'Saved descriptive run: throughput forecast decreasing.'),
        _env('r1', SourceCode.RAG_DOCUMENTS, 'search', 'The training profile permits at most 18 virtual packs per minute.'),
    ]
    for q in (
        'Which constraint is limiting the selected vCPPS most strongly?',
        'What sources should be used for a root-cause question?',
    ):
        _, gaps, _ = enforcement.evaluate_workbench(QueryRequest(question=q, context=ctx), plan_4, items_4)
        assert not any(g.code == 'QUESTION_NOT_COVERED' for g in gaps), (q, gaps)

    plan_ar = SourcePlan(
        intent_class='manual_lookup',
        decisions=[
            SourceDecision(
                source=s,
                eligible=EligibilityState.ELIGIBLE,
                selected=True,
                required=True,
                capability='search',
                reason_code='TEST',
                rationale='test',
            )
            for s in (SourceCode.AAS, SourceCode.RAG_DOCUMENTS)
        ],
    )
    _, oos_gaps, _ = enforcement.evaluate_workbench(
        QueryRequest(question='What dividend did the fictional holding company declare in 2037?', context=ctx),
        plan_ar,
        [items_4[0], items_4[3]],
    )
    assert any(g.code == 'QUESTION_NOT_COVERED' for g in oos_gaps)


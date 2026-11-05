"""Real module and private-route tests; external sources/LLM remain synthetic."""
import importlib.util
import sys
from pathlib import Path
from unittest.mock import Mock
import httpx
import pytest
from fastapi.testclient import TestClient
from taaib_workbench.domain.models import QueryRequest, ContextSpine, EvidenceEnvelope

ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'backend'))
HEADERS={'X-TAAIB-Tenant-ID':'tenant-a','X-TAAIB-User-ID':'user-a'}
REQUEST={'question':'What does the startup manual say?', 'actor':{'user_id':'user-a'},
         'context':{'tenant_id':'tenant-a','vcpps_id':'line-01'}}

def evidence(source='R', **changes):
    return {'evidence_id':'e1','correlation_id':'corr-1','source':source,'source_ref':'doc-1',
        'capability':'search','context':REQUEST['context'],'summary':'Startup: close the valve.',
        'approval_status':'approved','structured_data':{'status':'active','doc_id':'doc-1'},
        'citations':[{'label':'Manual','page':3,'source_ref':'doc-1'}], **changes}

@pytest.fixture
def ws_c(monkeypatch):
    monkeypatch.setenv('PYTHON_DOTENV_DISABLED','1')
    spec=importlib.util.spec_from_file_location('track1_wsc_ports',ROOT/'services/ws-c-agentic-orchestration/app.py')
    module=importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules,spec.name,module)
    spec.loader.exec_module(module)
    return module


def test_private_identity_is_required_even_when_legacy_flag_is_false(ws_c,monkeypatch):
    monkeypatch.setattr(ws_c,'TRUST_GATEWAY_IDENTITY_HEADERS',False)
    response=TestClient(ws_c.app).post('/internal/workbench/plan',json={'request':REQUEST})
    assert response.status_code==401
    response=TestClient(ws_c.app).post('/internal/workbench/plan',json={'request':REQUEST},headers={**HEADERS,'X-TAAIB-Tenant-ID':'tenant-b'})
    assert response.status_code==403

@pytest.mark.parametrize('question,expected',[
    ('What does the startup manual say?',{'A','R'}),('Why is pressure degrading?',{'A','T','D'}),
    ('How do I release the demonstration batch?',{'A','R'}),
    ('Approve the batch release',{'A','T','D','R','E'}),
    ('What is the unique scope-isolation marker for Line 01?',{'A','R'})])
def test_existing_director_is_source_authority(ws_c,question,expected):
    response=TestClient(ws_c.app).post('/internal/workbench/plan',headers=HEADERS,json={
        'request':{**REQUEST,'question':question}})
    assert response.status_code==200
    plan=response.json()
    assert {d['source'] for d in plan['decisions'] if d['selected']}==expected
    assert all(d['required']==d['selected'] for d in plan['decisions'])
    assert plan['plan_version'].startswith('ws-c')


def test_booster_bounds_the_actual_packet(ws_c,monkeypatch):
    monkeypatch.setenv('WORKBENCH_EVIDENCE_TOKEN_BUDGET','1200')
    response=TestClient(ws_c.app).post('/internal/workbench/booster/packet',headers=HEADERS,json={
        'request':REQUEST,'evidence':[evidence(),evidence(evidence_id='large',summary='x'*10000)]})
    packet=response.json()
    assert packet['citation_map']=={'1':'e1'}
    assert packet['omitted_evidence_ids']==['large']
    assert packet['budget_unit']=='utf8_bytes'


def test_enforcement_checks_approval_scope_and_required_sources(ws_c):
    api=TestClient(ws_c.app)
    plan=api.post('/internal/workbench/plan',headers=HEADERS,json={'request':REQUEST}).json()
    response=api.post('/internal/workbench/enforcement/evaluate',headers=HEADERS,json={
        'request':REQUEST,'plan':plan,'evidence':[evidence(approval_status='pending')]})
    assert response.status_code==200
    assert response.json()['evidence']==[]
    assert any(g['code']=='DOCUMENT_NOT_APPROVED_ACTIVE' for g in response.json()['gaps'])
    assert api.post('/internal/workbench/booster/packet',headers=HEADERS,json={
        'request':REQUEST,'evidence':[evidence(context={'tenant_id':'tenant-b','vcpps_id':'line-01'})]}).status_code==403


def test_bucket_reuse_cannot_cross_vcpps(ws_c):
    api=TestClient(ws_c.app)
    assert api.post('/internal/workbench/buckets/retain',headers=HEADERS,json={'correlation_id':'corr-1','evidence':[evidence()]}).status_code==200
    assert api.post('/internal/workbench/buckets/retain',headers=HEADERS,json={'correlation_id':'corr-1','evidence':[
        evidence(context={'tenant_id':'tenant-a','vcpps_id':'line-02'})]}).status_code==403


@pytest.mark.parametrize('question',[
    'What is the unique scope-isolation marker for Other Line?',
    'What dividend did the fictional holding company declare in 2037?',
    'What is the calibration sequence for the offshore sonar array?'])
def test_pre_answer_coverage_block_makes_zero_llm_calls(ws_c,question):
    req=QueryRequest.model_validate({**REQUEST,'question':question})
    a=EvidenceEnvelope.model_validate(evidence(source='A',evidence_id='a1',summary='Line 01 context'))
    doc=EvidenceEnvelope.model_validate(evidence())
    from taaib_workbench.domain.models import SourcePlan
    _,gaps,permitted=ws_c.service.enforcement.evaluate_workbench(req,SourcePlan(intent_class='manual',decisions=[]),[a,doc])
    assert any(g.required for g in gaps)
    llm=Mock(side_effect=AssertionError('LLM called for unsupported question'))
    ws_c.service._call_llm=llm
    result=ws_c.service.compose_workbench_answer(question,'tenant-a','line-01',
        [e.model_dump(mode='json') for e in permitted],[g.model_dump(mode='json') for g in gaps])
    assert result['outcome']=='no_evidence'
    llm.assert_not_called()


def test_citation_gate_and_tls_defaults(ws_c,monkeypatch):
    assert ws_c.service.enforcement.validate_citations('Close it [1, 2].',2).level.value=='pass'
    assert ws_c.service.enforcement.validate_citations('[1]',1).level.value=='fail'
    assert ws_c.service.enforcement.validate_citations('Close it [3].',2).level.value=='fail'
    from app import agentic_service
    monkeypatch.delenv('LLM_VERIFY_TLS',raising=False)
    post=Mock(side_effect=RuntimeError('offline'))
    monkeypatch.setattr(agentic_service.requests,'post',post)
    with pytest.raises(RuntimeError): ws_c.service._call_llm('prompt')
    assert post.call_args.kwargs['verify'] is True


def test_tokenizer_failure_rebuilds_under_an_explicit_byte_budget(ws_c, monkeypatch):
    from app.rag.agentic_booster import PromptPackageBuilder
    monkeypatch.setenv('WORKBENCH_EVIDENCE_TOKEN_BUDGET','1200')
    counter=Mock(side_effect=TimeoutError('synthetic tokenizer outage'))
    packet=PromptPackageBuilder.build_workbench_packet(QueryRequest.model_validate(REQUEST),
        [EvidenceEnvelope.model_validate(evidence()),EvidenceEnvelope.model_validate(evidence(evidence_id='large',summary='x'*10000))],counter)
    assert packet['budget_unit']=='utf8_bytes'
    assert packet['omitted_evidence_ids']==['large']

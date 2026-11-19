"""Actual query path with native local index and injectable repository dependencies."""
from copy import deepcopy
import json

import pytest


async def ask(system):
    origin = system[1]['origins'][0]
    return await system[0].post('/rag/workbench/query/execute', headers={'Authorization': 'Bearer tenant-a'},
                  json={'question': origin['query'], 'context': origin['source_context']})


@pytest.mark.parametrize('dependency', ['embeddings', 'qdrant', 'mongo'])
async def test_repository_outage_has_visible_failure_not_no_match(system,dependency,monkeypatch,record_property):
    _, state, repo, db, model, *_ = system
    original = repo.request
    def fail(method,url,body,timeout):
        if (dependency=='embeddings' and url.endswith('/embed')) or (dependency=='qdrant' and url.endswith('/points/search')):
            raise TimeoutError('synthetic-private-error')
        return original(method,url,body,timeout)
    monkeypatch.setattr(repo,'request',fail)
    if dependency == 'mongo':
        def broken(*args, **kwargs):raise RuntimeError('synthetic-private-error')
        monkeypatch.setattr(repo.cards,'find',broken)
    response=await ask(system);data=response.json()
    assert response.status_code==200 and data['answer']['outcome']=='no_evidence'
    assert any(g['code']=='SOURCE_CALL_FAILED' and g['source']=='R' for g in data['gaps'])
    assert not any(g['code'] in {'R_NO_MATCH','R_NO_SCOPED_EVIDENCE'} for g in data['gaps'])
    assert 'synthetic-private-error' not in response.text
    model.assert_not_called()
    record_property('failure_contract',json.dumps({'dependency':dependency,'gaps':data['gaps'],'trace':data['trace']}))


@pytest.mark.parametrize('case,expected', [('empty','R_NO_SCOPED_EVIDENCE'),('no-match','R_NO_MATCH'),
    ('pending','R_NO_SCOPED_EVIDENCE'),('failed','R_NO_SCOPED_EVIDENCE'),('superseded','R_NO_SCOPED_EVIDENCE')])
async def test_no_eligible_document_does_not_generate_an_answer(system,case,expected,monkeypatch,record_property):
    _, state, repo, db, model, *_=system
    origin=state['origins'][0];doc_id=origin['card']['doc_id']
    if case=='empty':
        db.rag_documents.delete_one({'_id':doc_id});db.knowledge_cards.delete_one({'_id':origin['card']['_id']})
    elif case=='no-match':
        original=repo.request
        monkeypatch.setattr(repo,'request',lambda method,url,body,timeout:
            {'vectors':[[0.0]*384],'dim':384} if url.endswith('/embed') else original(method,url,body,timeout))
    else:
        patch={'approval_status':'pending'} if case=='pending' else {'status':case}
        db.rag_documents.update_one({'_id':doc_id},{'$set':patch})
    response=await ask(system);data=response.json()
    assert response.status_code==200 and data['answer']['outcome']=='no_evidence'
    assert any(g['code']==expected and g['source']=='R' for g in data['gaps'])
    model.assert_not_called()
    record_property('failure_contract',json.dumps({'document_case':case,'gaps':data['gaps']}))


@pytest.mark.parametrize('state_name,approval', [('failed','approved'),('unsupported','approved'),('indexed','pending')])
async def test_incomplete_corpus_warns_but_keeps_approved_evidence_usable(system,state_name,approval,record_property):
    api,state,repo,db,model,*_=system
    incomplete={'_id':'incomplete-scoped-doc','tenant_id':'tenant-a','vcpps_id':'line-01',
                'status':state_name,'approval_status':approval,'filename':'not-searchable.pdf'}
    db.rag_documents.insert_one(deepcopy(incomplete))
    # A failed document in another vCPPS must not change this scope's count.
    db.rag_documents.insert_one({**incomplete,'_id':'foreign-failure','vcpps_id':'line-02'})
    response=await ask(system);data=response.json()
    assert response.status_code==200 and data['answer']['outcome'] in {'answered','extractive'},data
    gap=next(g for g in data['gaps'] if g['code']=='R_CORPUS_INCOMPLETE')
    assert not gap['required']
    assert gap['source']=='R' and gap['severity']=='warning' and gap['message'].startswith('1 scoped')
    assert all(e.get('source_record_id')!='incomplete-scoped-doc' for e in data['evidence'])
    assert 'not-searchable.pdf' not in model.call_args.args[0]
    register=await api.get('/rag/documents',params={'vcpps_id':'line-01'},headers={'Authorization':'Bearer tenant-a'})
    assert any(d['doc_id']=='incomplete-scoped-doc' and not d['searchable'] for d in register.json()['documents'])
    replay=await api.get('/rag/workbench/evidence/'+data['correlation_id'],headers={'Authorization':'Bearer tenant-a'})
    assert replay.status_code==200 and replay.json()['gaps']==data['gaps']
    record_property('api_response',response.text)
    record_property('failure_contract',json.dumps({'document_state':state_name,'approval':approval,'gap':gap}))

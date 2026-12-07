"""Synthetic identities/PDFs with actual public/internal routes and repository checks."""
from copy import deepcopy
import hashlib
import importlib
import importlib.util
import json
from pathlib import Path
import re
import sys
from unittest.mock import AsyncMock, Mock
import uuid
import requests
import urllib.request

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient
import mongomock
from pypdf import PdfReader
import pytest
from qdrant_client import QdrantClient, models

ROOT = Path(__file__).resolve().parents[3]
sys.path[:0] = [str(ROOT), str(ROOT / 'backend'), str(ROOT / 'services/five-source-workbench/src'),
               str(ROOT / 'services/ws-b-knowledge-rag')]
sys.dont_write_bytecode = True
from backend.app.agentic_service import AgenticService
from backend.app.workbench_api import mount_agentic_workbench
from backend.app.workbench_runtime import build_workbench_infrastructure
from taaib_workbench.adapters.transport import TransportResponse
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.integration.ws_a_security import WsASecurity
from taaib_workbench.services.execution import WorkbenchExecutionService
import workbench_bindings
import documents as public_documents

FIXTURES = ROOT / 'services/rag-ingest/fixtures/synthetic'
CASES = json.loads((FIXTURES / 'isolation-cases.json').read_text())['cases']
SCOPES = sorted({(c['source_context']['tenant_id'], c['source_context']['vcpps_id']) for c in CASES})
HEADERS = lambda tenant: {'Authorization': 'Bearer ' + tenant}

spec = importlib.util.spec_from_file_location('isolation_wsd', ROOT / 'services/ws-d-knowledge-rag/__init__.py',
                submodule_search_locations=[str(ROOT / 'services/ws-d-knowledge-rag')])
package = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = package
spec.loader.exec_module(package)
repository = importlib.import_module('isolation_wsd.repository')
wsd = importlib.import_module('isolation_wsd.app')


@pytest.fixture
async def system(monkeypatch):
    # No test is permitted to fall through to live network or inference.
    def no_network(*args, **kwargs):
        raise AssertionError('External network is forbidden in the isolation suite')
    async def no_async_network(*args, **kwargs):
        no_network()
    monkeypatch.setattr(requests.Session, 'request', no_network)
    monkeypatch.setattr(urllib.request, 'urlopen', no_network)
    monkeypatch.setattr(httpx.HTTPTransport, 'handle_request', no_network)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', no_async_network)
    monkeypatch.setenv('TAAIB_WORKBENCH_AUDIT_STORE', 'memory')
    monkeypatch.setenv('TAAIB_WORKBENCH_ENVIRONMENT', 'development')
    monkeypatch.setenv('TRUST_GATEWAY_IDENTITY_HEADERS', 'false')
    monkeypatch.setenv('TAAIB_ERP_ENABLED', 'false')
    state = {'filters': [], 'mongo_queries': [], 'source_calls': [], 'host_calls': [],
             'revoked': set(), 'inject_hits': [], 'pdfs': {}, 'identities': {t for t, _ in SCOPES}}
    db = mongomock.MongoClient()['synthetic_isolation']
    index = QdrantClient(location=':memory:')
    collection = 'synthetic_isolation'
    index.create_collection(collection, vectors_config=models.VectorParams(size=384, distance=models.Distance.COSINE))
    origins = []
    for ordinal, (tenant, line) in enumerate(SCOPES):
        case = next(c for c in CASES if c['source_context'] == {'tenant_id': tenant, 'vcpps_id': line})
        path = FIXTURES / tenant / line / 'isolation-canary.pdf'
        content = path.read_bytes()
        text = '\n'.join(page.extract_text() for page in PdfReader(path).pages)
        assert case['forbidden_phrase'] in text
        ident = str(uuid.uuid5(uuid.NAMESPACE_URL, 'synthetic-isolation/' + tenant + '/' + line))
        scope = {'tenant_id': tenant, 'vcpps_id': line}
        card = {'_id': ident, 'doc_id': 'canary-' + line, **scope, 'status': 'active',
                'approval_status': 'approved', 'doc_title': 'Synthetic canary ' + line,
                'filename': path.name, 'text': text, 'doc_version': 'synthetic-v1', 'locations': [{'page': 1}]}
        doc = {'_id': card['doc_id'], **scope, 'status': 'indexed', 'approval_status': 'approved',
               'filename': path.name, 'mime_type': 'application/pdf', 'content_sha256': hashlib.sha256(content).hexdigest()}
        db.knowledge_cards.insert_one(deepcopy(card)); db.rag_documents.insert_one(deepcopy(doc))
        vector = [0.0] * 384; vector[ordinal] = 1.0
        index.upsert(collection, points=[models.PointStruct(id=ident, vector=vector, payload=card)])
        state['pdfs'][line] = content
        origins.append({**case, 'card': card, 'vector': vector})
    state['origins'] = origins

    def dependencies(method, url, body, timeout):
        if url.endswith('/embed'):
            # Orthogonal fixture vectors isolate filters from semantic ranking quality.
            origin = next((c for c in origins if c['query'] in body['texts'][0]), None)
            return {'vectors': [origin['vector'] if origin else [0.0] * 384], 'dim': 384}
        if url.endswith('/points/search'):
            state['filters'].append(deepcopy(body['filter']))
            hits = index.query_points(collection, query=body['vector'], query_filter=models.Filter(**body['filter']),
                   limit=body['limit'], score_threshold=body['score_threshold'], with_payload=False).points
            return {'result': [{'id': hit.id, 'score': hit.score} for hit in hits] + state['inject_hits']}
        raise AssertionError('Unexpected dependency operation')
    repo = repository.QdrantMongoRepository(repository.Settings(collection=collection), db=db, request=dependencies)
    for name in ['cards', 'documents']:
        col = getattr(repo, name)
        find = col.find
        def tracked(query, _find=find, _name=name):
            state['mongo_queries'].append({'collection': _name, 'query': deepcopy(query)})
            return _find(query)
        monkeypatch.setattr(col, 'find', tracked)
    monkeypatch.setattr(wsd, 'orchestrator', package.RAGOrchestrator(repository=repo))
    monkeypatch.setenv('RAG_DOCUMENT_FILE_ROOT', str(FIXTURES))
    async def host(request):
        state['host_calls'].append(request.url.path)
        tenant = request.headers.get('authorization', '').removeprefix('Bearer ')
        if request.url.path == '/api/session':
            return httpx.Response(200, json={'authenticated': tenant in state['identities'], 'tenantId': tenant,
                'userId': 'synthetic-operator-' + tenant, 'tenantSource': 'token_claim'})
        if request.url.path == '/api/vcpps-list':
            tenant = request.url.params.get('tenantId')
            return httpx.Response(200, json={'source': 'live', 'items': [
                {'id': line, 'tenant_id': t} for t, line in SCOPES if t == tenant and (t, line) not in state['revoked']]})
        if request.url.path == '/api/vcpps-context':
            return httpx.Response(200, json={'vcpps_id': request.url.params['vcppsId'], 'available_skus': [],
                'display_name': {'line-01': 'Amber Carton Line', 'line-02': 'Cobalt Pouch Line', 'line-03': 'Violet Tray Line'}[request.url.params['vcppsId']]})
        if request.url.path == '/health': return httpx.Response(200, json={'status': 'ok'})
        raise AssertionError('Unexpected host operation')
    async with httpx.AsyncClient(transport=httpx.MockTransport(host), base_url='http://ws-a:8000') as host_client, \
            httpx.AsyncClient(transport=httpx.ASGITransport(app=wsd.app), base_url='http://ws-d:9000') as document_client:
        service = AgenticService()
        infra = build_workbench_infrastructure()
        service.helpers._workbench_infrastructure = infra
        async def source(request):
            state['source_calls'].append({'operation': request.operation, 'body': deepcopy(request.body)})
            if request.operation == 'health': return TransportResponse(ok=True, status_code=200, data={'status': 'ok'})
            client = document_client if request.path.startswith('/rag/') else host_client
            response = await client.request(request.method, request.path, params=request.query,
                            json=request.body if request.method != 'GET' else None, headers=request.headers)
            return TransportResponse(ok=response.is_success, status_code=response.status_code, data=response.json())
        for code in [SourceCode.AAS, SourceCode.RAG_DOCUMENTS]:
            monkeypatch.setattr(infra.invocation.adapters[code].transport, 'execute', source)
        security = WsASecurity(client=host_client)
        model = Mock(side_effect=lambda prompt, **kw: 'Scoped synthetic evidence [' +
                     (re.findall(r'^\[(\d+)\] \(R,', prompt, flags=re.M) or ['2'])[0] + '].')
        monkeypatch.setattr(service, '_call_llm', model)
        monkeypatch.setattr(WorkbenchExecutionService, 'execute', AsyncMock(side_effect=AssertionError('Seed loop ran')))
        internal = FastAPI(); mount_agentic_workbench(internal, service, security=security)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=internal), base_url='http://ws-c:8002') as ws_c:
            services = workbench_bindings.build_platform_workbench_services(host_client=host_client, agentic_client=ws_c)
            monkeypatch.setattr(workbench_bindings, 'build_platform_workbench_services', lambda: services)
            mount = public_documents.mount_documents
            monkeypatch.setattr(public_documents, 'mount_documents', lambda app, svc, url, timeout:
                                mount(app, svc, url, timeout, client=document_client))
            app_spec = importlib.util.spec_from_file_location('isolation_wsb', ROOT / 'services/ws-b-knowledge-rag/app.py')
            boundary = importlib.util.module_from_spec(app_spec); sys.modules[app_spec.name] = boundary
            app_spec.loader.exec_module(boundary)
            legacy = TestClient(wsd.app)  # no lifespan: preserve injected repository
            def retrieve(method, path, payload):
                response = legacy.request(method, path, json=payload); response.raise_for_status(); return response.json()
            monkeypatch.setattr(boundary, '_http_json', retrieve)
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=boundary.app), base_url='http://ws-b') as api:
                try: yield api, state, repo, db, model, service, document_client, security
                finally: legacy.close(); index.close()

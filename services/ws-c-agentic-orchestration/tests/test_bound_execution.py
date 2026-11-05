"""Mounted ws-b execution calls actual ws-c modules over their HTTP contracts."""
import importlib.util
import sys
from pathlib import Path
from unittest.mock import Mock
import httpx
from fastapi import FastAPI
from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.domain.models import SourceAvailability, EvidenceEnvelope, SourceTrace
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.integration.mount import mount_workbench

ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'backend'))
sys.path.insert(0,str(ROOT/'services/ws-b-knowledge-rag'))
from workbench_bindings import build_platform_workbench_services

class FixtureSource(SourceAdapter):
    def __init__(self,source): self.source=source
    async def health(self,context,actor):
        return SourceAvailability(source=self.source,available=True,configured=True,eligible='eligible')
    async def invoke(self,*,capability,context,actor,parameters,correlation_id):
        return [EvidenceEnvelope(evidence_id=self.source.value,correlation_id=correlation_id,source=self.source,
            capability=capability,context=context,source_ref='manual' if self.source==SourceCode.RAG_DOCUMENTS else 'vcpps',
            summary='Startup: close the valve.' if self.source==SourceCode.RAG_DOCUMENTS else 'Line 01 context',
            approval_status='approved',structured_data={'status':'active'})],SourceTrace(trace_id='trace-'+self.source.value,
            correlation_id=correlation_id,source=self.source,action='invoke',status='success')

async def test_query_uses_real_ports_and_preserves_provenance(monkeypatch):
    monkeypatch.setenv('PYTHON_DOTENV_DISABLED','1')
    monkeypatch.setenv('TAAIB_WORKBENCH_AUDIT_STORE','memory')
    spec=importlib.util.spec_from_file_location('track1_bound_wsc',ROOT/'services/ws-c-agentic-orchestration/app.py')
    module=importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules,spec.name,module)
    spec.loader.exec_module(module)
    llm=Mock(return_value='Close the valve [2].')
    monkeypatch.setattr(module.service,'_call_llm',llm)
    def host(req):
        if req.url.path=='/api/session':
            return httpx.Response(200,json={'authenticated':True,'userId':'user-a','tenantId':'tenant-a','tenantSource':'token_claim'})
        return httpx.Response(200,json={'source':'live','items':[{'id':'line-01','tenant_id':'tenant-a'}]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(host)) as upstream:
        services=build_platform_workbench_services(host_client=upstream)
        from taaib_workbench.adapters.factory import build_configured_adapters
        from taaib_workbench.core.settings import AppSettings
        from taaib_workbench.core.source_registry import SourceRegistry
        sources=build_configured_adapters(AppSettings(),SourceRegistry())
        sources[SourceCode.AAS]=FixtureSource(SourceCode.AAS)
        sources[SourceCode.RAG_DOCUMENTS]=FixtureSource(SourceCode.RAG_DOCUMENTS)
        module.service.helpers._workbench_sources=sources
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=module.app),base_url='http://ws-c') as ports:
            services.director.client.client=ports
            services.answer_composer._client=ports
            app=FastAPI()
            mount_workbench(app,services,prefix='/rag/workbench')
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://ws-b') as api:
                response=await api.post('/rag/workbench/query/execute',headers={'Authorization':'Bearer synthetic'},json={
                    'question':'What does the startup manual say?','context':{'tenant_id':'tenant-a','vcpps_id':'line-01'}})
                assert response.status_code==200
                result=response.json()
                assert result['answer']['outcome']=='answered'
                assert result['answer']['cited_evidence_ids']==['R']
                assert {d['source'] for d in result['plan']['decisions'] if d['contributed']}=={'R'}
                assert result['plan']['plan_version'].startswith('ws-c')
                assert result['correlation_id'] in module.service.bucket_store._workbench_records
                saved=await services.audit_store.get(result['correlation_id'])
                assert saved.question=='What does the startup manual say?'
                llm.assert_called_once()

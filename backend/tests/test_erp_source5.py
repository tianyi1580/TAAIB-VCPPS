"""Contract and policy boundary tests using only a synthetic HTTP transport."""
from datetime import datetime, timedelta, timezone
import asyncio
import json
from unittest.mock import AsyncMock, Mock

import httpx
import pytest

from backend.tests.erp_source_fixture import FakeERP, binding
from taaib_workbench.domain.models import ActorContext, ContextSpine
from taaib_workbench.integration.erp_client import ERPClient, MAX_RESPONSE_BYTES, ROUTES
from taaib_workbench.integration.erp_contract import Binding, ERPError
from taaib_workbench.integration.erp_source5 import Source5Adapter, build_source5_adapter
from taaib_workbench.integration.ws_a_security import HostAccessError

CONTEXT = ContextSpine(tenant_id="tenant-a", vcpps_id="line-a")
ACTOR = ActorContext(user_id="synthetic-operator")


@pytest.fixture
async def erp():
    server = FakeERP()
    security = Mock(assert_context_access=AsyncMock())
    async with httpx.AsyncClient(transport=httpx.MockTransport(server.handle)) as http:
        client = ERPClient(server.binding, client=http)
        adapter = Source5Adapter([server.binding], security, client=http)
        yield server, client, adapter, security


async def invoke(erp, capability="get_order_context", context=CONTEXT, parameters=None):
    return await erp[2].invoke(capability=capability, context=context, actor=ACTOR,
        parameters=parameters or {}, correlation_id="synthetic-execution")


async def test_discovery_precedes_scoped_read_and_credentials_never_escape(erp):
    evidence, trace = await invoke(erp, parameters={"deploymentCode": "other", "TenantID": "other", "sku": "other",
        "headers": {"Authorization": "forged"}, "question": "private prompt"})
    assert trace.status == "success" and evidence
    assert [request.url.path.rsplit("/", 1)[-1] for request in erp[0].requests] == [
        "handshake", "modules", "resources", "effective-policy", "demand"]
    for request in erp[0].requests:
        assert request.headers["x-api-key"] == "synthetic-token"
        assert "authorization" not in request.headers
        assert "tenantid" not in request.url.query.decode().lower()
        assert b"private prompt" not in request.content and b"other" not in request.content
    item = evidence[0]
    assert item.structured_data["recordVersion"] == "synthetic-v1"
    assert item.structured_data["realityClass"] == "ACTUAL"
    assert item.structured_data["effectivePolicyHash"] == "synthetic-policy"
    assert "synthetic-token" not in repr(erp[0].binding) + item.model_dump_json() + trace.model_dump_json()


@pytest.mark.parametrize("code", list(ROUTES))
async def test_every_catalog_resource_has_a_bounded_contract_route(erp, code):
    erp[0].response_resource = code
    discovery = await erp[1].discover("synthetic-execution")
    result = await erp[1].retrieve(code, erp[0].binding.business_keys, discovery, "synthetic-execution")
    assert result.resource == code and result.deploymentCode == "SYNTHETIC-ERP"


@pytest.mark.parametrize("code,capability", [("knowledge-governance", "get_knowledge_context"),
    ("project-context", "get_project_context"), ("enterprise-context", "get_enterprise_context")])
async def test_contract_additions_preserve_authority_and_metadata_only(erp, code, capability):
    erp[0].response_resource = code
    evidence, trace = await invoke(erp, capability)
    assert trace.status == "success"
    item = evidence[0]
    assert item.structured_data["resource"] == code
    assert item.citations[0].uri.startswith("erp://SYNTHETIC-ERP/")
    assert "SyntheticValue" not in item.structured_data
    assert item.structured_data["authoritativeSource"] == "Synthetic ERP authority"


@pytest.mark.parametrize("operation,status,code", [("handshake",401,"ERP_CREDENTIAL_REJECTED"),
    ("resources",403,"ERP_POLICY_DENIED"),("demand",404,"ERP_NO_DATA"),
    ("demand",500,"ERP_UNAVAILABLE"),("demand",302,"ERP_REDIRECT_BLOCKED")])
async def test_http_failures_are_safe_without_retry(erp, operation, status, code):
    erp[0].errors[operation] = status
    evidence, trace = await invoke(erp)
    assert evidence == [] and trace.error_code == code
    assert sum(request.url.path.endswith("/" + operation) for request in erp[0].requests) == 1
    assert "synthetic-upstream-private-error" not in trace.model_dump_json()
    assert not any(request.url.host == "elsewhere.invalid" for request in erp[0].requests)


@pytest.mark.parametrize("case", ["version", "deployment", "policy_hash", "missing_policy", "budget", "future",
    "stale", "missing_version", "wrong_uri", "wrong_resource", "duplicate", "prohibited", "module_missing"])
async def test_untrusted_policy_scope_and_evidence_are_not_normalized(erp, case):
    def patch(operation, payload):
        if case == "version" and operation == "handshake": payload["contractVersion"] = "2.0"
        elif case == "deployment" and operation == "resources": payload["deploymentCode"] = "OTHER"
        elif case == "policy_hash" and operation == "modules": payload["effectivePolicy"]["hash"] = "OTHER"
        elif case == "missing_policy" and operation == "effective-policy": payload["data"] = []
        elif case == "prohibited" and operation == "resources":
            next(row for row in payload["items"] if row["code"] == "product-demand")["posture"] = "PROHIBITED"
        elif case == "module_missing" and operation == "modules": payload["items"] = []
        elif operation == "demand":
            if case == "budget": payload["freshness"]["budgetSeconds"] = 99999
            elif case == "future": payload["asOf"] = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
            elif case == "stale": payload["asOf"] = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
            elif case == "missing_version": payload["data"][0].pop("recordVersion")
            elif case == "wrong_uri": payload["data"][0]["resourceUri"] = "erp://OTHER/products/SKU-SYNTH/demand"
            elif case == "wrong_resource": payload["resource"] = "product-cost"
            elif case == "duplicate": payload["data"] *= 2
        return payload
    erp[0].patch = patch
    evidence, trace = await invoke(erp)
    assert not evidence and trace.error_code.startswith("ERP_")
    if case in {"prohibited", "module_missing"}:
        assert not any(request.url.path.endswith("/demand") for request in erp[0].requests)


async def test_cross_tenant_missing_mapping_and_host_denial_never_contact_erp(erp):
    evidence, trace = await invoke(erp, context=CONTEXT.model_copy(update={"tenant_id": "tenant-b"}))
    assert not evidence and trace.error_code == "ERP_BINDING_UNAVAILABLE"
    evidence, trace = await invoke(erp, context=CONTEXT.model_copy(update={"run_id": "unknown-run"}))
    assert not evidence and trace.error_code == "ERP_RUN_MAPPING_UNAVAILABLE"
    erp[3].assert_context_access.side_effect = HostAccessError(403, "CONTEXT_UNAUTHORIZED")
    evidence, trace = await invoke(erp)
    assert not evidence and trace.error_code == "CONTEXT_UNAUTHORIZED"
    assert not erp[0].requests


async def test_concurrent_bindings_never_share_credentials_or_business_scope():
    first = FakeERP()
    second = FakeERP(binding(tenant_id='tenant-b', vcpps_id='line-b', deployment_code='SYNTHETIC-OTHER', api_key='synthetic-password'))
    async def dispatch(request):
        server = first if request.headers['x-api-key'] == 'synthetic-token' else second
        await asyncio.sleep(0)
        return await server.handle(request)
    async with httpx.AsyncClient(transport=httpx.MockTransport(dispatch)) as http:
        adapter = Source5Adapter([first.binding, second.binding], Mock(assert_context_access=AsyncMock()), client=http)
        results = await asyncio.gather(*(adapter.invoke(capability='get_order_context',
            context=ContextSpine(tenant_id=b.tenant_id, vcpps_id=b.vcpps_id), actor=ACTOR,
            parameters={}, correlation_id=b.deployment_code) for b in (first.binding, second.binding)))
    for (evidence, trace), server in zip(results, (first, second)):
        assert trace.status == 'success'
        assert evidence[0].context.tenant_id == server.binding.tenant_id
        assert evidence[0].source_ref.startswith('erp://' + server.binding.deployment_code + '/')
        assert all(request.headers['x-api-key'] == server.binding.api_key.get_secret_value() for request in server.requests)


async def test_composite_retrieves_only_permitted_resources_and_rejects_placeholders(erp):
    discovery = await erp[1].discover("synthetic-execution")
    codes = ["knowledge-governance", "project-context", "enterprise-context"]
    result = await erp[1].composite(codes, erp[0].binding.business_keys, discovery, "synthetic-execution")
    assert {envelope.resource for envelope in result} == set(codes)
    body = json.loads(erp[0].requests[-1].content)
    assert set(body) == {"resources", "questionContext"}
    erp[0].patch = lambda operation, payload: {**payload, "data": [{"resource": code, "evidence": {"resource": code}} for code in codes]} if operation == "context" else payload
    with pytest.raises(ERPError):
        await erp[1].composite(codes, erp[0].binding.business_keys, discovery, "synthetic-execution")


async def test_projected_reality_is_explicit_in_answer_visible_summary(erp):
    erp[0].response_resource = "scenario-business-impact"
    selected = erp[0].binding.model_copy(update={"allowed_fields": {"scenario-business-impact": ["SyntheticValue"]}})
    erp[2].bindings[("tenant-a", "line-a")] = selected
    evidence, trace = await invoke(erp, "get_scenario_context")
    assert trace.status == "success" and "PROJECTED" in evidence[0].summary
    assert evidence[0].structured_data["realityClass"] == "PROJECTED"


async def test_composite_missing_member_data_is_not_a_complete_erp_answer(erp):
    def patch(operation, payload):
        if operation == 'context':
            payload['data'][0]['evidence']['data'] = []
        return payload
    erp[0].patch = patch
    evidence, trace = await invoke(erp, 'get_financial_context')
    assert not evidence and trace.status == 'no_data' and trace.error_code == 'ERP_NO_DATA'


@pytest.mark.parametrize('case', ['missing_outer_freshness', 'missing_outer_provenance', 'generated_aggregate'])
async def test_composite_requires_documented_outer_contract_as_well_as_members(erp, case):
    def patch(operation, payload):
        if operation == 'context':
            if case == 'missing_outer_freshness': payload.pop('freshness')
            elif case == 'missing_outer_provenance': payload.pop('provenance')
            else: payload['provenance']['llmGeneration'] = True
        return payload
    erp[0].patch = patch
    evidence, trace = await invoke(erp, 'get_financial_context')
    assert not evidence and trace.error_code in {'ERP_CONTRACT_MISMATCH', 'ERP_COMPOSITE_INCOMPLETE'}


async def test_incomplete_callback_receipt_cannot_confirm_evidence_use(erp):
    evidence, _ = await invoke(erp)
    evidence[0].contributed = True
    erp[0].patch = lambda operation, payload: {'status': True} if operation == 'rag-audit' else payload
    traces, gaps = await erp[2].record_use(context=CONTEXT, actor=ACTOR, correlation_id='synthetic-execution', evidence=evidence)
    assert gaps and traces[-1].error_code == 'ERP_CONTRACT_MISMATCH'
    assert not any(request.url.path.endswith('/usage') for request in erp[0].requests)


async def test_only_contributed_evidence_generates_prompt_free_audit_and_usage(erp):
    evidence, _ = await invoke(erp)
    evidence[0].contributed = True
    traces, gaps = await erp[2].record_use(context=CONTEXT, actor=ACTOR, correlation_id="synthetic-execution", evidence=evidence)
    assert not gaps and [trace.action for trace in traces] == ["rag-audit", "usage"]
    for request in erp[0].requests[-2:]:
        body = json.loads(request.content)
        assert set(body) == {"queryExecutionId", "correlationId", "resourceCodes", "evidenceReferences", "retrievalMode", "outcome", "safeSummary"}
        assert body["outcome"] == "USED" and body["resourceCodes"] == ["product-demand"]
        assert body["evidenceReferences"] == [evidence[0].source_ref]
        assert "private prompt" not in request.content.decode() and "synthetic-token" not in request.content.decode()
    count = len(erp[0].requests)
    assert await erp[2].record_use(context=CONTEXT, actor=ACTOR, correlation_id="synthetic-execution", evidence=[]) == ([], [])
    assert len(erp[0].requests) == count


async def test_failed_audit_is_explicit_and_never_retried(erp):
    evidence, _ = await invoke(erp)
    evidence[0].contributed = True
    erp[0].errors["rag-audit"] = 403
    traces, gaps = await erp[2].record_use(context=CONTEXT, actor=ACTOR, correlation_id="synthetic-execution", evidence=evidence)
    assert gaps[0].code == "ERP_AUDIT_FAILED"
    assert traces[-1].error_code == "ERP_POLICY_DENIED"
    assert sum(request.url.path.endswith("/rag-audit") for request in erp[0].requests) == 1
    assert not any(request.url.path.endswith("/usage") for request in erp[0].requests)


def callback_count(erp, operation):
    return sum(request.url.path.endswith("/" + operation) for request in erp[0].requests)


async def used_evidence(erp):
    evidence, trace = await invoke(erp)
    assert evidence, trace.model_dump()
    evidence[0].contributed = True
    erp[2]._sleep = AsyncMock()
    return evidence


@pytest.mark.parametrize("failure", [503, 429, 502, 504, httpx.ConnectError, httpx.ConnectTimeout])
async def test_undelivered_callback_is_sent_again_and_records_its_attempts(erp, failure):
    evidence = await used_evidence(erp)
    erp[0].fail_sequence["rag-audit"] = [failure]
    traces, gaps = await erp[2].record_use(context=CONTEXT, actor=ACTOR, correlation_id="synthetic-execution", evidence=evidence)
    assert not gaps and [trace.action for trace in traces] == ["rag-audit", "usage"]
    assert [trace.safe_message for trace in traces] == ["2 attempts", "1 attempt"]
    assert callback_count(erp, "rag-audit") == 2 and callback_count(erp, "usage") == 1
    erp[2]._sleep.assert_awaited_once()


async def test_callback_retries_stop_at_the_limit_and_withhold_the_answer(erp, monkeypatch):
    monkeypatch.setenv("TAAIB_ERP_CALLBACK_ATTEMPTS", "3")
    evidence = await used_evidence(erp)
    erp[0].fail_sequence["usage"] = [503, 503, 503, 503]
    traces, gaps = await erp[2].record_use(context=CONTEXT, actor=ACTOR, correlation_id="synthetic-execution", evidence=evidence)
    assert gaps[0].code == "ERP_AUDIT_FAILED"
    assert traces[0].action == "rag-audit" and traces[0].status == "success"
    assert traces[-1].action == "usage" and traces[-1].error_code == "ERP_UNAVAILABLE"
    assert traces[-1].safe_message == "ERP_UNAVAILABLE; 3 attempts"
    assert callback_count(erp, "usage") == 3 and callback_count(erp, "rag-audit") == 1


@pytest.mark.parametrize("failure", [httpx.ReadTimeout, 500, 401, 403, 404, 409])
async def test_callback_that_may_have_been_accepted_or_was_refused_is_not_sent_again(erp, failure):
    evidence = await used_evidence(erp)
    erp[0].fail_sequence["rag-audit"] = [failure]
    traces, gaps = await erp[2].record_use(context=CONTEXT, actor=ACTOR, correlation_id="synthetic-execution", evidence=evidence)
    assert gaps[0].code == "ERP_AUDIT_FAILED" and traces[-1].action == "rag-audit"
    assert traces[-1].safe_message.endswith("; 1 attempt")
    assert callback_count(erp, "rag-audit") == 1 and callback_count(erp, "usage") == 0
    erp[2]._sleep.assert_not_awaited()


@pytest.mark.parametrize("value, expected", [("0", 1), ("9", 5), ("x", 3), ("2", 2)])
def test_callback_attempts_are_bounded(monkeypatch, value, expected):
    from taaib_workbench.integration.erp_source5 import callback_attempts
    monkeypatch.setenv("TAAIB_ERP_CALLBACK_ATTEMPTS", value)
    assert callback_attempts() == expected


async def test_discovery_reads_are_never_retried(erp):
    erp[0].fail_sequence["handshake"] = [503]
    evidence, trace = await invoke(erp)
    assert not evidence and trace.error_code == "ERP_UNAVAILABLE"
    assert callback_count(erp, "handshake") == 1


async def test_policy_revocation_after_retrieval_blocks_evidence_use(erp):
    evidence, _ = await invoke(erp)
    evidence[0].contributed = True
    erp[0].postures['product-demand'] = 'PROHIBITED'
    traces, gaps = await erp[2].record_use(context=CONTEXT, actor=ACTOR, correlation_id='synthetic-execution', evidence=evidence)
    assert gaps and traces[-1].error_code == 'ERP_POLICY_CHANGED'
    assert not any(request.url.path.endswith(('/rag-audit', '/usage')) for request in erp[0].requests)


async def test_disabled_callbacks_block_runtime_use_before_source_reads(erp):
    erp[2].bindings[('tenant-a', 'line-a')] = erp[0].binding.model_copy(update={'callbacks_enabled': False})
    evidence, trace = await invoke(erp)
    assert not evidence and trace.error_code == 'ERP_CALLBACKS_DISABLED'
    assert not erp[0].requests


async def test_health_is_only_configuration_and_readiness_performs_discovery(erp):
    health = await erp[2].health(CONTEXT, ACTOR)
    assert health.available and health.metadata['probeMode'] == 'configuration'
    assert not erp[0].requests
    ready = await erp[2].readiness_test(context=CONTEXT, actor=ACTOR)
    assert ready.available and ready.metadata['probeMode'] == 'discovery'
    assert len(erp[0].requests) == 4


async def test_unknown_fields_and_document_bodies_never_reach_model_evidence(erp):
    def patch(operation, payload):
        if operation == 'demand':
            payload['data'][0].update(ApiKey='synthetic-private-value', ExtractedText='synthetic-private-text')
        return payload
    erp[0].patch = patch
    evidence, trace = await invoke(erp)
    assert trace.status == 'success'
    assert 'synthetic-private' not in evidence[0].model_dump_json()


@pytest.mark.parametrize('capability', ['get_knowledge_context', 'get_project_context', 'get_enterprise_context'])
async def test_openapi_example_without_record_version_is_unusable(erp, capability):
    code = {'get_knowledge_context': 'knowledge-governance', 'get_project_context':'project-context',
            'get_enterprise_context':'enterprise-context'}[capability]
    erp[0].response_resource = code
    def patch(operation, payload):
        if payload.get('resource') == code:
            payload['data'][0].pop('recordVersion')
        return payload
    erp[0].patch = patch
    evidence, trace = await invoke(erp, capability)
    assert not evidence and trace.error_code == 'ERP_PROVENANCE_INCOMPLETE'


async def test_change_feed_revocation_and_checkpoint_failure(erp):
    erp[0].postures["knowledge-governance"] = "PROHIBITED"
    apply = AsyncMock()
    checkpoint = await erp[1].synchronize("synthetic-execution", since=0, apply=apply)
    assert checkpoint == 1 and apply.call_args.args[0][0]["changeType"] == "DELETE"
    apply.side_effect = RuntimeError("synthetic store failure")
    with pytest.raises(RuntimeError):
        await erp[1].synchronize("synthetic-execution", since=0, apply=apply)
    erp[0].errors["changes"] = 410
    with pytest.raises(ERPError, match="ERP_CURSOR_EXPIRED"):
        await erp[1].synchronize("synthetic-execution", since=0, apply=apply)


@pytest.mark.parametrize("case", ["backwards", "duplicate", "future", "out_of_page"])
async def test_invalid_change_feed_does_not_advance_checkpoint(erp, case):
    def patch(operation, payload):
        if operation == "changes":
            if case == "backwards": payload["cursor"] = 0
            elif case == "duplicate": payload["items"] *= 2
            elif case == "future": payload["items"][0]["changedAt"] = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
            else: payload["items"][0]["cursor"] = 10000
        return payload
    erp[0].patch = patch
    apply = AsyncMock()
    with pytest.raises(ERPError):
        await erp[1].synchronize("synthetic-execution", since=0, apply=apply)
    apply.assert_not_called()


async def test_response_size_limit(erp):
    erp[0].patch = lambda operation, payload: {**payload, "padding": "x" * MAX_RESPONSE_BYTES}
    evidence, trace = await invoke(erp)
    assert not evidence and trace.error_code == "ERP_RESPONSE_LIMIT"


def test_server_config_file_credentials_opt_in_and_safe_errors(tmp_path, monkeypatch):
    monkeypatch.delenv("TAAIB_ERP_ENABLED", raising=False)
    assert build_source5_adapter(Mock()) is None
    monkeypatch.setenv("TAAIB_ERP_ENABLED", "true")
    key = tmp_path / "key"
    key.write_text("synthetic-file-credential")
    config = tmp_path / "bindings.json"
    config.write_text(json.dumps([{"tenant_id": "tenant-a", "vcpps_id": "line-a", "deployment_code": "SYNTHETIC-ERP", "api_key_file": "key"}]))
    monkeypatch.setenv("TAAIB_ERP_BINDINGS_FILE", str(config))
    adapter = build_source5_adapter(Mock())
    assert adapter.binding(CONTEXT).api_key.get_secret_value() == "synthetic-file-credential"
    config.write_text('[{"api_key":"synthetic-token"}]')
    with pytest.raises(ValueError) as exc:
        build_source5_adapter(Mock())
    assert "synthetic-token" not in str(exc.value)


def test_runtime_factories_install_only_opted_in_source5_binding(tmp_path, monkeypatch):
    from backend.app.workbench_runtime import build_workbench_infrastructure
    from taaib_workbench.domain.enums import SourceCode
    import workbench_bindings
    selected = binding()
    config = tmp_path / 'bindings.json'
    config.write_text(json.dumps([{**selected.model_dump(), 'api_key': selected.api_key.get_secret_value()}]))
    monkeypatch.setenv('TAAIB_ERP_ENABLED', 'true')
    monkeypatch.setenv('TAAIB_ERP_BINDINGS_FILE', str(config))
    assert isinstance(build_workbench_infrastructure().invocation.adapters[SourceCode.ERP], Source5Adapter)
    assert isinstance(workbench_bindings.build_platform_workbench_services().adapters[SourceCode.ERP], Source5Adapter)
    monkeypatch.setenv('TAAIB_ERP_ENABLED', 'false')
    assert SourceCode.ERP not in build_workbench_infrastructure().invocation.adapters
    assert SourceCode.ERP not in workbench_bindings.build_platform_workbench_services().adapters


@pytest.mark.parametrize("url", ["http://erp.invalid/api/external/v1/intelligence/rag", "https://key@erp.invalid/api/external/v1/intelligence/rag",
    "https://erp.invalid/wrong", "https://erp.invalid/api/external/v1/intelligence/rag?key=bad"])
def test_unsafe_base_urls_are_rejected(url):
    with pytest.raises(ValueError):
        Binding.model_validate({**binding().model_dump(), "api_key": "synthetic-token", "base_url": url})

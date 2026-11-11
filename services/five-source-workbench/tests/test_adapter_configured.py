from __future__ import annotations

from taaib_workbench.adapters.configured import CapabilityBinding, ConfiguredSourceAdapter
from taaib_workbench.adapters.transport import AdapterTransport, TransportRequest, TransportResponse
from taaib_workbench.domain.enums import SourceCode
from taaib_workbench.domain.models import ActorContext, ContextSpine
from taaib_workbench.normalization.sources import AASNormalizer


class FakeTransport(AdapterTransport):
    def __init__(self, response: TransportResponse):
        self.response = response
        self.requests = []

    async def execute(self, request: TransportRequest) -> TransportResponse:
        self.requests.append(request)
        return self.response


async def test_configured_adapter_invokes_binding_and_normalizes():
    transport = FakeTransport(TransportResponse(ok=True, status_code=200, data={
        "id": "asset-1", "name": "Mixer 1", "updatedAt": "2026-10-04T12:00:00Z"
    }))
    adapter = ConfiguredSourceAdapter(
        source=SourceCode.AAS,
        display_name="AAS",
        capabilities=["describe_context"],
        transport=transport,
        normalizer=AASNormalizer(),
        base_url="http://aas.local",
        bindings={"describe_context": CapabilityBinding("describe_context", path="/context")},
    )
    context = ContextSpine(tenant_id="t1", vcpps_id="v1")
    evidence, trace = await adapter.invoke(
        capability="describe_context",
        context=context,
        actor=ActorContext(roles=["engineer"]),
        parameters={"asset": "asset-1"},
        correlation_id="c1",
    )
    assert trace.status == "success"
    assert trace.record_count == 1
    assert evidence[0].source == SourceCode.AAS
    assert evidence[0].source_record_id == "asset-1"
    assert transport.requests[0].body["context"]["tenant_id"] == "t1"


async def test_configured_adapter_fails_safely_when_capability_unbound():
    adapter = ConfiguredSourceAdapter(
        source=SourceCode.AAS,
        display_name="AAS",
        capabilities=["describe_context"],
        transport=FakeTransport(TransportResponse(ok=True, status_code=200, data={})),
        normalizer=AASNormalizer(),
        bindings={},
    )
    evidence, trace = await adapter.invoke(
        capability="describe_context",
        context=ContextSpine(tenant_id="t1", vcpps_id="v1"),
        actor=ActorContext(),
        parameters={},
        correlation_id="c1",
    )
    assert evidence == []
    assert trace.status == "unavailable"
    assert trace.error_code == "CAPABILITY_NOT_BOUND"


async def test_binding_maps_the_selected_context_into_query_and_headers():
    transport = FakeTransport(TransportResponse(ok=True, status_code=200, data={"id": "asset-1"}))
    adapter = ConfiguredSourceAdapter(
        source=SourceCode.AAS,
        display_name="AAS",
        capabilities=["describe_context"],
        transport=transport,
        normalizer=AASNormalizer(),
        base_url="http://aas.local",
        static_headers={"Accept": "application/json"},
        bindings={"describe_context": CapabilityBinding(
            "describe_context", method="GET", path="/context", query_fields=["vcppsId"],
            context_query={"vcppsId": "vcpps_id", "tenantId": "tenant_id"},
            context_headers={"X-TAAIB-Tenant-ID": "tenant_id"},
        )},
    )
    await adapter.invoke(
        capability="describe_context", context=ContextSpine(tenant_id="t1", vcpps_id="v1"),
        actor=ActorContext(), parameters={"question": "q"}, correlation_id="c1",
    )
    sent = transport.requests[0]
    assert sent.query == {"vcppsId": "v1", "tenantId": "t1"}
    assert sent.headers == {"Accept": "application/json", "X-TAAIB-Tenant-ID": "t1"}
    assert adapter.static_headers == {"Accept": "application/json"}


async def test_authorized_context_overrides_spoofed_scope_parameters():
    transport = FakeTransport(TransportResponse(ok=True, status_code=200, data={"id": "asset-1"}))
    adapter = ConfiguredSourceAdapter(
        source=SourceCode.AAS, display_name="AAS", capabilities=["describe_context"],
        transport=transport, normalizer=AASNormalizer(), base_url="http://aas.local",
        bindings={"describe_context": CapabilityBinding(
            "describe_context", method="GET", path="/context", query_fields=["vcppsId"],
            context_query={"vcppsId": "vcpps_id"},
        )},
    )
    await adapter.invoke(
        capability="describe_context", context=ContextSpine(tenant_id="t1", vcpps_id="v1"),
        actor=ActorContext(), parameters={"vcppsId": "unauthorized-vcpps"}, correlation_id="c1",
    )
    assert transport.requests[0].query == {"vcppsId": "v1"}

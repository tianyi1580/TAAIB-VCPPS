"""Governed Source-5 adapter under the existing Agentic Helpers authority."""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import time
from uuid import uuid4

import httpx

from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.core.hashing import stable_hash
from taaib_workbench.core.ids import new_evidence_id, new_trace_id
from taaib_workbench.domain.enums import EligibilityState, FreshnessClass, SourceCode, SourceLifecycleState
from taaib_workbench.domain.models import Citation, EvidenceEnvelope, GapRecord, SourceAvailability, SourceTrace, utc_now
from .erp_client import ERPClient, ERPNotDelivered, ROUTES
from .erp_contract import Binding, ERPError, EvidenceItem
from .ws_a_security import HostAccessError, WsASecurity

CAPABILITY_RESOURCES = {
    "get_order_context": ["product-demand"],
    "get_inventory_context": ["product-inventory"],
    "get_financial_context": ["product-cost", "product-margin"],
    "get_quality_context": ["product-quality"],
    "get_maintenance_context": ["asset-maintenance"],
    "get_customer_context": ["product-customer"],
    "get_knowledge_context": ["knowledge-governance"],
    "get_project_context": ["project-context"],
    "get_enterprise_context": ["enterprise-context"],
    "get_scenario_context": ["scenario-business-impact"],
    "get_production_context": ["production-run-context"],
}
CORE_FIELDS = {"resourceUri", "businessKey", "recordVersion", "sourceModule", "retrievedAt", "effectiveAt"}
FORBIDDEN_FIELDS = {"apikey", "authorization", "password", "secret", "token", "tenantid", "body", "content", "contentbody",
                    "extractedtext", "blob", "storagepath", "connectionstring", "documentbody", "chunks"}
# Evidence-use callbacks are sent again only when the ERP did not accept them.
CALLBACK_BACKOFF_SECONDS = 0.5


def callback_attempts() -> int:
    """Attempts per callback, 1-5 (default 3) from TAAIB_ERP_CALLBACK_ATTEMPTS."""
    try:
        value = int(os.getenv("TAAIB_ERP_CALLBACK_ATTEMPTS", "3"))
    except ValueError:
        value = 3
    return min(max(value, 1), 5)


def _attempts_text(attempts: int) -> str:
    return "1 attempt" if attempts == 1 else f"{attempts} attempts"


class Source5Adapter(SourceAdapter):
    source = SourceCode.ERP
    capabilities = list(CAPABILITY_RESOURCES)

    def __init__(self, bindings: list[Binding], security: WsASecurity, *, client: httpx.AsyncClient | None = None):
        self.security, self.client = security, client
        self._sleep = asyncio.sleep
        self.bindings = {(binding.tenant_id, binding.vcpps_id): binding for binding in bindings}
        if len(self.bindings) != len(bindings):
            raise ValueError("Duplicate ERP tenant/vCPPS mapping")
        deployments = [binding.deployment_code for binding in bindings]
        if len(set(deployments)) != len(deployments):
            raise ValueError("ERP deployments require a unique tenant/vCPPS binding")
        for binding in bindings:
            if set(binding.capability_resources) - set(self.capabilities):
                raise ValueError("Unsupported ERP capability mapping")
            if any(code not in ROUTES for codes in binding.capability_resources.values() for code in codes):
                raise ValueError("Unknown ERP resource mapping")
            if set(binding.allowed_fields) - set(ROUTES) or any(
                field.lower().replace("_", "") in FORBIDDEN_FIELDS
                for fields in binding.allowed_fields.values() for field in fields
            ):
                raise ValueError("ERP field allowlist contains prohibited fields")

    def binding(self, context):
        binding = self.bindings.get((context.tenant_id, context.vcpps_id))
        if binding is None:
            raise ERPError("ERP_BINDING_UNAVAILABLE")
        if any(getattr(context, key) for key in ("aas_shell_id", "aas_path", "module_id", "submodule_id")):
            raise ERPError("ERP_SCOPE_MAPPING_REQUIRED")
        return binding

    def keys(self, binding, context):
        if context.run_id:
            if context.run_id not in binding.run_business_keys:
                raise ERPError("ERP_RUN_MAPPING_UNAVAILABLE")
            return dict(binding.run_business_keys[context.run_id])
        return dict(binding.business_keys)

    async def health(self, context, actor):
        try:
            binding = self.binding(context)
            self.keys(binding, context)
            ready = binding.callbacks_enabled
            code = "ERP_CONFIGURED" if ready else "ERP_CALLBACKS_DISABLED"
            configured = True
        except ERPError as exc:
            ready, configured, code = False, False, exc.code
        return SourceAvailability(source=self.source, configured=configured, available=ready,
            eligible=EligibilityState.UNKNOWN, lifecycle_state=SourceLifecycleState.READY if ready else SourceLifecycleState.UNAVAILABLE,
            capabilities=self.capabilities, health_message=code,
            metadata={"probeMode": "configuration", "liveVerified": False, "reasonCode": code})

    async def readiness_test(self, *, context, actor, capability=None):
        try:
            binding = self.binding(context)
            self.keys(binding, context)
            await self.security.assert_context_access(actor, context, "erp.read")
            await ERPClient(binding, client=self.client).discover(str(uuid4()))
            return SourceAvailability(source=self.source, configured=True, available=True,
                eligible=EligibilityState.ELIGIBLE, lifecycle_state=SourceLifecycleState.READY,
                capabilities=self.capabilities, health_message="ERP_DISCOVERY_VERIFIED",
                metadata={"probeMode": "discovery", "liveEvidenceVerified": False})
        except (ERPError, HostAccessError) as exc:
            return SourceAvailability(source=self.source, configured=True, available=False,
                eligible=EligibilityState.UNKNOWN, lifecycle_state=SourceLifecycleState.UNAVAILABLE,
                capabilities=self.capabilities, health_message=exc.code)

    def normalize(self, envelope, *, binding, context, capability, correlation_id, discovery):
        rows = envelope.data if isinstance(envelope.data, list) else [envelope.data]
        output = []
        for row in rows:
            item = EvidenceItem.model_validate(row)
            fields = binding.allowed_fields.get(envelope.resource, ROUTES[envelope.resource]["fields"])
            facts = {key: row[key] for key in fields if key in row and (row[key] is None or type(row[key]) in {str, int, float, bool})}
            if any(isinstance(value, str) and len(value) > 2000 for value in facts.values()):
                raise ERPError("ERP_FIELD_LIMIT")
            if not facts:
                raise ERPError("ERP_FIELDS_NOT_APPROVED")
            if envelope.resource == "knowledge-governance":
                if not (row.get("AIIndexingAllowed") is True and row.get("LifecycleStatus") == "Published"
                        and row.get("ApprovalStatus") == "Approved" and row.get("ProcessingStatus") == "Ready"
                        and row.get("ContentBodyIncluded") is False and row.get("ExtractedTextIncluded") is False):
                    raise ERPError("ERP_KNOWLEDGE_NOT_ELIGIBLE")
            age = (datetime.now(timezone.utc) - envelope.asOf).total_seconds()
            # Label non-actual evidence in the prompt-visible summary, not only metadata.
            summary = (f"ERP {envelope.resource}; reality class {envelope.realityClass}; "
                       f"authority {envelope.authoritativeSource}; business key {item.businessKey}; "
                       f"version {item.recordVersion}; as of {envelope.asOf.isoformat()}: "
                       + json.dumps(facts, ensure_ascii=False, allow_nan=False))
            output.append(EvidenceEnvelope(
                evidence_id=new_evidence_id(), correlation_id=correlation_id, source=self.source,
                capability=capability, context=context, source_ref=item.resourceUri,
                source_record_id=stable_hash([binding.deployment_code, envelope.resource, item.businessKey, item.recordVersion]),
                observed_at=envelope.asOf, data_age_seconds=age,
                validity_seconds=min(envelope.freshness.budgetSeconds, discovery.resources[envelope.resource].freshnessBudgetSeconds),
                freshness_class=FreshnessClass.LIVE if envelope.freshness.mode == "LIVE" else FreshnessClass.INDEXED,
                eligibility=EligibilityState.ELIGIBLE, policy_result="allowed", summary=summary,
                structured_data={**facts, **item.model_dump(mode="json", include=CORE_FIELDS),
                    "contractVersion": "1.1",
                    "resource": envelope.resource, "deploymentCode": binding.deployment_code,
                    "realityClass": envelope.realityClass, "authoritativeSource": envelope.authoritativeSource,
                    "asOf": envelope.asOf.isoformat(), "freshness": envelope.freshness.model_dump(),
                    "provenance": envelope.provenance.model_dump(mode="json"), "warnings": envelope.warnings,
                    "effectivePolicyHash": discovery.policy_hash, "policyVersion": discovery.policy_version},
                citations=[Citation(label=f"ERP {envelope.resource} / {item.businessKey} ({envelope.realityClass})",
                                    source_ref=item.resourceUri, uri=item.resourceUri)],
                selected=True, invoked=True, returned=True))
        return output

    async def invoke(self, *, capability, context, actor, parameters, correlation_id):
        started = time.perf_counter()
        trace = SourceTrace(trace_id=new_trace_id(), correlation_id=correlation_id, source=self.source,
            capability=capability, action="invoke", endpoint_or_tool="erp-source5",
            parameters_hash=stable_hash(context.model_dump(mode="json")), status="started")
        try:
            binding = self.binding(context)
            if capability not in self.capabilities:
                raise ERPError("ERP_UNSUPPORTED_CAPABILITY")
            keys = self.keys(binding, context)
            await self.security.assert_context_access(actor, context, "erp.read")
            # Never release ERP-backed answers without explicitly enabled audit callbacks.
            if not binding.callbacks_enabled:
                raise ERPError("ERP_CALLBACKS_DISABLED")
            client = ERPClient(binding, client=self.client)
            discovery = await client.discover(correlation_id)
            codes = binding.capability_resources.get(capability, CAPABILITY_RESOURCES[capability])
            if len(codes) == 1:
                envelopes = [await client.retrieve(codes[0], keys, discovery, correlation_id)]
            else:
                envelopes = await client.composite(codes, keys, discovery, correlation_id)
                if any(not envelope.data for envelope in envelopes):
                    raise ERPError("ERP_NO_DATA")
            evidence = [item for envelope in envelopes for item in self.normalize(envelope,
                binding=binding, context=context, capability=capability, correlation_id=correlation_id, discovery=discovery)]
            trace.status = "success" if evidence else "no_data"
            trace.record_count = len(evidence)
            trace.freshness_seconds = max((item.data_age_seconds for item in evidence), default=None)
            return evidence, trace
        except HostAccessError as exc:
            trace.status, trace.error_code, trace.safe_message = "blocked", exc.code, exc.code
            return [], trace
        except ERPError as exc:
            trace.status = "no_data" if exc.code == "ERP_NO_DATA" else "blocked" if exc.code in {
                "ERP_POLICY_DENIED", "ERP_RESOURCE_NOT_PERMITTED", "ERP_CALLBACKS_DISABLED"} else "unavailable"
            trace.error_code = trace.safe_message = exc.code
            return [], trace
        except (ValueError, TypeError, KeyError) as exc:
            trace.status, trace.error_code, trace.safe_message = "error", "ERP_INVALID_RESPONSE", "ERP_INVALID_RESPONSE"
            return [], trace
        finally:
            trace.finished_at = utc_now()
            trace.latency_ms = int((time.perf_counter() - started) * 1000)

    async def record_use(self, *, context, actor, correlation_id, evidence):
        """Called once after existing Enforcement validates the final cited set."""
        if not evidence:
            return [], []
        traces, step, attempts = [], "evidence-use", 0
        try:
            binding = self.binding(context)
            await self.security.assert_context_access(actor, context, "erp.audit")
            if len(evidence) > 500 or any(item.context != context or not item.contributed
                    or item.structured_data.get("deploymentCode") != binding.deployment_code for item in evidence):
                raise ERPError("ERP_AUDIT_SCOPE_MISMATCH")
            resources = sorted({item.structured_data["resource"] for item in evidence})
            policies = {item.structured_data["policyVersion"] for item in evidence}
            if len(policies) != 1:
                raise ERPError("ERP_POLICY_MISMATCH")
            modes = {item.structured_data["freshness"]["mode"] for item in evidence}
            payload = {"queryExecutionId": correlation_id, "correlationId": correlation_id,
                "resourceCodes": resources, "evidenceReferences": sorted({item.source_ref for item in evidence}),
                "retrievalMode": next(iter(modes)) if len(modes) == 1 else "MIXED", "outcome": "USED",
                "safeSummary": "Governed ERP evidence contributed to the validated answer."}
            client = ERPClient(binding, client=self.client)
            discovery = await client.discover(correlation_id)
            for item in evidence:
                resource = discovery.resources.get(item.structured_data["resource"])
                if (resource is None or item.structured_data["effectivePolicyHash"] != discovery.policy_hash
                        or item.structured_data["freshness"]["mode"] != resource.posture):
                    raise ERPError("ERP_POLICY_CHANGED")
                if (item.observed_at is None or item.validity_seconds is None
                        or (utc_now() - item.observed_at).total_seconds() > min(item.validity_seconds, resource.freshnessBudgetSeconds)):
                    raise ERPError("ERP_STALE_EVIDENCE")
            for operation in ("rag-audit", "usage"):
                step, attempts = operation, 0
                while True:
                    attempts += 1
                    try:
                        await client.callback(operation, payload, correlation_id)
                        break
                    except ERPNotDelivered:
                        if attempts >= callback_attempts():
                            raise
                        await self._sleep(CALLBACK_BACKOFF_SECONDS * attempts)
                traces.append(SourceTrace(trace_id=new_trace_id(), correlation_id=correlation_id, source=self.source,
                    action=operation, endpoint_or_tool="erp-source5/" + operation, status="success",
                    record_count=len(evidence), safe_message=_attempts_text(attempts), finished_at=utc_now()))
            return traces, []
        except (ERPError, HostAccessError, ValueError, KeyError) as exc:
            code = exc.code if isinstance(exc, (ERPError, HostAccessError)) else "ERP_AUDIT_FAILED"
            message = code if not attempts else code + "; " + _attempts_text(attempts)
            traces.append(SourceTrace(trace_id=new_trace_id(), correlation_id=correlation_id, source=self.source,
                action=step, endpoint_or_tool="erp-source5/" + step if step != "evidence-use" else None,
                status="error", error_code=code, safe_message=message, finished_at=utc_now()))
            return traces, [GapRecord(code="ERP_AUDIT_FAILED", source=self.source, required=True,
                severity="error", message="ERP evidence-use recording was not confirmed; the answer was withheld.")]


def build_source5_adapter(security, *, client=None):
    """Opt-in server configuration; never read ERP credentials from browser/planner data."""
    if os.getenv("TAAIB_ERP_ENABLED", "false").lower() not in {"true", "1", "yes"}:
        return None
    try:
        path = Path(os.environ["TAAIB_ERP_BINDINGS_FILE"])
        if path.stat().st_size > 1024 * 1024:
            raise ValueError()
        data = json.loads(path.read_text())
        if not isinstance(data, list) or not data or len(data) > 100:
            raise ValueError()
        bindings = []
        for row in data:
            row = dict(row)
            if "api_key_file" in row:
                if "api_key" in row:
                    raise ValueError()
                key_path = Path(row.pop("api_key_file"))
                if not key_path.is_absolute():
                    key_path = path.parent / key_path
                if key_path.stat().st_size > 16384:
                    raise ValueError()
                row["api_key"] = key_path.read_text().strip()
            bindings.append(Binding.model_validate(row))
        return Source5Adapter(bindings, security, client=client)
    except (OSError, KeyError, ValueError, TypeError) as exc:
        # Pydantic errors can contain input values; never expose them or the config.
        raise ValueError("Invalid server-side ERP Source-5 configuration") from None

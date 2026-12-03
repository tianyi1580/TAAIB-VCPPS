"""ERP-origin document authorization inside the existing Agentic lifecycle.

These reads authorize Source R; they are not Source E answer evidence. No content,
planner keys, approval writes, local cache or persistence is sent to ERP.
"""
from __future__ import annotations

import asyncio
import time

from taaib_workbench.core.ids import new_trace_id
from taaib_workbench.domain.enums import EligibilityState, PolicyResultState, SourceCode
from taaib_workbench.domain.models import GapRecord, PolicyDecision, SourceTrace, utc_now
from .erp_client import ERPClient
from .erp_contract import ERPError
from .ws_a_security import HostAccessError

GOVERNANCE_TIMEOUT_SECONDS = 15.0


def _withhold(item, code):
    # Do not leave denied text, titles, links or raw payload copies in replay/UI.
    item.summary = "Document evidence was withheld because AI eligibility was not confirmed."
    item.structured_data = {"source_system": "erp", "governance_status": code}
    item.citations = []
    item.source_ref = "document:withheld"
    item.source_record_id = item.raw_reference = None
    item.eligibility = EligibilityState.INELIGIBLE
    item.policy_result = PolicyResultState.BLOCKED
    item.rejected_reason = code
    item.contributed = False


def _eligible(row):
    return (row.get("AIIndexingAllowed") is True and row.get("LifecycleStatus") == "Published"
            and row.get("ApprovalStatus") == "Approved" and row.get("ProcessingStatus") == "Ready"
            and row.get("ContentBodyIncluded") is False and row.get("ExtractedTextIncluded") is False)


async def check_documents(adapter, *, evidence, context, actor, correlation_id, phase):
    """Check each ERP document once per phase; fail closed on every unresolved link.

    Missing origin retains the inherited platform-document default. The real ws-d
    repository supplies origin from the parent document SoR. Unknown explicit
    origins are refused. A release check compares the first check's policy/record
    identity as well as current eligibility; a change requires a new question.
    """
    traces, policies, gaps, checked, attempted = [], [], [], {}, set()
    deadline = time.monotonic() + GOVERNANCE_TIMEOUT_SECONDS
    for item in evidence:
        if item.source != SourceCode.RAG_DOCUMENTS or item.rejected_reason:
            continue
        origin = item.structured_data.get("source_system", "vcpps")
        if origin == "vcpps":
            continue
        started = time.perf_counter()
        code, receipt = None, None
        try:
            if origin != "erp":
                raise ERPError("DOCUMENT_ORIGIN_UNRESOLVED")
            if item.context != context or item.correlation_id != correlation_id:
                raise ERPError("ERP_DOCUMENT_SCOPE_MISMATCH")
            if adapter is None or not callable(getattr(adapter, "binding", None)):
                raise ERPError("ERP_DOCUMENT_GOVERNANCE_UNAVAILABLE")
            binding = adapter.binding(context)
            doc_id = item.structured_data.get("doc_id")
            link = binding.document_bindings.get(doc_id)
            if link is None:
                raise ERPError("ERP_DOCUMENT_MAPPING_REQUIRED")
            if (item.structured_data.get("content_sha256") != link.content_sha256
                    or item.structured_data.get("doc_version") != link.version_label):
                raise ERPError("ERP_DOCUMENT_VERSION_MISMATCH")
            identity = (doc_id, link.document_key, link.version_label, link.content_sha256)
            if identity not in checked:
                if identity in attempted:
                    raise ERPError("ERP_DOCUMENT_GOVERNANCE_UNAVAILABLE")
                if len(attempted) >= 100:
                    raise ERPError("ERP_DOCUMENT_LIMIT")
                attempted.add(identity)
                # One bounded budget for the whole phase, not a fresh timeout for
                # every passage. A slow ERP must not hold the query indefinitely.
                async def read():
                    await adapter.security.assert_context_access(actor, context, "erp.read")
                    client = ERPClient(binding, client=adapter.client)
                    discovery = await client.discover(correlation_id)
                    result = await client.retrieve("knowledge-governance", {"documentKey": link.document_key},
                                                   discovery, correlation_id)
                    return discovery, result
                discovery, result = await asyncio.wait_for(read(), timeout=max(0, deadline - time.monotonic()))
                rows = result.data if isinstance(result.data, list) else [result.data]
                if len(rows) != 1 or rows[0].get("businessKey") != link.document_key:
                    raise ERPError("ERP_DOCUMENT_SCOPE_MISMATCH")
                row = rows[0]
                if result.realityClass != "ACTUAL" or not _eligible(row):
                    raise ERPError("ERP_KNOWLEDGE_NOT_ELIGIBLE")
                if row.get("VersionLabel") != link.version_label:
                    raise ERPError("ERP_DOCUMENT_VERSION_MISMATCH")
                receipt = {"effective_policy_hash": discovery.policy_hash,
                           "policy_version": discovery.policy_version, "record_version": row["recordVersion"],
                           "checked_at": utc_now().isoformat()}
                checked[identity] = receipt
            receipt = checked[identity]
            previous = item.structured_data.get("erp_governance")
            if phase == "release" and (not isinstance(previous, dict) or any(
                    previous.get(key) != receipt[key] for key in
                    ("effective_policy_hash", "policy_version", "record_version"))):
                raise ERPError("ERP_DOCUMENT_GOVERNANCE_CHANGED")
            item.structured_data["erp_governance"] = receipt
        except (ERPError, HostAccessError) as exc:
            code = exc.code
        except (asyncio.TimeoutError, TimeoutError):
            code = "ERP_DOCUMENT_GOVERNANCE_UNAVAILABLE"
        except (ValueError, TypeError, KeyError, AttributeError):
            code = "ERP_DOCUMENT_GOVERNANCE_INVALID"
        if code:
            _withhold(item, code)
            gaps.append(GapRecord(code=code, source=SourceCode.RAG_DOCUMENTS, required=True,
                severity="error", message="Document AI eligibility could not be confirmed; evidence was withheld."))
        traces.append(SourceTrace(trace_id=new_trace_id(), correlation_id=correlation_id,
            source=SourceCode.RAG_DOCUMENTS, capability="document_ai_eligibility", action="governance-" + phase,
            endpoint_or_tool="erp-source5/knowledge-governance", status="blocked" if code else "success",
            record_count=0 if code else 1, error_code=code, latency_ms=int((time.perf_counter() - started) * 1000),
            safe_message=code or "ERP_DOCUMENT_GOVERNANCE_CONFIRMED", finished_at=utc_now()))
        policies.append(PolicyDecision(policy_id="erp-document-" + phase, source=SourceCode.RAG_DOCUMENTS,
            result="blocked" if code else "allowed", reason_code=code or "ERP_DOCUMENT_GOVERNANCE_CONFIRMED",
            message="ERP metadata authorizes only the explicitly mapped document content version."))
    return traces, policies, gaps

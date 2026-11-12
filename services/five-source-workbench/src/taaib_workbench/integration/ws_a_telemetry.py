"""Platform telemetry Helpers binding; source selection stays with the Director."""
from __future__ import annotations

from datetime import datetime, timezone
import math
import time

from taaib_workbench.adapters.base import SourceAdapter
from taaib_workbench.core.hashing import stable_hash
from taaib_workbench.core.ids import new_evidence_id, new_trace_id
from taaib_workbench.domain.enums import EligibilityState, FreshnessClass, SourceCode, SourceLifecycleState
from taaib_workbench.domain.models import (
    ActorContext, Citation, ContextSpine, EvidenceEnvelope, SourceAvailability, SourceTrace, utc_now,
)
from taaib_workbench.integration.ws_a_security import HostAccessError, WsASecurity


def _machine_label(name: object, machine_id: object) -> str:
    """Machine name with its ID next to it, or whichever of the two exists."""
    text, key = str(name or "").strip(), str(machine_id or "").strip()
    if not text or text.lower() == key.lower():
        return key
    return f"{text} ({key})" if key else text


class WsATelemetryAdapter(SourceAdapter):
    source = SourceCode.TELEMETRY
    capabilities = ["get_current_state", "query_time_window"]

    def __init__(self, security: WsASecurity):
        self.security = security

    async def health(self, context: ContextSpine, actor: ActorContext) -> SourceAvailability:
        return SourceAvailability(
            source=self.source, configured=True, available=True,
            eligible=EligibilityState.UNKNOWN, lifecycle_state=SourceLifecycleState.READY,
            capabilities=self.capabilities,
            health_message="Saved-workflow telemetry binding installed; runtime read is checked on invocation",
            metadata={"probeMode": "configuration", "requiresSavedRun": True},
        )

    async def invoke(self, *, capability, context, actor, parameters, correlation_id):
        started = time.perf_counter()
        trace = SourceTrace(
            trace_id=new_trace_id(), correlation_id=correlation_id, source=self.source,
            capability=capability, action="invoke", endpoint_or_tool="/api/telemetry-evidence",
            parameters_hash=stable_hash(context.model_dump(mode="json")), status="started",
        )
        try:
            if capability not in self.capabilities:
                raise HostAccessError(400, "UNSUPPORTED_CAPABILITY")
            window = context.time_window
            if (not context.run_id or not window or not window.start or not window.end
                    or window.start.utcoffset() is None or window.end.utcoffset() is None or window.start >= window.end):
                raise HostAccessError(400, "TELEMETRY_WORKFLOW_REQUIRED")
            # Scope is taken solely from authorized context + saved workflow.
            # Director parameters (including tenant/window/header overrides) are not forwarded.
            payload = await self.security.telemetry_evidence(actor, context)
            evidence = self._normalize(payload, context, capability, correlation_id)
            partial = payload.get("truncated") or any("STALE_TELEMETRY" in e.gaps for e in evidence)
            trace.status = ("partial" if partial else "success") if evidence else "no_data"
            trace.record_count = len(evidence)
            trace.freshness_seconds = max((e.data_age_seconds for e in evidence), default=None)
            if payload.get("truncated"):
                trace.safe_message = "Telemetry evidence is a bounded subset of the selected window's signal series"
            elif partial:
                trace.safe_message = "Telemetry observations exceed the configured freshness limit"
            return evidence, trace
        except HostAccessError as exc:
            trace.status = "blocked" if exc.status_code in {400, 401, 403, 409, 422} else "unavailable"
            trace.error_code = exc.code
            trace.safe_message = exc.code
            return [], trace
        except (ValueError, KeyError, TypeError, OverflowError):
            trace.status = "error"
            trace.error_code = "TELEMETRY_INVALID_EVIDENCE"
            trace.safe_message = "Telemetry evidence did not match the authorized workflow contract"
            return [], trace
        finally:
            trace.finished_at = utc_now()
            trace.latency_ms = int((time.perf_counter() - started) * 1000)

    def _normalize(self, payload: dict, context: ContextSpine, capability: str, correlation_id: str):
        echoed = ContextSpine.model_validate(payload["context"])
        if (echoed.tenant_id != context.tenant_id or echoed.vcpps_id != context.vcpps_id
                or echoed.run_id != context.run_id or echoed.time_window != context.time_window
                or payload["source"] != "timescale" or payload["source_ref"] != "sensor_telemetry"):
            raise ValueError("Response scope mismatch")
        records = payload["items"]
        if not isinstance(records, list) or len(records) > 50:
            raise ValueError("Invalid evidence list")
        if payload["status"] not in {"returned", "no_data"} or (payload["status"] == "no_data") != (not records):
            raise ValueError("Invalid evidence status")
        if not isinstance(payload["truncated"], bool):
            raise ValueError("Invalid coverage flag")
        scope = payload["scope"]
        if not isinstance(scope, dict) or any(
            not isinstance(values, list) or any(not isinstance(value, str) or not value.strip() for value in values)
            for values in scope.values()
        ):
            raise ValueError("Invalid saved scope")
        if isinstance(payload["freshness_limit_seconds"], bool):
            raise ValueError("Invalid freshness policy")
        limit = float(payload["freshness_limit_seconds"])
        if not math.isfinite(limit) or limit <= 0:
            raise ValueError("Invalid freshness policy")
        now = datetime.now(timezone.utc)
        output = []
        seen_ids, seen_series = set(), set()
        for record in records:
            if any(not isinstance(record[key], str) or not record[key].strip()
                   for key in ("id", "signal_id", "observed_at", "first_observed_at")):
                raise ValueError("Invalid series identity or timestamp")
            observed = datetime.fromisoformat(record["observed_at"].replace("Z", "+00:00"))
            first = datetime.fromisoformat(record["first_observed_at"].replace("Z", "+00:00"))
            if (first.utcoffset() is None or observed.utcoffset() is None
                    or not context.time_window.start <= first <= observed <= context.time_window.end or observed > now):
                raise ValueError("Invalid observation time")
            age = (now - observed).total_seconds()
            stale = age > limit
            if (record["signal_type"] not in {"sensor", "actuator"}
                    or type(record["points"]) is not int or record["points"] <= 0):
                raise ValueError("Invalid series")
            for key in ("process_area_id", "machine_id"):
                if record.get(key) is not None and (not isinstance(record[key], str) or not record[key].strip()):
                    raise ValueError("Invalid series scope")
            series = (record.get("process_area_id"), record.get("machine_id"), record["signal_type"], record["signal_id"])
            if record["id"] in seen_ids or series in seen_series:
                raise ValueError("Duplicate series identity")
            seen_ids.add(record["id"])
            seen_series.add(series)
            for key in ("min", "max", "mean"):
                if type(record[key]) not in {int, float} or not math.isfinite(record[key]):
                    raise ValueError("Invalid measurement")
            if not record["min"] <= record["mean"] <= record["max"] or record.get("unit") is not None:
                raise ValueError("Invalid aggregate or unverified unit")
            gaps = ["STALE_TELEMETRY"] if stale else []
            if payload.get("truncated"):
                gaps.append("TELEMETRY_SERIES_LIMIT")
            if record.get("unit") is None:
                gaps.append("TELEMETRY_UNIT_UNKNOWN")
            machine = _machine_label(record.get("machine_name"), record.get("machine_id"))
            summary = (f"{record['signal_type']} {record['signal_id']}{f' on {machine}' if machine else ''}: {record['points']} readings in the saved window; "
                       f"min {record['min']}, max {record['max']}, mean {record['mean']}. "
                       f"Last observed {observed.isoformat()} ({'stale' if stale else 'current'}; units unknown).")
            if payload.get("truncated"):
                summary += " Coverage is limited to a subset of the window's signal series."
            output.append(EvidenceEnvelope(
                evidence_id=new_evidence_id(), correlation_id=correlation_id, source=self.source,
                capability=capability, context=context, source_ref="timescale:sensor_telemetry",
                source_record_id=record["id"], observed_at=observed, data_age_seconds=age,
                validity_seconds=limit, freshness_class=FreshnessClass.CACHED if stale else FreshnessClass.NEAR_REAL_TIME,
                eligibility=EligibilityState.ELIGIBLE, summary=summary, gaps=gaps,
                structured_data={
                    **{key: record.get(key) for key in (
                        "id", "process_area_id", "machine_id", "machine_name", "signal_id", "signal_type", "points",
                        "min", "max", "mean", "unit", "first_observed_at", "observed_at",
                    )},
                    "run_id": context.run_id, "source": "timescale", "is_forecast": False,
                    "data_age_seconds": age, "freshness_status": "stale" if stale else "current",
                    "time_window": context.time_window.model_dump(mode="json"),
                    "truncated": bool(payload.get("truncated")), "scope": payload["scope"],
                },
                citations=[Citation(label="Selected workflow telemetry", source_ref="timescale:sensor_telemetry")],
                selected=True, invoked=True, returned=True,
            ))
        return output

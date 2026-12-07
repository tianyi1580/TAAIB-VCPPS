"""Read-only telemetry evidence for a saved, authorized workflow window.

This is a Helpers boundary: it neither plans source use nor starts compute.
The host must be behind the same trusted identity ingress as /api/session.
"""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import logging
import math
import os
from typing import Callable

from fastapi import APIRouter, HTTPException, Request
from pydantic import AwareDatetime, BaseModel, Field, model_validator

logger = logging.getLogger(__name__)
MAX_SERIES = 50
IDENTITY_SOURCES = {"vcpps_api_subscription_tenant", "vcpps_api_company", "token_claim"}


class EvidenceWindow(BaseModel):
    start: AwareDatetime
    end: AwareDatetime

    @model_validator(mode="after")
    def ordered(self):
        if self.start >= self.end:
            raise ValueError("Window start must precede end")
        return self


class TelemetryEvidenceContext(BaseModel):
    tenant_id: str = Field(min_length=1, max_length=200)
    vcpps_id: str = Field(min_length=1, max_length=200)
    run_id: str = Field(min_length=1, max_length=300)
    time_window: EvidenceWindow


class TelemetryEvidenceRequest(BaseModel):
    context: TelemetryEvidenceContext


def _utc(value) -> datetime:
    parsed = value if isinstance(value, datetime) else datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("Timezone is required")
    return parsed.astimezone(timezone.utc)


def _ids(value) -> list[str]:
    if not isinstance(value, list) or any(not isinstance(item, str) or not item.strip() for item in value):
        raise ValueError("Invalid saved scope")
    return sorted(set(item.strip() for item in value))


def _number(value):
    if value is None:
        raise ValueError("Missing telemetry aggregate")
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("Non-finite telemetry aggregate")
    return number


def _freshness_limit() -> float:
    value = float(os.getenv("TELEMETRY_EVIDENCE_MAX_AGE_SECONDS", "300"))
    if not math.isfinite(value) or value <= 0:
        raise ValueError("Invalid telemetry freshness configuration")
    return value


def read_window_summaries(context: TelemetryEvidenceContext, record: dict) -> dict:
    """Aggregate the exact window in a read-only, time-limited transaction.

    Counts/means use all matching rows. Only the evidence packet is capped;
    truncation never masquerades as complete plant coverage. Units are unknown.
    """
    from .telemetry_adapter import (
        _get_timescale_connection, _SCHEMA_RE, resolve_timescale_schema, telemetry_backend,
    )

    if telemetry_backend() != "timescale":
        raise HTTPException(503, detail="TELEMETRY_BACKEND_UNAVAILABLE")
    start, end = _utc(context.time_window.start), _utc(context.time_window.end)
    try:
        max_age = _freshness_limit()
        machines = _ids(record.get("workflowScopeMachineIds", []))
        areas = _ids(record.get("workflowScopeProcessAreaIds", []))
        scope_keys = _ids(record.get("workflowScopeMachineScopeKeys", []))
        pairs = [key.split("::") for key in scope_keys]
        if any(len(pair) != 2 or not all(pair) for pair in pairs):
            raise ValueError("Unresolved machine scope")
        mode = record.get("sku_mode")
        if mode == "all":
            skus = []
        elif mode in {"single", "family"}:
            skus = _ids(record.get("sku_values") or record.get("target_skus") or ([record["sku"]] if record.get("sku") else []))
            if not skus:
                raise ValueError("Unresolved SKU scope")
        else:
            raise ValueError("Unknown saved SKU mode")
    except (TypeError, ValueError) as exc:
        raise HTTPException(409, detail="TELEMETRY_SAVED_SCOPE_UNRESOLVED") from exc

    schema, _ = resolve_timescale_schema(context.vcpps_id, context.tenant_id)
    if not schema or not _SCHEMA_RE.fullmatch(schema):
        raise HTTPException(503, detail="TELEMETRY_MAPPING_UNAVAILABLE")
    predicates = ["tenant_id = %s", "vcpps_id = %s", "time >= %s::timestamptz", "time <= %s::timestamptz"]
    params = [context.tenant_id, context.vcpps_id, start.isoformat(), end.isoformat()]
    if machines:
        predicates.append("machine_id = ANY(%s)")
        params.append(machines)
    if areas:
        predicates.append("process_area_id = ANY(%s)")
        params.append(areas)
    if pairs:
        predicates.append("(" + " OR ".join("(process_area_id = %s AND machine_id = %s)" for _ in pairs) + ")")
        params.extend(value for pair in pairs for value in pair)
    if skus:
        predicates.append("active_sku = ANY(%s)")
        params.append(skus)
    # Identifier is validated, all data values are parameterized. Sensors and
    # actuators stay separate, even when their IDs share a spelling.
    sql = f'''SELECT process_area_id, machine_id, signal_type,
                     CASE WHEN signal_type = 'actuator' THEN actuator_id ELSE sensor_id END AS signal_id,
                     MAX(machine_name) AS machine_name,
                     COUNT(*) AS points, MIN(time) AS first_observed_at,
                     MAX(time) AS observed_at, MIN(signal_value) AS min_value,
                     MAX(signal_value) AS max_value, AVG(signal_value) AS mean_value
              FROM "{schema}".sensor_telemetry
              WHERE {" AND ".join(predicates)}
                AND signal_type IN ('sensor', 'actuator') AND signal_value IS NOT NULL
              GROUP BY process_area_id, machine_id, signal_type,
                       CASE WHEN signal_type = 'actuator' THEN actuator_id ELSE sensor_id END
              ORDER BY process_area_id, machine_id, signal_type, signal_id
              LIMIT %s'''
    params.append(MAX_SERIES + 1)
    conn, _ = _get_timescale_connection()
    if conn is None:
        raise HTTPException(503, detail="TELEMETRY_READ_UNAVAILABLE")
    try:
        conn.set_session(readonly=True, autocommit=False)
        with conn.cursor() as cursor:
            cursor.execute("SET LOCAL statement_timeout = '5000ms'")
            cursor.execute(sql, tuple(params))
            rows = [dict(zip([col[0] for col in cursor.description], row)) for row in cursor.fetchall()]
    except Exception as exc:
        # Never return connection strings, SQL error text or raw payloads.
        logger.warning("Telemetry evidence read failed (%s)", type(exc).__name__)
        raise HTTPException(503, detail="TELEMETRY_READ_UNAVAILABLE") from exc
    finally:
        conn.close()

    now = datetime.now(timezone.utc)
    items = []
    try:
        for row in rows[:MAX_SERIES]:
            observed, first = _utc(row["observed_at"]), _utc(row["first_observed_at"])
            if not start <= first <= observed <= end or observed > now:
                raise ValueError("Telemetry timestamp outside verified window")
            age = (now - observed).total_seconds()
            key = [context.tenant_id, context.vcpps_id, context.run_id, start.isoformat(), end.isoformat(),
                   row["process_area_id"], row["machine_id"], row["signal_type"], row["signal_id"]]
            if not row["signal_id"] or int(row["points"]) <= 0:
                raise ValueError("Invalid telemetry series")
            minimum, maximum, mean = (_number(row[key]) for key in ("min_value", "max_value", "mean_value"))
            if not minimum <= mean <= maximum:
                raise ValueError("Inconsistent telemetry aggregate")
            items.append({
                "id": hashlib.sha256(repr(key).encode()).hexdigest(),
                "process_area_id": row["process_area_id"], "machine_id": row["machine_id"],
                "machine_name": str(row.get("machine_name") or "").strip() or None,
                "signal_id": row["signal_id"], "signal_type": row["signal_type"],
                "points": int(row["points"]), "min": minimum,
                "max": maximum, "mean": mean,
                "unit": None, "first_observed_at": first.isoformat(), "observed_at": observed.isoformat(),
                "data_age_seconds": age, "freshness_status": "stale" if age > max_age else "current",
            })
    except (TypeError, ValueError, KeyError) as exc:
        raise HTTPException(502, detail="TELEMETRY_INVALID_EVIDENCE") from exc
    return {
        "context": context.model_dump(mode="json"), "source": "timescale",
        "source_ref": "sensor_telemetry", "retrieved_at": now.isoformat(),
        "status": "returned" if items else "no_data", "items": items,
        "series_limit": MAX_SERIES, "truncated": len(rows) > MAX_SERIES,
        "freshness_limit_seconds": max_age,
        "scope": {"machine_ids": machines, "process_area_ids": areas, "machine_scope_keys": scope_keys, "skus": skus},
    }


def telemetry_evidence_router(*, store, session_provider: Callable, listing_provider: Callable,
                              reader: Callable = read_window_summaries) -> APIRouter:
    """Inject existing host readers; no new session/identity store is created."""
    router = APIRouter()

    @router.post("/api/telemetry-evidence")
    def evidence(body: TelemetryEvidenceRequest, request: Request):
        headers = request.headers
        if not any(headers.get(key) for key in ("authorization", "x-forwarded-email", "x-forwarded-preferred-username")):
            raise HTTPException(401, detail="IDENTITY_UNAUTHORIZED")
        try:
            session = session_provider(
                authorization=headers.get("authorization"), x_forwarded_user=None,
                x_forwarded_email=headers.get("x-forwarded-email"),
                x_forwarded_preferred_username=headers.get("x-forwarded-preferred-username"),
                x_taaib_tenant_id=None, x_taaib_user_id=None,
            )
        except Exception as exc:
            raise HTTPException(503, detail="CONTEXT_CHECK_UNAVAILABLE") from exc
        if session.get("authenticated") is not True:
            raise HTTPException(401, detail="IDENTITY_UNAUTHORIZED")
        tenant = session.get("tenantId") or session.get("companyId")
        context = body.context
        if (session.get("tenantSource") not in IDENTITY_SOURCES or tenant != context.tenant_id
                or not (session.get("userId") or session.get("userUsername") or session.get("email"))):
            raise HTTPException(403, detail="CONTEXT_UNAUTHORIZED")
        try:
            listing = listing_provider(tenant)
            if isinstance(listing, BaseModel):
                listing = listing.model_dump()
            if not isinstance(listing, dict):
                raise ValueError("Invalid host listing")
        except Exception as exc:
            raise HTTPException(503, detail="CONTEXT_CHECK_UNAVAILABLE") from exc
        entries = listing.get("items")
        if (listing.get("source") != "live" or not isinstance(entries, list)
                or any(not isinstance(item, dict) or not item.get("id") or not item.get("tenant_id") for item in entries)):
            raise HTTPException(503, detail="CONTEXT_CHECK_UNAVAILABLE")
        if not any(item["id"] == context.vcpps_id and item["tenant_id"] == tenant for item in entries):
            raise HTTPException(403, detail="CONTEXT_UNAUTHORIZED")
        try:
            record, _, _, _ = store.get_session(context.run_id)
        except Exception as exc:
            raise HTTPException(503, detail="WORKFLOW_RUN_UNAVAILABLE") from exc
        if not record:
            raise HTTPException(404, detail="WORKFLOW_RUN_UNAVAILABLE")
        if (record.get("tenant") != tenant or record.get("vcpps") != context.vcpps_id
                or record.get("run_id") != context.run_id):
            raise HTTPException(403, detail="WORKFLOW_SCOPE_MISMATCH")
        try:
            window = record["time_window"]
            if (_utc(window["start_utc"]) != _utc(context.time_window.start)
                    or _utc(window["end_utc"]) != _utc(context.time_window.end)):
                raise ValueError("Window differs from saved workflow")
        except (KeyError, TypeError, ValueError) as exc:
            raise HTTPException(409, detail="WORKFLOW_WINDOW_MISMATCH") from exc
        return reader(context, record)

    return router

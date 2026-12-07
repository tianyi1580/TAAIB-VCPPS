"""
Live telemetry reader for Intelligence.

Primary source: TimescaleDB per-tenant schema
  taaib_tenant_{8hex}.sensor_telemetry
Legacy Influx (basyx / iox.sensor) is only used when Timescale is not configured.

Returned DataFrames use the historical Influx column names so existing
pipeline / model code keeps working:
  time, pa, machine, machineName, sensor, value, activeSku, userId, vcppsId
"""

from __future__ import annotations

import logging
import os
import re
import time
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from .telemetry_batches import (
    AuthorizedReadCache,
    QueryCancelled,
    authorized_cache_key,
    chunk_ids,
    closed_time_window,
    estimate_frame_bytes,
    refuse_unbounded_analytical_read,
    machine_id_predicate,
    raise_if_cancelled,
    signal_id_predicate,
    time_partitions,
)

import pandas as pd

logger = logging.getLogger(__name__)

_authorized_read_cache = AuthorizedReadCache()
_SCHEMA_RE = re.compile(r"^taaib_tenant_[a-fA-F0-9]{1,8}$")
_HEX8_RE = re.compile(r"^[a-fA-F0-9]{8}$")
_OBJECT_ID_RE = re.compile(r"^[a-fA-F0-9]{24}$")


def _safe_sql_literal(value: str) -> str:
    return (value or "").replace("'", "''")


def _quote_ident(name: str) -> str:
    return '"' + str(name).replace('"', '""') + '"'


def is_timescale_configured() -> bool:
    return bool(str(os.getenv("TIMESCALE_HOST") or "").strip() and os.getenv("TIMESCALE_PASSWORD"))


def timescale_readiness() -> Tuple[bool, str]:
    """CP04 preflight: can Intelligence open Timescale before a heavy compute?

    Returns (ok, detail). When Timescale env is not configured, ok=True with
    detail ``timescale_not_configured`` so legacy Influx paths stay unchanged.
    """
    if not is_timescale_configured():
        return True, "timescale_not_configured"
    conn, err = _get_timescale_connection()
    if conn is None:
        return False, err or "timescale_unavailable"
    try:
        conn.close()
    except Exception:
        pass
    return True, "timescale_ready"


def is_influx_configured() -> bool:
    return bool(
        os.getenv("INFLUX_HOST")
        and os.getenv("INFLUX_DATABASE")
        and os.getenv("INFLUX_TOKEN")
    )


def telemetry_backend() -> str:
    """Prefer Timescale; fall back to Influx only when Timescale env is missing."""
    if is_timescale_configured():
        return "timescale"
    if is_influx_configured():
        return "influx"
    return "none"


def timescale_schema_from_tenant_id(tenant_id: Optional[str]) -> Optional[str]:
    raw = str(tenant_id or "").strip()
    if not raw:
        return None
    if raw.startswith("taaib_tenant_"):
        return raw if _SCHEMA_RE.match(raw) else None
    short = re.sub(r"[^a-fA-F0-9]", "", raw)[:8]
    if not _HEX8_RE.match(short):
        return None
    return f"taaib_tenant_{short.lower()}"


def _mongo_client():
    uri = (
        os.getenv("MONGODB_URI")
        or os.getenv("MONGO_URI")
        or ""
    ).strip()
    if not uri:
        return None, "Missing MONGODB_URI/MONGO_URI"
    try:
        from pymongo import MongoClient
    except Exception as exc:
        return None, f"pymongo import failed: {exc}"
    try:
        client = MongoClient(uri, serverSelectionTimeoutMS=2500)
        client.admin.command("ping")
        return client, None
    except Exception as exc:
        return None, f"Mongo connect failed: {exc}"


def _mongo_db(client):
    """
    Platform stamps (vcpps + subscription_tenants) live in the dashboard DB (`vcpps`).
    Intelligence modeling collections may still use `taaib` — keep env override.
    """
    name = (
        os.getenv("MONGODB_DB")
        or os.getenv("MONGO_DB")
        or ""
    ).strip()
    if name:
        return client[name]
    # Prefer platform DB; fall back to legacy intelligence DB name.
    try:
        names = set(client.list_database_names())
    except Exception:
        names = set()
    if "vcpps" in names:
        return client["vcpps"]
    if "taaib" in names:
        return client["taaib"]
    return client["vcpps"]


def _payload_dict(doc: Dict[str, Any]) -> Dict[str, Any]:
    payload = doc.get("payload")
    if isinstance(payload, dict):
        nested = payload.get("payload")
        if isinstance(nested, dict):
            merged = dict(payload)
            merged.update(nested)
            return merged
        return payload
    return {}


def resolve_timescale_schema(
    vcpps_id: str,
    tenant_hint: Optional[str] = None,
) -> Tuple[Optional[str], str]:
    """
    Resolve taaib_tenant_{8hex} for a vCPPS.

    Important: Timescale schemas are named from SubscriptionTenant._id.
    Session tenantId should be that id; companyId is only a legacy lookup key.
    Never treat an arbitrary ObjectId hint as the schema prefix until Mongo confirms it.
    """
    hint = str(tenant_hint or "").strip()
    if hint.startswith("taaib_tenant_"):
        schema = timescale_schema_from_tenant_id(hint)
        if schema:
            return schema, "tenant_hint_schema"

    client, err = _mongo_client()
    if client is None:
        # Last resort without Mongo: scan Timescale for the vcpps_id.
        schema, how = _schema_from_timescale_scan(vcpps_id)
        if schema:
            return schema, how
        return None, err or "mongo_unavailable"

    try:
        db = _mongo_db(client)
        safe_vcpps = str(vcpps_id or "").strip()
        if safe_vcpps:
            doc = db["vcpps"].find_one(
                {
                    "$or": [
                        {"payload.vcppsId": safe_vcpps},
                        {"payload.payload.vcppsId": safe_vcpps},
                        {"vcppsId": safe_vcpps},
                    ]
                },
                {
                    "payload.timescaleSchema": 1,
                    "payload.influxDatabase": 1,
                    "payload.tenantId": 1,
                    "payload.companyId": 1,
                    "payload.companyID": 1,
                    "payload.payload.timescaleSchema": 1,
                    "payload.payload.influxDatabase": 1,
                    "payload.payload.tenantId": 1,
                    "payload.payload.companyId": 1,
                    "payload.payload.companyID": 1,
                },
            )
            if doc:
                payload = _payload_dict(doc)
                for key in ("timescaleSchema", "influxDatabase"):
                    schema = timescale_schema_from_tenant_id(payload.get(key))
                    if schema:
                        return schema, f"vcpps.{key}"
                schema = timescale_schema_from_tenant_id(payload.get("tenantId"))
                if schema:
                    return schema, "vcpps.tenantId"

                company_id = str(payload.get("companyId") or payload.get("companyID") or "").strip()
                if company_id:
                    schema, how = _schema_from_tenant_or_company(db, company_id)
                    if schema:
                        return schema, how

        if hint:
            schema, how = _schema_from_tenant_or_company(db, hint)
            if schema:
                return schema, how

        schema, how = _schema_from_timescale_scan(safe_vcpps)
        if schema:
            return schema, how
        return None, "schema_not_found"
    except Exception as exc:
        logger.warning("resolve_timescale_schema failed for %s: %s", vcpps_id, exc)
        return None, str(exc)
    finally:
        try:
            client.close()
        except Exception:
            pass


def _schema_from_tenant_or_company(db, token: str) -> Tuple[Optional[str], str]:
    """Resolve schema from SubscriptionTenant._id or Companies companyId."""
    raw = str(token or "").strip()
    if not raw:
        return None, "empty_tenant_token"

    if _OBJECT_ID_RE.match(raw):
        try:
            from bson import ObjectId

            oid = ObjectId(raw)
        except Exception:
            oid = None
        if oid is not None:
            by_id = db["subscription_tenants"].find_one({"_id": oid}, {"_id": 1})
            if by_id:
                schema = timescale_schema_from_tenant_id(str(by_id["_id"]))
                if schema:
                    return schema, "subscription_tenant._id"

    return _schema_from_company_id(db, raw)


def _schema_from_company_id(db, company_id: str) -> Tuple[Optional[str], str]:
    values: List[Any] = [company_id]
    if _OBJECT_ID_RE.match(company_id):
        try:
            from bson import ObjectId

            values.append(ObjectId(company_id))
        except Exception:
            pass
    tenant = db["subscription_tenants"].find_one(
        {"companyId": {"$in": values}},
        {"_id": 1},
    )
    if not tenant:
        return None, "company_tenant_not_found"
    schema = timescale_schema_from_tenant_id(str(tenant.get("_id")))
    if schema:
        return schema, "subscription_tenant.companyId"
    return None, "company_tenant_invalid_id"


def _schema_from_timescale_scan(vcpps_id: str) -> Tuple[Optional[str], str]:
    """
    Last resort: find which tenant schema contains this vcpps_id.
    Used when Mongo stamp is missing. Caps the scan to keep it cheap.
    """
    safe_vcpps = str(vcpps_id or "").strip()
    if not safe_vcpps or not is_timescale_configured():
        return None, "timescale_scan_skipped"

    conn, err = _get_timescale_connection()
    if conn is None:
        return None, err or "timescale_unavailable"
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT nspname
                FROM pg_namespace
                WHERE nspname ~ '^taaib_tenant_[a-f0-9]{8}$'
                ORDER BY nspname
                LIMIT 64
                """
            )
            schemas = [row[0] for row in cur.fetchall()]
            for schema in schemas:
                if not _SCHEMA_RE.match(schema):
                    continue
                cur.execute(
                    f"SELECT 1 FROM {_quote_ident(schema)}.sensor_telemetry WHERE vcpps_id = %s LIMIT 1",
                    (safe_vcpps,),
                )
                if cur.fetchone():
                    return schema, "timescale_scan"
        return None, "timescale_scan_not_found"
    except Exception as exc:
        logger.warning("timescale schema scan failed for %s: %s", safe_vcpps, exc)
        return None, f"timescale_scan_error:{exc}"
    finally:
        try:
            conn.close()
        except Exception:
            pass


def _get_timescale_connection():
    if not is_timescale_configured():
        return None, "Missing TIMESCALE_HOST/TIMESCALE_PASSWORD"
    try:
        import psycopg2
    except Exception as exc:
        return None, f"psycopg2 import failed: {exc}"
    try:
        conn = psycopg2.connect(
            host=str(os.getenv("TIMESCALE_HOST") or "").strip(),
            port=int(os.getenv("TIMESCALE_PORT") or 6543),
            user=os.getenv("TIMESCALE_USER") or "taaib_admin",
            password=os.getenv("TIMESCALE_PASSWORD"),
            dbname=os.getenv("TIMESCALE_DB") or "taaib_telemetry",
            sslmode="disable",
            connect_timeout=10,
        )
        return conn, None
    except Exception as exc:
        return None, f"Timescale connect failed: {exc}"


def _get_influx_client():
    if not is_influx_configured():
        return None, "Missing INFLUX_HOST/INFLUX_DATABASE/INFLUX_TOKEN"
    try:
        from influxdb_client_3 import InfluxDBClient3
    except Exception as exc:
        return None, f"Influx client import failed: {exc}"
    return (
        InfluxDBClient3(
            host=os.getenv("INFLUX_HOST"),
            database=os.getenv("INFLUX_DATABASE"),
            token=os.getenv("INFLUX_TOKEN"),
        ),
        None,
    )


def _legacy_rename(df: pd.DataFrame) -> pd.DataFrame:
    if df is None or df.empty:
        return df if df is not None else pd.DataFrame()
    rename = {
        "process_area_id": "pa",
        "machine_id": "machine",
        "machine_name": "machineName",
        "sensor_id": "sensor",
        "signal_value": "value",
        "active_sku": "activeSku",
        "user_id": "userId",
        "vcpps_id": "vcppsId",
    }
    out = df.rename(columns={k: v for k, v in rename.items() if k in df.columns and v not in df.columns})
    return out


def _query_timescale_df(sql: str, params: Optional[tuple] = None) -> Tuple[Optional[pd.DataFrame], Optional[str]]:
    conn, err = _get_timescale_connection()
    if conn is None:
        return None, err
    try:
        df = pd.read_sql_query(sql, conn, params=params)
        return _legacy_rename(df), None
    except Exception as exc:
        return None, str(exc)
    finally:
        try:
            conn.close()
        except Exception:
            pass


def _query_timescale_df_timed(
    sql: str, params: Optional[tuple] = None
) -> Tuple[Optional[pd.DataFrame], Optional[str], int]:
    started = time.perf_counter()
    df, err = _query_timescale_df(sql, params)
    duration_ms = int((time.perf_counter() - started) * 1000)
    return df, err, duration_ms


def _telemetry_explain_enabled() -> bool:
    return str(os.getenv("TELEMETRY_EXPLAIN") or "").strip().lower() in {"1", "true", "yes", "on"}


def _cache_ttl_seconds() -> float:
    raw = str(os.getenv("TELEMETRY_READ_CACHE_TTL_SECONDS") or "30").strip()
    try:
        return max(0.0, float(raw))
    except ValueError:
        return 30.0


def _partition_hours() -> float:
    raw = str(os.getenv("TELEMETRY_TIME_PARTITION_HOURS") or "1").strip()
    try:
        return max(0.25, float(raw))
    except ValueError:
        return 1.0


def _partition_warn_rows() -> int:
    raw = str(os.getenv("TELEMETRY_PARTITION_WARN_ROWS") or "200000").strip()
    try:
        return max(1000, int(raw))
    except ValueError:
        return 200000


def _partition_warn_bytes() -> int:
    raw = str(os.getenv("TELEMETRY_PARTITION_WARN_BYTES") or str(32 * 1024 * 1024)).strip()
    try:
        return max(1024 * 1024, int(raw))
    except ValueError:
        return 32 * 1024 * 1024


def _signal_batch_size() -> int:
    raw = str(os.getenv("TELEMETRY_SIGNAL_BATCH_SIZE") or "200").strip()
    try:
        return max(1, int(raw))
    except ValueError:
        return 200


def _query_influx_df(sql: str) -> Tuple[Optional[pd.DataFrame], Optional[str]]:
    client, err = _get_influx_client()
    if client is None:
        return None, err
    try:
        table = client.query(query=sql, language="sql")
        if table is None:
            return pd.DataFrame(), None
        return table.to_pandas(), None
    except Exception as exc:
        return None, str(exc)


def _time_clause_relative(hours: Optional[int] = None, minutes: Optional[int] = None) -> str:
    if hours is not None:
        return f"time >= now() - interval '{int(hours)} hours'"
    return f"time >= now() - interval '{int(minutes or 60)} minutes'"


def _time_clause_window(
    *,
    lookback_minutes: Optional[int] = None,
    lookback_hours: Optional[int] = None,
    time_window_start_utc: Optional[str] = None,
    time_window_end_utc: Optional[str] = None,
    dialect: str,
) -> str:
    start = str(time_window_start_utc or "").strip()
    end = str(time_window_end_utc or "").strip()
    if dialect == "timescale":
        if start and end:
            return "time >= %s::timestamptz AND time <= %s::timestamptz"
        if start:
            return "time >= %s::timestamptz"
        if end:
            return "time <= %s::timestamptz"
        if lookback_hours is not None:
            return _time_clause_relative(hours=lookback_hours)
        return _time_clause_relative(minutes=lookback_minutes or 60)

    # Influx SQL
    def _ts_lit(value: str) -> Optional[str]:
        token = value.strip()
        if not token:
            return None
        safe = _safe_sql_literal(token.replace("Z", "+00:00") if token.endswith("Z") else token)
        return f"TIMESTAMP '{safe}'"

    start_lit = _ts_lit(start)
    end_lit = _ts_lit(end)
    if start_lit and end_lit:
        return f"time >= {start_lit} AND time <= {end_lit}"
    if start_lit:
        return f"time >= {start_lit}"
    if end_lit:
        return f"time <= {end_lit}"
    if lookback_hours is not None:
        return _time_clause_relative(hours=lookback_hours)
    return _time_clause_relative(minutes=lookback_minutes or 60)


def query_sensor_telemetry(
    vcpps_id: str,
    *,
    tenant_hint: Optional[str] = None,
    lookback_minutes: Optional[int] = None,
    lookback_hours: Optional[int] = None,
    time_window_start_utc: Optional[str] = None,
    time_window_end_utc: Optional[str] = None,
    signal_type: str = "sensor",
    machine_ids: Optional[Sequence[str]] = None,
    signal_ids: Optional[Sequence[str]] = None,
    blank_machine_only: bool = False,
    columns: Optional[List[str]] = None,
    resolution: str = "raw",
) -> Tuple[Optional[pd.DataFrame], Dict[str, Any]]:
    """
    Fetch telemetry for one vCPPS.
    Returns (dataframe_or_None, meta) where meta has source/schema/detail.
    SCL-09: compute uses resolution=raw. Do not GROUP BY here.
    """
    backend = telemetry_backend()
    meta: Dict[str, Any] = {
        "source": backend,
        "vcppsId": vcpps_id,
        "resolution": str(resolution or "raw"),
        "predicates": {
            "tenant": str(tenant_hint or ""),
            "plant": str(vcpps_id or ""),
            "machines": list(machine_ids or [])[:20],
            "machineCount": len([item for item in (machine_ids or []) if str(item).strip()]),
            "signals": list(signal_ids or [])[:20],
            "signalCount": len([item for item in (signal_ids or []) if str(item).strip()]),
            "timeStart": str(time_window_start_utc or ""),
            "timeEnd": str(time_window_end_utc or ""),
            "closedWindow": closed_time_window(time_window_start_utc, time_window_end_utc),
        },
    }

    if backend == "none":
        meta["detail"] = "Missing TIMESCALE_* (preferred) or INFLUX_* configuration"
        return None, meta

    if backend == "timescale":
        schema, how = resolve_timescale_schema(vcpps_id, tenant_hint)
        meta["schema"] = schema
        meta["schemaResolvedVia"] = how
        meta["predicates"]["tenantSchema"] = schema
        if not schema or not _SCHEMA_RE.match(schema):
            meta["detail"] = f"Could not resolve Timescale schema ({how})"
            return None, meta

        time_sql = _time_clause_window(
            lookback_minutes=lookback_minutes,
            lookback_hours=lookback_hours,
            time_window_start_utc=time_window_start_utc,
            time_window_end_utc=time_window_end_utc,
            dialect="timescale",
        )
        select_cols = ", ".join(
            [
                "time",
                "process_area_id",
                "machine_id",
                "machine_name",
                "sensor_id",
                "actuator_id",
                "signal_type",
                "signal_value",
                "active_sku",
                "user_id",
                "vcpps_id",
            ]
        )
        params: List[Any] = [str(vcpps_id)]
        type_clause = ""
        if signal_type:
            type_clause = " AND signal_type = %s"
            params.append(str(signal_type))
        machine_clause, machine_params = machine_id_predicate(machine_ids or [])
        if blank_machine_only:
            type_clause = f"{type_clause} AND (machine_id IS NULL OR btrim(machine_id::text) = '')"
        elif machine_clause:
            type_clause = f"{type_clause} AND {machine_clause}"
            params.extend(machine_params)
        signal_clause, signal_params = signal_id_predicate(signal_ids or [])
        if signal_clause:
            type_clause = f"{type_clause} AND {signal_clause}"
            params.extend(signal_params)

        if "%s::timestamptz" in time_sql:
            # parameterized window
            start = str(time_window_start_utc or "").strip() or None
            end = str(time_window_end_utc or "").strip() or None
            if start and end:
                params.extend([start, end])
            elif start:
                params.append(start)
            elif end:
                params.append(end)

        sql = f"""
        SELECT {select_cols}
        FROM {_quote_ident(schema)}.sensor_telemetry
        WHERE vcpps_id = %s
          {type_clause}
          AND {time_sql}
        ORDER BY time ASC
        """.strip()
        df, err, duration_ms = _query_timescale_df_timed(sql, tuple(params))
        meta["durationMs"] = duration_ms
        if err:
            meta["detail"] = err
            return None, meta
        # Prefer sensor_id; for actuators expose actuator_id as sensor so models still see a tag id.
        if df is not None and not df.empty and "sensor" in df.columns and "actuator_id" in df.columns:
            df = df.copy()
            empty_sensor = df["sensor"].isna() | (df["sensor"].astype(str).str.strip() == "")
            df.loc[empty_sensor, "sensor"] = df.loc[empty_sensor, "actuator_id"]
        meta["detail"] = "ok"
        meta["rowCount"] = int(len(df)) if df is not None else 0
        meta["estimatedBytes"] = estimate_frame_bytes(meta["rowCount"])
        return df, meta

    # Influx fallback (shared basyx / iox.sensor)
    table = str(os.getenv("INFLUX_TELEMETRY_TABLE") or "iox.sensor").strip() or "iox.sensor"
    time_sql = _time_clause_window(
        lookback_minutes=lookback_minutes,
        lookback_hours=lookback_hours,
        time_window_start_utc=time_window_start_utc,
        time_window_end_utc=time_window_end_utc,
        dialect="influx",
    )
    safe_vcpps = _safe_sql_literal(vcpps_id)
    wanted = columns or [
        "time",
        "pa",
        "machine",
        '"machineName"',
        "sensor",
        "value",
        '"activeSku"',
        '"userId"',
        '"vcppsId"',
    ]
    sql = f"""
    SELECT {", ".join(wanted)}
    FROM {table}
    WHERE "vcppsId" = '{safe_vcpps}'
      AND {time_sql}
    ORDER BY time ASC
    """.strip()
    df, err = _query_influx_df(sql)
    if err:
        meta["detail"] = err
        return None, meta
    meta["detail"] = "ok"
    meta["rowCount"] = int(len(df)) if df is not None else 0
    meta["table"] = table
    return df, meta


def _telemetry_batch_size() -> int:
    raw = str(os.getenv("TELEMETRY_MACHINE_BATCH_SIZE") or "20").strip()
    try:
        return max(1, int(raw))
    except ValueError:
        return 20


def _round_stat(value: Any) -> Optional[float]:
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number:  # NaN
        return None
    return round(number, 4)


def list_telemetry_machine_ids(
    vcpps_id: str,
    *,
    tenant_hint: Optional[str] = None,
    time_window_start_utc: Optional[str] = None,
    time_window_end_utc: Optional[str] = None,
) -> Tuple[List[str], Dict[str, Any]]:
    """Machines that have any signal in the window. Used when the form did not narrow scope."""
    backend = telemetry_backend()
    meta: Dict[str, Any] = {"source": backend, "vcppsId": vcpps_id}
    if backend != "timescale":
        meta["detail"] = "machine list is read from Timescale"
        return [], meta
    schema, how = resolve_timescale_schema(vcpps_id, tenant_hint)
    meta["schema"] = schema
    meta["schemaResolvedVia"] = how
    if not schema or not _SCHEMA_RE.match(schema):
        meta["detail"] = f"Could not resolve Timescale schema ({how})"
        return [], meta
    sql = f"""
    SELECT DISTINCT machine_id
    FROM {_quote_ident(schema)}.sensor_telemetry
    WHERE vcpps_id = %s
      AND time >= %s::timestamptz
      AND time <= %s::timestamptz
      AND machine_id IS NOT NULL
      AND btrim(machine_id::text) <> ''
    ORDER BY machine_id
    """.strip()
    df, err = _query_timescale_df(sql, (str(vcpps_id), str(time_window_start_utc or ""), str(time_window_end_utc or "")))
    if err:
        meta["detail"] = err
        return [], meta
    if df is None or df.empty or "machine" not in df.columns and "machine_id" not in df.columns:
        meta["detail"] = "ok"
        return [], meta
    column = "machine" if "machine" in df.columns else "machine_id"
    ids = [str(item).strip() for item in df[column].tolist() if str(item).strip() and str(item).strip().lower() != "nan"]
    meta["detail"] = "ok"
    meta["machineCount"] = len(ids)
    return ids, meta


def query_sensor_telemetry_batched(
    vcpps_id: str,
    *,
    tenant_hint: Optional[str] = None,
    time_window_start_utc: Optional[str] = None,
    time_window_end_utc: Optional[str] = None,
    machine_ids: Optional[Sequence[str]] = None,
    signal_ids: Optional[Sequence[str]] = None,
    batch_size: Optional[int] = None,
    cancel: Optional[Callable[[], bool]] = None,
    run_id: Optional[str] = None,
    resume_from_slice_index: Optional[int] = None,
    enable_checkpoint: bool = False,
) -> Tuple[Optional[pd.DataFrame], Dict[str, Any]]:
    """
    Read sensors and actuators for the window, one time and machine batch at a time.

    A machine list limits the read to that selection. No list means every
    machine that has rows in the window. A failed batch fails the read.
    Chunking changes HOW the window is read, not WHICH rows belong in it.

    When enable_checkpoint and run_id are set, each finished time partition is
    stored on disk so Retry can continue from resume_from_slice_index.
    Pass resume_from_slice_index=None to auto-continue from a matching disk
    checkpoint for this run_id and window fingerprint.
    """
    from .compute_read_checkpoint import (
        load_completed_frames,
        matching_resume_index,
        read_fingerprint,
        save_completed_slice,
    )

    selected = [str(item).strip() for item in (machine_ids or []) if str(item).strip()]
    signals = [str(item).strip() for item in (signal_ids or []) if str(item).strip()]
    explicit_machines = bool(selected)
    meta: Dict[str, Any] = {
        "source": telemetry_backend(),
        "vcppsId": vcpps_id,
        "scopedToMachines": explicit_machines,
        "resolution": "raw",
        "predicates": {
            "tenant": str(tenant_hint or ""),
            "plant": str(vcpps_id or ""),
            "closedWindow": closed_time_window(time_window_start_utc, time_window_end_utc),
            "timeStart": str(time_window_start_utc or ""),
            "timeEnd": str(time_window_end_utc or ""),
            "signalCount": len(signals),
        },
    }
    refused = refuse_unbounded_analytical_read(time_window_start_utc, time_window_end_utc)
    if refused:
        meta["detail"] = refused
        return None, meta
    if not selected and telemetry_backend() == "timescale":
        selected, listed = list_telemetry_machine_ids(
            vcpps_id,
            tenant_hint=tenant_hint,
            time_window_start_utc=time_window_start_utc,
            time_window_end_utc=time_window_end_utc,
        )
        meta["schema"] = listed.get("schema")
        meta["predicates"]["tenantSchema"] = listed.get("schema")
        if listed.get("detail") not in {None, "ok"} and not selected:
            meta["detail"] = listed.get("detail")
            return None, meta
    width = batch_size if batch_size is not None else _telemetry_batch_size()
    groups = chunk_ids(selected, width) if selected else [[]]
    signal_groups = chunk_ids(signals, _signal_batch_size()) if signals else [[]]
    partition_hours = _partition_hours()
    slices = time_partitions(
        str(time_window_start_utc),
        str(time_window_end_utc),
        partition_hours,
    )
    if not slices:
        meta["detail"] = "invalid_time_window"
        return None, meta
    fingerprint = read_fingerprint(
        window_start=str(time_window_start_utc or ""),
        window_end=str(time_window_end_utc or ""),
        machine_ids=selected,
        signal_ids=signals,
        partition_hours=partition_hours,
    )
    if resume_from_slice_index is None and enable_checkpoint and run_id:
        resume_at = matching_resume_index(str(run_id), fingerprint)
    else:
        resume_at = int(resume_from_slice_index or 0)
    resume_at = max(0, min(resume_at, len(slices)))
    frames: List[pd.DataFrame] = []
    partition_stats: List[Dict[str, Any]] = []
    warn_rows = _partition_warn_rows()
    warn_bytes = _partition_warn_bytes()
    meta["resumeFromSliceIndex"] = resume_at
    meta["readFingerprint"] = fingerprint
    if resume_at > 0 and run_id:
        try:
            frames.extend(load_completed_frames(str(run_id), up_to_slice_index=resume_at))
            meta["resumedSlices"] = resume_at
        except Exception as exc:
            logger.exception("Could not load read checkpoint frames: run_id=%s", run_id)
            meta["detail"] = f"checkpoint_load_failed:{exc}"
            return None, meta
    try:
        for slice_index, (slice_start, slice_end) in enumerate(slices):
            if slice_index < resume_at:
                continue
            slice_frames: List[pd.DataFrame] = []
            for group in groups:
                for signal_group in signal_groups:
                    raise_if_cancelled(cancel)
                    frame, part = query_sensor_telemetry(
                        vcpps_id,
                        tenant_hint=tenant_hint,
                        time_window_start_utc=slice_start,
                        time_window_end_utc=slice_end,
                        signal_type="",
                        machine_ids=group or None,
                        signal_ids=signal_group or None,
                        resolution="raw",
                    )
                    meta["schema"] = part.get("schema") or meta.get("schema")
                    meta["source"] = part.get("source") or meta.get("source")
                    meta["predicates"]["tenantSchema"] = part.get("schema") or meta["predicates"].get("tenantSchema")
                    rows = int(part.get("rowCount") or (len(frame) if frame is not None else 0))
                    estimated = int(part.get("estimatedBytes") or estimate_frame_bytes(rows))
                    stat = {
                        "start": slice_start,
                        "end": slice_end,
                        "sliceIndex": slice_index,
                        "machines": list(group),
                        "signals": len(signal_group),
                        "rows": rows,
                        "durationMs": int(part.get("durationMs") or 0),
                        "estimatedBytes": estimated,
                    }
                    if rows >= warn_rows or estimated >= warn_bytes:
                        stat["cap"] = "warn"
                        logger.warning(
                            "Telemetry partition over cap: vcpps=%s rows=%s bytes=%s start=%s end=%s",
                            vcpps_id,
                            rows,
                            estimated,
                            slice_start,
                            slice_end,
                        )
                    partition_stats.append(stat)
                    if frame is None:
                        meta["detail"] = part.get("detail") or "timescale_query_failed"
                        meta["failedMachineBatch"] = list(group)
                        meta["failedSliceIndex"] = slice_index
                        meta["partitions"] = partition_stats[-20:]
                        return None, meta
                    if not frame.empty:
                        slice_frames.append(frame)
                        frames.append(frame)
            if enable_checkpoint and run_id:
                slice_frame = pd.concat(slice_frames, ignore_index=True) if slice_frames else pd.DataFrame()
                save_completed_slice(
                    str(run_id),
                    fingerprint=fingerprint,
                    slice_index=slice_index,
                    slice_start=slice_start,
                    slice_end=slice_end,
                    frame=slice_frame,
                    slice_count=len(slices),
                )
                meta["nextSliceIndex"] = slice_index + 1
        if selected and not explicit_machines:
            raise_if_cancelled(cancel)
            frame, part = query_sensor_telemetry(
                vcpps_id,
                tenant_hint=tenant_hint,
                time_window_start_utc=time_window_start_utc,
                time_window_end_utc=time_window_end_utc,
                signal_type="",
                blank_machine_only=True,
                resolution="raw",
            )
            if frame is None:
                meta["detail"] = part.get("detail") or "timescale_query_failed"
                meta["failedMachineBatch"] = ["<blank machine_id>"]
                meta["partitions"] = partition_stats[-20:]
                return None, meta
            if not frame.empty:
                frames.append(frame)
    except QueryCancelled:
        meta["detail"] = "cancelled"
        meta["partitions"] = partition_stats[-20:]
        return None, meta
    out = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    meta["detail"] = "ok"
    meta["rowCount"] = int(len(out))
    meta["estimatedBytes"] = estimate_frame_bytes(meta["rowCount"])
    meta["machineCount"] = len(selected)
    meta["machineBatchCount"] = len(groups)
    meta["timePartitionCount"] = len(slices)
    meta["signalBatchCount"] = len(signal_groups)
    meta["queryCount"] = len(partition_stats)
    meta["durationMs"] = int(sum(item.get("durationMs") or 0 for item in partition_stats))
    meta["partitions"] = partition_stats[-20:]
    meta["signalTypes"] = "sensor_and_actuator"
    return out, meta


def query_signal_stats(
    vcpps_id: str,
    signal_id: str,
    *,
    tenant_hint: Optional[str] = None,
    time_window_start_utc: Optional[str] = None,
    time_window_end_utc: Optional[str] = None,
) -> Dict[str, Any]:
    """Count, min, max, and average for one signal. This is the Grafana spot check, not a screen."""
    signal = str(signal_id or "").strip()
    backend = telemetry_backend()
    result: Dict[str, Any] = {
        "source": "live_timescale" if backend == "timescale" else ("live_influx" if backend == "influx" else "fallback"),
        "vcppsId": vcpps_id,
        "signalId": signal,
        "points": 0,
        "min": None,
        "max": None,
        "avg": None,
        "detail": "ok",
    }
    if not signal:
        result["detail"] = "signal id is required"
        return result
    if backend == "none":
        result["detail"] = "Missing TIMESCALE_* (preferred) or INFLUX_* configuration"
        return result
    start = str(time_window_start_utc or "").strip()
    end = str(time_window_end_utc or "").strip()
    if not start or not end:
        result["detail"] = "start and end are required"
        return result

    if backend == "timescale":
        schema, how = resolve_timescale_schema(vcpps_id, tenant_hint)
        result["schema"] = schema
        if not schema or not _SCHEMA_RE.match(schema):
            result["detail"] = f"Could not resolve Timescale schema ({how})"
            return result
        sql = f"""
        SELECT COUNT(*)::int AS points,
               MIN(signal_value) AS min_value,
               MAX(signal_value) AS max_value,
               AVG(signal_value) AS avg_value
        FROM {_quote_ident(schema)}.sensor_telemetry
        WHERE vcpps_id = %s
          AND (sensor_id = %s OR actuator_id = %s)
          AND time >= %s::timestamptz
          AND time <= %s::timestamptz
        """.strip()
        params = (str(vcpps_id), signal, signal, start, end)
        df, err, duration_ms = _query_timescale_df_timed(sql, params)
        result["durationMs"] = duration_ms
        if _telemetry_explain_enabled() and not err:
            plan_df, plan_err = _query_timescale_df("EXPLAIN " + sql, params)
            if plan_err:
                result["explain"] = plan_err
            elif plan_df is not None and not plan_df.empty:
                result["explain"] = [str(item) for item in plan_df.iloc[:, 0].tolist()][:12]
    else:
        table = str(os.getenv("INFLUX_TELEMETRY_TABLE") or "iox.sensor").strip() or "iox.sensor"
        safe_vcpps = _safe_sql_literal(vcpps_id)
        safe_signal = _safe_sql_literal(signal)
        safe_start = _safe_sql_literal(start)
        safe_end = _safe_sql_literal(end)
        sql = f"""
        SELECT COUNT(*) AS points,
               MIN(value) AS min_value,
               MAX(value) AS max_value,
               AVG(value) AS avg_value
        FROM {table}
        WHERE "vcppsId" = '{safe_vcpps}'
          AND sensor = '{safe_signal}'
          AND time >= TIMESTAMP '{safe_start}'
          AND time <= TIMESTAMP '{safe_end}'
        """.strip()
        df, err = _query_influx_df(sql)
        result["table"] = table
    if err:
        result["detail"] = err
        return result
    if df is None or df.empty:
        result["detail"] = "ok"
        return result
    row = df.iloc[0]
    result["points"] = int(row.get("points") or 0)
    result["min"] = _round_stat(row.get("min_value"))
    result["max"] = _round_stat(row.get("max_value"))
    result["avg"] = _round_stat(row.get("avg_value"))
    result["detail"] = "ok"
    return result


def _candidate_lookbacks(requested_hours: int) -> list[int]:
    requested = max(1, int(requested_hours))
    candidates = [requested]
    for hours in (96, 72, 48, 24, 12, 6, 3, 1):
        if hours <= requested:
            candidates.append(hours)
    return list(dict.fromkeys(candidates))


def _count_vcpps_rows_in_window(
    *,
    backend: str,
    vcpps_id: str,
    tenant_hint: Optional[str],
    start_utc: str,
    end_utc: str,
) -> Tuple[Optional[int], Optional[str]]:
    """Count every sensor and actuator row for one plant in the form window."""
    if backend == "timescale":
        schema, how = resolve_timescale_schema(vcpps_id, tenant_hint)
        if not schema or not _SCHEMA_RE.match(schema):
            return None, f"Could not resolve Timescale schema ({how})"
        sql = f"""
        SELECT COUNT(*)::int AS row_count
        FROM {_quote_ident(schema)}.sensor_telemetry
        WHERE vcpps_id = %s
          AND time >= %s::timestamptz
          AND time <= %s::timestamptz
        """.strip()
        cache_key = authorized_cache_key(
            tenant_schema=schema,
            vcpps_id=vcpps_id,
            purpose="window_count",
            start_utc=start_utc,
            end_utc=end_utc,
        )
        cached = _authorized_read_cache.get(cache_key, _cache_ttl_seconds())
        if cached is not None:
            return int(cached), None
        df, err = _query_timescale_df(sql, (str(vcpps_id), start_utc, end_utc))
    else:
        safe_vcpps = _safe_sql_literal(vcpps_id)
        table = str(os.getenv("INFLUX_TELEMETRY_TABLE") or "iox.sensor").strip() or "iox.sensor"
        start = _safe_sql_literal(start_utc)
        end = _safe_sql_literal(end_utc)
        sql = f"""
        SELECT COUNT(*) AS row_count
        FROM {table}
        WHERE "vcppsId" = '{safe_vcpps}'
          AND time >= TIMESTAMP '{start}'
          AND time <= TIMESTAMP '{end}'
        """.strip()
        df, err = _query_influx_df(sql)
    if err:
        return None, err
    if df is None or df.empty:
        return 0, None
    count = int(df.iloc[0].get("row_count") or 0)
    if backend == "timescale":
        schema, _how = resolve_timescale_schema(vcpps_id, tenant_hint)
        if schema:
            _authorized_read_cache.put(
                authorized_cache_key(
                    tenant_schema=schema,
                    vcpps_id=vcpps_id,
                    purpose="window_count",
                    start_utc=start_utc,
                    end_utc=end_utc,
                ),
                count,
            )
    return count, None


def get_telemetry_window(
    vcpps_id: str,
    lookback_hours: int = 24,
    tenant_hint: Optional[str] = None,
    time_window_start_utc: Optional[str] = None,
    time_window_end_utc: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Returns min/max timestamps available for a vCPPS within a discovery lookback.
    """
    backend = telemetry_backend()
    if backend == "none":
        return {
            "source": "fallback",
            "vcppsId": vcpps_id,
            "available_start_utc": None,
            "available_end_utc": None,
            "row_count": 0,
            "detail": "Missing TIMESCALE_* or INFLUX_* configuration",
        }

    last_error = "No rows returned for telemetry window discovery query."
    resolved_lookback = int(lookback_hours)
    best: Optional[pd.DataFrame] = None

    for hours in _candidate_lookbacks(lookback_hours):
        if backend == "timescale":
            schema, how = resolve_timescale_schema(vcpps_id, tenant_hint)
            if not schema:
                last_error = f"Could not resolve Timescale schema ({how})"
                break
            sql = f"""
            SELECT MIN(time) AS min_time, MAX(time) AS max_time, COUNT(*)::int AS row_count
            FROM {_quote_ident(schema)}.sensor_telemetry
            WHERE vcpps_id = %s
              AND time >= now() - interval '{int(hours)} hours'
            """.strip()
            df, err = _query_timescale_df(sql, (str(vcpps_id),))
        else:
            safe_vcpps = _safe_sql_literal(vcpps_id)
            table = str(os.getenv("INFLUX_TELEMETRY_TABLE") or "iox.sensor").strip() or "iox.sensor"
            sql = f"""
            SELECT MIN(time) AS min_time, MAX(time) AS max_time, COUNT(*) AS row_count
            FROM {table}
            WHERE "vcppsId" = '{safe_vcpps}'
              AND time >= now() - interval '{int(hours)} hours'
            """.strip()
            df, err = _query_influx_df(sql)

        if err:
            last_error = err
            logger.warning("Telemetry window discovery failed for %s at %sh: %s", vcpps_id, hours, err)
            continue
        if df is not None and not df.empty and int(df.iloc[0].get("row_count") or 0) > 0:
            best = df
            resolved_lookback = hours
            break

    if best is None or best.empty:
        return {
            "source": "fallback",
            "vcppsId": vcpps_id,
            "available_start_utc": None,
            "available_end_utc": None,
            "row_count": 0,
            "detail": last_error,
        }

    row = best.iloc[0].to_dict()

    def _to_iso(value: Any) -> Optional[str]:
        if value is None or value == "":
            return None
        ts = pd.to_datetime(value, utc=True, errors="coerce")
        if pd.isna(ts):
            return None
        return ts.isoformat()

    discovered_count = int(row.get("row_count") or 0)
    source_label = "live_timescale" if backend == "timescale" else "live_influx"
    start = str(time_window_start_utc or "").strip()
    end = str(time_window_end_utc or "").strip()
    row_count = discovered_count
    detail = (
        f"ok (resolved discovery lookback={resolved_lookback}h)"
        if discovered_count > 0
        else f"No telemetry rows found in lookback window (resolved discovery lookback={resolved_lookback}h)."
    )
    if start and end:
        window_count, window_err = _count_vcpps_rows_in_window(
            backend=backend,
            vcpps_id=vcpps_id,
            tenant_hint=tenant_hint,
            start_utc=start,
            end_utc=end,
        )
        if window_err:
            row_count = 0
            detail = f"Selected window count failed: {window_err}"
        else:
            row_count = int(window_count or 0)
            detail = "ok (row_count is the selected window, sensors and actuators, whole plant)"
    return {
        "source": source_label,
        "vcppsId": vcpps_id,
        "available_start_utc": _to_iso(row.get("min_time")),
        "available_end_utc": _to_iso(row.get("max_time")),
        "row_count": row_count,
        "detail": detail,
    }


def query_available_skus(
    vcpps_id: str,
    tenant_hint: Optional[str] = None,
    *,
    lookback_hours: int = 168,
    limit: int = 64,
    time_window_start_utc: Optional[str] = None,
    time_window_end_utc: Optional[str] = None,
) -> List[str]:
    """SCL-07 / SCL-09: DISTINCT sku ids, not a raw-history pull."""
    if telemetry_backend() != "timescale":
        df, meta = query_sensor_telemetry(
            vcpps_id,
            tenant_hint=tenant_hint,
            lookback_hours=lookback_hours,
            time_window_start_utc=time_window_start_utc,
            time_window_end_utc=time_window_end_utc,
            signal_type="",
        )
        if df is None or df.empty or "activeSku" not in df.columns:
            logger.info("SKU discovery empty for %s: %s", vcpps_id, meta.get("detail"))
            return []
        values = (
            df["activeSku"]
            .dropna()
            .astype(str)
            .map(lambda item: item.strip())
            .loc[lambda series: series != ""]
            .drop_duplicates()
            .tolist()
        )
        return values[: max(1, int(limit))]

    schema, how = resolve_timescale_schema(vcpps_id, tenant_hint)
    if not schema or not _SCHEMA_RE.match(schema):
        logger.info("SKU discovery empty for %s: schema %s", vcpps_id, how)
        return []
    start = str(time_window_start_utc or "").strip()
    end = str(time_window_end_utc or "").strip()
    if start and end:
        time_sql = "time >= %s::timestamptz AND time <= %s::timestamptz"
        params: Tuple[Any, ...] = (str(vcpps_id), start, end)
    else:
        time_sql = f"time >= now() - interval '{int(lookback_hours)} hours'"
        params = (str(vcpps_id),)
    cache_key = authorized_cache_key(
        tenant_schema=schema,
        vcpps_id=vcpps_id,
        purpose="available_skus",
        start_utc=start or f"lookback:{lookback_hours}",
        end_utc=end or "now",
        extra=str(limit),
    )
    cached = _authorized_read_cache.get(cache_key, _cache_ttl_seconds())
    if isinstance(cached, list):
        return cached
    sql = f"""
    SELECT DISTINCT active_sku
    FROM {_quote_ident(schema)}.sensor_telemetry
    WHERE vcpps_id = %s
      AND {time_sql}
      AND active_sku IS NOT NULL
      AND btrim(active_sku::text) <> ''
    ORDER BY active_sku
    LIMIT {max(1, int(limit))}
    """.strip()
    df, err = _query_timescale_df(sql, params)
    if err or df is None or df.empty:
        logger.info("SKU discovery empty for %s: %s", vcpps_id, err or "no rows")
        return []
    column = "activeSku" if "activeSku" in df.columns else "active_sku"
    values = [str(item).strip() for item in df[column].tolist() if str(item).strip()]
    _authorized_read_cache.put(cache_key, values)
    return values


def _object_keys_expr(path: str) -> Dict[str, Any]:
    """Mongo expression: object keys, or [] when the field is missing or not an object."""
    return {
        "$cond": [
            {"$eq": [{"$type": path}, "object"]},
            {
                "$map": {
                    "input": {"$objectToArray": path},
                    "as": "kv",
                    "in": "$$kv.k",
                }
            },
            [],
        ]
    }


def list_vcpps_sku_ids(vcpps_id: str) -> List[str]:
    """SKU ids from the live vCPPS document. Returns key names only, not the plant tree."""
    from .vcpps_sku import merge_sku_ids

    safe_vcpps = str(vcpps_id or "").strip()
    if not safe_vcpps:
        return []

    client, err = _mongo_client()
    if client is None:
        logger.info("vCPPS SKU list skipped for %s: %s", safe_vcpps, err)
        return []

    pipeline = [
        {
            "$match": {
                "$or": [
                    {"payload.vcppsId": safe_vcpps},
                    {"payload.payload.vcppsId": safe_vcpps},
                    {"vcppsId": safe_vcpps},
                ]
            }
        },
        {"$limit": 1},
        {
            "$project": {
                "_id": 0,
                "dataProcessAreaKeys": _object_keys_expr("$payload.data.processAreas"),
                "rootProcessAreaKeys": _object_keys_expr("$payload.processAreas"),
                "skuProductionKeys": _object_keys_expr("$payload.skuProduction"),
                "nestedDataProcessAreaKeys": _object_keys_expr("$payload.payload.data.processAreas"),
                "nestedRootProcessAreaKeys": _object_keys_expr("$payload.payload.processAreas"),
                "nestedSkuProductionKeys": _object_keys_expr("$payload.payload.skuProduction"),
                "activeSku": {"$ifNull": ["$payload.activeSku", "$payload.payload.activeSku"]},
            }
        },
    ]

    try:
        db = _mongo_db(client)
        doc = next(db["vcpps"].aggregate(pipeline), None)
    except Exception as exc:
        logger.warning("vCPPS SKU list failed for %s: %s", safe_vcpps, exc)
        return []
    finally:
        try:
            client.close()
        except Exception:
            pass

    if not doc:
        logger.info("vCPPS SKU list found no document for %s", safe_vcpps)
        return []

    sku_ids = merge_sku_ids(
        doc.get("dataProcessAreaKeys") or [],
        doc.get("nestedDataProcessAreaKeys") or [],
        doc.get("rootProcessAreaKeys") or [],
        doc.get("nestedRootProcessAreaKeys") or [],
        doc.get("skuProductionKeys") or [],
        doc.get("nestedSkuProductionKeys") or [],
        active_sku=doc.get("activeSku"),
    )
    logger.info("vCPPS SKU list for %s: %s", safe_vcpps, sku_ids)
    return sku_ids


def load_vcpps_sku_production(vcpps_id: str) -> Dict[str, Any]:
    """``skuProduction`` from the live vCPPS document.

    Returns that object only. Does not load the plant tree.
    Prefers ``payload.skuProduction``, then ``payload.payload.skuProduction``.
    """
    safe_vcpps = str(vcpps_id or "").strip()
    if not safe_vcpps:
        return {}

    client, err = _mongo_client()
    if client is None:
        logger.info("vCPPS skuProduction skipped for %s: %s", safe_vcpps, err)
        return {}

    pipeline = [
        {
            "$match": {
                "$or": [
                    {"payload.vcppsId": safe_vcpps},
                    {"payload.payload.vcppsId": safe_vcpps},
                    {"vcppsId": safe_vcpps},
                ]
            }
        },
        {"$limit": 1},
        {
            "$project": {
                "_id": 0,
                "skuProduction": "$payload.skuProduction",
                "nestedSkuProduction": "$payload.payload.skuProduction",
            }
        },
    ]

    try:
        db = _mongo_db(client)
        doc = next(db["vcpps"].aggregate(pipeline), None)
    except Exception as exc:
        logger.warning("vCPPS skuProduction failed for %s: %s", safe_vcpps, exc)
        return {}
    finally:
        try:
            client.close()
        except Exception:
            pass

    if not doc:
        logger.info("vCPPS skuProduction found no document for %s", safe_vcpps)
        return {}

    production = doc.get("skuProduction")
    if not isinstance(production, dict) or not production:
        production = doc.get("nestedSkuProduction")
    if not isinstance(production, dict):
        return {}
    logger.info("vCPPS skuProduction for %s: %s", safe_vcpps, list(production.keys()))
    return production


def load_vcpps_states_window_throughput(
    vcpps_id: str,
    *,
    tenant_id: Optional[str] = None,
    start_ts: Any = None,
    end_ts: Any = None,
    window_seconds: float = 0.0,
    process_area_ids: Optional[List[str]] = None,
    machine_ids: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Read-only scoped MongoDB ``vcpps_states`` machine throughput for ``[start_ts, end_ts]``."""
    from .vcpps_sku import aggregate_vcpps_states_throughput

    safe_vcpps = str(vcpps_id or "").strip()
    safe_tenant = str(tenant_id or "").strip()
    if not safe_vcpps:
        return aggregate_vcpps_states_throughput(None, start_ts=start_ts, end_ts=end_ts, window_seconds=window_seconds)

    client, err = _mongo_client()
    if client is None:
        logger.info("vCPPS states throughput skipped for %s: %s", safe_vcpps, err)
        return aggregate_vcpps_states_throughput(None, start_ts=start_ts, end_ts=end_ts, window_seconds=window_seconds)

    try:
        db = _mongo_db(client)
        if safe_tenant:
            owner_doc = db["vcpps"].find_one(
                {
                    "$and": [
                        {
                            "$or": [
                                {"payload.vcppsId": safe_vcpps},
                                {"payload.payload.vcppsId": safe_vcpps},
                                {"vcppsId": safe_vcpps},
                                {"_id": safe_vcpps},
                            ]
                        },
                        {
                            "$or": [
                                {"payload.tenantId": safe_tenant},
                                {"payload.companyId": safe_tenant},
                                {"tenantId": safe_tenant},
                            ]
                        },
                    ]
                },
                {"_id": 1},
            )
            if not owner_doc:
                logger.info("vCPPS states throughput scope check found no match for tenant=%s vcpps=%s", safe_tenant, safe_vcpps)
                return aggregate_vcpps_states_throughput(None, start_ts=start_ts, end_ts=end_ts, window_seconds=window_seconds)

        states_doc = db["vcpps_states"].find_one(
            {"vcppsId": safe_vcpps},
            {"_id": 0, "vcppsId": 1, "lastUpdated": 1, "sensorStates": 1},
        )
    except Exception as exc:
        logger.warning("vCPPS states throughput query failed for %s: %s", safe_vcpps, exc)
        return aggregate_vcpps_states_throughput(None, start_ts=start_ts, end_ts=end_ts, window_seconds=window_seconds)
    finally:
        try:
            client.close()
        except Exception:
            pass

    return aggregate_vcpps_states_throughput(
        states_doc,
        start_ts=start_ts,
        end_ts=end_ts,
        window_seconds=window_seconds,
        process_area_ids=process_area_ids,
        machine_ids=machine_ids,
    )


def load_vcpps_process_area_payload(vcpps_id: str) -> Dict[str, Any]:
    """Process-area maps from the live vCPPS document, without the rest of the tree."""
    safe_vcpps = str(vcpps_id or "").strip()
    if not safe_vcpps:
        return {}
    client, err = _mongo_client()
    if client is None:
        logger.info("vCPPS process areas skipped for %s: %s", safe_vcpps, err)
        return {}
    pipeline = [
        {
            "$match": {
                "$or": [
                    {"payload.vcppsId": safe_vcpps},
                    {"payload.payload.vcppsId": safe_vcpps},
                    {"vcppsId": safe_vcpps},
                ]
            }
        },
        {"$limit": 1},
        {
            "$project": {
                "_id": 0,
                "dataProcessAreas": "$payload.data.processAreas",
                "rootProcessAreas": "$payload.processAreas",
                "nestedDataProcessAreas": "$payload.payload.data.processAreas",
                "nestedRootProcessAreas": "$payload.payload.processAreas",
            }
        },
    ]
    try:
        db = _mongo_db(client)
        doc = next(db["vcpps"].aggregate(pipeline), None)
    except Exception as exc:
        logger.warning("vCPPS process areas failed for %s: %s", safe_vcpps, exc)
        return {}
    finally:
        try:
            client.close()
        except Exception:
            pass
    if not isinstance(doc, dict):
        return {}
    data_areas = doc.get("dataProcessAreas")
    if not isinstance(data_areas, dict) or not data_areas:
        data_areas = doc.get("nestedDataProcessAreas")
    root_areas = doc.get("rootProcessAreas")
    if not isinstance(root_areas, dict) or not root_areas:
        root_areas = doc.get("nestedRootProcessAreas")
    payload: Dict[str, Any] = {}
    if isinstance(data_areas, dict) and data_areas:
        payload["data"] = {"processAreas": data_areas}
    if isinstance(root_areas, dict) and root_areas:
        payload["processAreas"] = root_areas
    return payload

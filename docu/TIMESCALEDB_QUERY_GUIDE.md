# Querying TimescaleDB by `vcppsId` (TAAIB-vCPPS)

## 1. Where It Is Already Implemented in the Repo
- **Intelligence Layer Python Adapter:** `backend/app/telemetry_adapter.py` (`resolve_timescale_schema`, `query_sensor_telemetry`, `query_sensor_telemetry_batched`, `get_telemetry_window`)
- **Dashboard Telemetry Console Service:** `dashboard/server/subscription/services/timescaleTenantService.js`

---

## 2. Local Development Connection Details (`.83` server — Read-Only)
For local development against the live TimescaleDB instance (temporary open access on port `6543` using the shared read-only role):
```env
TIMESCALE_HOST=45.17.104.83        # 'timescaledb' inside the server Docker network
TIMESCALE_PORT=6543                # 6543 external port (5432 inside Docker network)
TIMESCALE_DB=taaib_telemetry
TIMESCALE_USER=taaib_students_ro   # Read-only account (SELECT across all tenant schemas)
TIMESCALE_PASSWORD=<shared_separately>
```

---

## 3. Tenant Schema & Table Structure
Data is stored per tenant schema in `<schema>.sensor_telemetry` (for example `taaib_tenant_69e20223.sensor_telemetry`).
- The `taaib_students_ro` user has `pg_read_all_data` privileges (`SELECT` only across all `taaib_tenant_*` schemas and `public`).
- In Python (`backend/app/telemetry_adapter.py`), `resolve_timescale_schema(vcpps_id)` automatically resolves the schema name from `vcppsId`.

### Columns in `sensor_telemetry`:
- `time` (`TIMESTAMPTZ`) — UTC timestamp of the reading
- `vcpps_id` (`TEXT`) — simulation ID (e.g. `VCPPS-...`)
- `tenant_id` (`TEXT`), `user_id` (`TEXT`)
- `process_area_id` (`TEXT`) — e.g. `P1`, `P10`
- `machine_id` (`TEXT`), `machine_name` (`TEXT`) — e.g. `P10M1`
- `signal_type` (`TEXT`) — `'sensor'` or `'actuator'`
- `sensor_id` (`TEXT`) — filled when `signal_type = 'sensor'`
- `actuator_id` (`TEXT`) — filled when `signal_type = 'actuator'`
- `signal_value` (`DOUBLE PRECISION`) — numeric reading value
- `active_sku` (`TEXT`) — e.g. `SKU1`

---

## 4. Example SQL Queries by `vcpps_id`

### A. List all `vcpps_id` present in a tenant schema
```sql
SELECT vcpps_id, COUNT(*)::int AS row_count, MIN(time) AS first_time, MAX(time) AS last_time
FROM taaib_tenant_69e20223.sensor_telemetry
GROUP BY vcpps_id
ORDER BY last_time DESC;
```

### B. Latest 200 readings for a `vcpps_id` (same query as Telemetry Console tab)
```sql
SELECT
    time,
    vcpps_id,
    process_area_id,
    machine_id,
    machine_name,
    signal_type,
    signal_value,
    sensor_id,
    actuator_id,
    active_sku
FROM taaib_tenant_69e20223.sensor_telemetry
WHERE vcpps_id = 'VCPPS-a8a53246-4f42-4cfc-a2e2-8871a0a680b1-1776430329'
ORDER BY time DESC
LIMIT 200;
```

### C. Time-window query for a `vcpps_id`
```sql
SELECT
    time,
    process_area_id,
    machine_id,
    machine_name,
    sensor_id,
    actuator_id,
    signal_type,
    signal_value,
    active_sku
FROM taaib_tenant_69e20223.sensor_telemetry
WHERE vcpps_id = $1
  AND time >= $2::timestamptz
  AND time <= $3::timestamptz
ORDER BY time ASC;
```

---

## 5. Recommended: Use the Python Helper in `backend/app/telemetry_adapter.py`

In the Intelligence Layer, you do not need to write raw SQL or look up the tenant schema manually — `telemetry_adapter.py` already handles it by `vcpps_id`:

```python
from backend.app.telemetry_adapter import (
    get_telemetry_window,
    query_sensor_telemetry,
    query_sensor_telemetry_batched,
)

vcpps_id = "VCPPS-a8a53246-4f42-4cfc-a2e2-8871a0a680b1-1776430329"

# 1. Get available time range & row count
win = get_telemetry_window(vcpps_id, lookback_hours=24)

# 2. Fetch DataFrame (signal_type="" fetches both sensors and actuators)
df, meta = query_sensor_telemetry(
    vcpps_id,
    time_window_start_utc=win["available_start_utc"],
    time_window_end_utc=win["available_end_utc"],
    signal_type="",
)
```

"""Write 7 days of synthetic telemetry, in the sensor_telemetry columns of docu/TIMESCALEDB_QUERY_GUIDE.md, (one row per minute per signal) for the demo lines as SQL."""
import math, random, sys
from datetime import datetime, timedelta, timezone
random.seed(7)
SCHEMA = "taaib_tenant_0000000a"
signals = [("P1", "Rotary Rinser", "S1", None, "sensor", 0.5, 0.3), ("P1", "Rotary Rinser", None, "A1", "actuator", 5, 3),
           ("P2", "Linear Gravity Filler", "S2", None, "sensor", 50, 20), ("P2", "Linear Gravity Filler", None, "A2", "actuator", 5, 3),
           ("P3", "High-Torque Capper", "S3", None, "sensor", 5, 3), ("P3", "High-Torque Capper", None, "A3", "actuator", 8, 4)]
end = datetime.now(timezone.utc).replace(second=0, microsecond=0)
start = end - timedelta(days=7)
# The data keeps the same shape relative to "now" on every run (the shape it had at REF), so the saved run and the
# D source report the same thing whatever time refresh.sh is run. Without this the forecast trend changes with the clock.
REF = datetime(2026, 11, 12, 14, 28, tzinfo=timezone.utc)
out = sys.stdout
out.write(f"CREATE SCHEMA IF NOT EXISTS {SCHEMA};\nDROP TABLE IF EXISTS {SCHEMA}.sensor_telemetry;\n"
          f"CREATE TABLE {SCHEMA}.sensor_telemetry (time timestamptz NOT NULL, process_area_id text, machine_id text, machine_name text,"
          " sensor_id text, actuator_id text, signal_type text, signal_value double precision, active_sku text, user_id text, vcpps_id text, tenant_id text);\n"
          f"COPY {SCHEMA}.sensor_telemetry FROM stdin;\n")
for vcpps in ("line-01", "line-02"):
    t = start
    while t <= end:
        for pa, machine, sensor, actuator, kind, mid, amp in signals:
            shaped = t - end + REF
            v = mid + amp * math.sin(shaped.timestamp() / 3600) + random.gauss(0, amp * 0.1)
            sku = "SKU1" if (shaped.hour // 8) % 2 == 0 else "SKU2"
            out.write("\t".join([t.isoformat(), pa, f"{pa}M1", machine, sensor or "\\N", actuator or "\\N", kind, f"{v:.4f}", sku, "demo-operator", vcpps, "tenant-a"]) + "\n")
        t += timedelta(minutes=1)
out.write("\\.\n" f"CREATE INDEX ON {SCHEMA}.sensor_telemetry (vcpps_id, time);\n")

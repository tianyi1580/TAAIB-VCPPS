-- One-shot alignment for ALREADY-EXISTING timescaledb volumes.
--
-- docker-entrypoint-initdb.d (timescaledb/init/*.sql) runs ONLY on an empty
-- Postgres data volume. If the container was already started and the table
-- was created manually (or with an older init), run this file ONCE:
--
--   docker exec -i timescaledb psql -U taaib_admin -d taaib_telemetry \
--     < timescaledb/migrations/20260917_align_influx_columns.sql
--
-- Or from the Database VM repo root:
--   Get-Content timescaledb/migrations/20260917_align_influx_columns.sql |
--     docker exec -i timescaledb psql -U taaib_admin -d taaib_telemetry
--
-- Does NOT wipe data. Adds missing Influx-aligned columns.
-- signal_name (legacy) is KEPT for compat — identity now lives in
-- sensor_id / actuator_id; drop signal_name only after writers stop using it.

-- Core identity / value columns (may already exist from older CREATE TABLE)
ALTER TABLE sensor_telemetry ADD COLUMN IF NOT EXISTS tenant_id       TEXT;
ALTER TABLE sensor_telemetry ADD COLUMN IF NOT EXISTS vcpps_id        TEXT;
ALTER TABLE sensor_telemetry ADD COLUMN IF NOT EXISTS process_area_id TEXT;
ALTER TABLE sensor_telemetry ADD COLUMN IF NOT EXISTS machine_id      TEXT;
ALTER TABLE sensor_telemetry ADD COLUMN IF NOT EXISTS sensor_id       TEXT;
ALTER TABLE sensor_telemetry ADD COLUMN IF NOT EXISTS signal_value    DOUBLE PRECISION;
ALTER TABLE sensor_telemetry ADD COLUMN IF NOT EXISTS signal_type     TEXT;

-- New columns aligned with formatInflux tags/fields
ALTER TABLE sensor_telemetry ADD COLUMN IF NOT EXISTS user_id         TEXT;  -- tag userId
ALTER TABLE sensor_telemetry ADD COLUMN IF NOT EXISTS machine_name    TEXT;  -- field machineName
ALTER TABLE sensor_telemetry ADD COLUMN IF NOT EXISTS actuator_id     TEXT;  -- tag actuator
ALTER TABLE sensor_telemetry ADD COLUMN IF NOT EXISTS active_sku      TEXT;  -- field activeSku

-- Indexes (safe to re-run)
CREATE INDEX IF NOT EXISTS idx_sensor_telemetry_tenant_time
    ON sensor_telemetry (tenant_id, time DESC);

CREATE INDEX IF NOT EXISTS idx_sensor_telemetry_vcpps_time
    ON sensor_telemetry (vcpps_id, time DESC);

CREATE INDEX IF NOT EXISTS idx_sensor_telemetry_tenant_vcpps_time
    ON sensor_telemetry (tenant_id, vcpps_id, time DESC);

CREATE INDEX IF NOT EXISTS idx_sensor_telemetry_sensor_time
    ON sensor_telemetry (sensor_id, time DESC);

CREATE INDEX IF NOT EXISTS idx_sensor_telemetry_actuator_time
    ON sensor_telemetry (actuator_id, time DESC);

-- Optional later (NOT run here — keep legacy column until dual-write cutover):
--   ALTER TABLE sensor_telemetry DROP COLUMN IF EXISTS signal_name;
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'sensor_telemetry' AND column_name = 'signal_name'
    ) THEN
        EXECUTE $c$
            COMMENT ON COLUMN sensor_telemetry.signal_name IS
                'LEGACY — obsolete; use sensor_id / actuator_id. Kept for compat; drop after writers migrate.'
        $c$;
    END IF;
END $$;

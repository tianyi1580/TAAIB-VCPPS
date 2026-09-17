-- sensor_telemetry: dual-write target aligned with Node-RED formatInflux points
-- (format-outputs.js):
--   measurement: sensor | actuator  -> signal_type
--   tags:        vcppsId, userId, pa, machine, sensor|actuator
--   fields:      value, machineName, activeSku
--   tenant:      from context / influxDatabase  -> tenant_id
--
-- Runs ONLY on first empty Postgres volume via /docker-entrypoint-initdb.d.
-- Existing volumes are NOT re-initialized — run the one-shot migration instead:
--   docker exec -i timescaledb psql -U taaib_admin -d taaib_telemetry \
--     < timescaledb/migrations/20260917_align_influx_columns.sql

CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE IF NOT EXISTS sensor_telemetry (
    time              TIMESTAMPTZ       NOT NULL,
    tenant_id         TEXT              NOT NULL,
    vcpps_id          TEXT              NOT NULL,
    user_id           TEXT,
    process_area_id   TEXT,             -- tag pa
    machine_id        TEXT,             -- tag machine
    machine_name      TEXT,             -- field machineName
    sensor_id         TEXT,             -- tag sensor (NULL for actuators)
    actuator_id       TEXT,             -- tag actuator (NULL for sensors)
    signal_type       TEXT              NOT NULL,  -- 'sensor' | 'actuator' (measurement)
    signal_value      DOUBLE PRECISION  NOT NULL,  -- field value
    active_sku        TEXT              -- field activeSku
    -- Legacy note: older manual schemas may still have signal_name VARCHAR;
    -- that column is obsolete (identity lives in sensor_id / actuator_id).
);

SELECT create_hypertable(
    'sensor_telemetry',
    'time',
    if_not_exists => TRUE
);

-- Grafana / query paths: filter by tenant + vcpps, then time range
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

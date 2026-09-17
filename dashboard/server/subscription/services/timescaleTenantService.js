/**
 * Per-tenant TimescaleDB schema provisioning (parallel to Influx DB naming).
 *
 * Schema = same as Influx DB: taaib_tenant_{first 8 hex of tenantId}
 * Feature flag: enabled when TIMESCALE_HOST + TIMESCALE_PASSWORD are set.
 *
 * Phase 1: Grafana Postgres datasource uses TIMESCALE_USER / TIMESCALE_PASSWORD
 * (admin). Tenant login roles (USAGE-only on schema) are deferred.
 */

const { Client } = require('pg');
const { tenantIdShort, influxDbName } = require('./stampVcppsInfluxRouting');

/** Same naming as Influx database / Node-RED ensure-timescale-tenant-schema. */
function timescaleSchemaName(tenantId) {
  return influxDbName(tenantId);
}

function timescaleDatasourceUid(tenantId) {
  return `taaib_ts_${tenantIdShort(tenantId)}`;
}

function isTimescaleConfigured() {
  return !!(String(process.env.TIMESCALE_HOST || '').trim() && process.env.TIMESCALE_PASSWORD);
}

function resolveTimescaleAdminConfig() {
  return {
    host: String(process.env.TIMESCALE_HOST || '').trim(),
    port: Number(process.env.TIMESCALE_PORT || 6543),
    user: process.env.TIMESCALE_USER || 'taaib_admin',
    password: process.env.TIMESCALE_PASSWORD,
    database: process.env.TIMESCALE_DB || 'taaib_telemetry',
    ssl: false,
    connectionTimeoutMillis: 10000,
  };
}

/**
 * Host:port that Grafana uses to reach Timescale.
 * On Database VM compose network prefer GRAFANA_TENANT_TIMESCALE_URL=timescaledb:5432.
 * Cross-host default: TIMESCALE_HOST:TIMESCALE_PORT (e.g. 45.17.104.83:6543).
 */
function grafanaTenantTimescaleUrl() {
  if (process.env.GRAFANA_TENANT_TIMESCALE_URL) {
    return String(process.env.GRAFANA_TENANT_TIMESCALE_URL).trim();
  }
  const host = String(process.env.TIMESCALE_HOST || '45.17.104.83').trim();
  const port = process.env.TIMESCALE_PORT || 6543;
  return `${host}:${port}`;
}

function isSafeTenantSchema(schema) {
  return /^taaib_tenant_[a-fA-F0-9]{1,8}$/.test(String(schema || ''));
}

/**
 * Idempotent: CREATE SCHEMA + sensor_telemetry hypertable + indexes.
 * Soft-fails (never throws) when Timescale is down or not configured.
 */
async function ensureTenantTimescaleSchema(tenantId) {
  if (!isTimescaleConfigured()) {
    return { skipped: true, reason: 'timescale_not_configured' };
  }
  const schema = timescaleSchemaName(tenantId);
  if (!isSafeTenantSchema(schema)) {
    return { skipped: true, reason: 'invalid_schema_name', schema };
  }

  const cfg = resolveTimescaleAdminConfig();
  const client = new Client(cfg);
  const idx = schema;
  try {
    await client.connect();
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${schema}.sensor_telemetry (
        time              TIMESTAMPTZ       NOT NULL,
        tenant_id         TEXT              NOT NULL,
        vcpps_id          TEXT              NOT NULL,
        user_id           TEXT,
        process_area_id   TEXT,
        machine_id        TEXT,
        machine_name      TEXT,
        sensor_id         TEXT,
        actuator_id       TEXT,
        signal_type       TEXT              NOT NULL DEFAULT 'sensor',
        signal_value      DOUBLE PRECISION  NOT NULL,
        active_sku        TEXT,
        signal_name       TEXT
      )
    `);
    await client.query(
      `SELECT create_hypertable($1, 'time', if_not_exists => TRUE)`,
      [`${schema}.sensor_telemetry`]
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS ${idx}_tenant_time ON ${schema}.sensor_telemetry (tenant_id, time DESC)`
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS ${idx}_vcpps_time ON ${schema}.sensor_telemetry (vcpps_id, time DESC)`
    );
    await client.query(
      `CREATE INDEX IF NOT EXISTS ${idx}_tenant_vcpps_time ON ${schema}.sensor_telemetry (tenant_id, vcpps_id, time DESC)`
    );
    console.log(`[timescaleTenantService] schema ready schema=${schema} tenantId=${tenantId}`);
    return { schema, ensured: true };
  } catch (err) {
    console.warn('[timescaleTenantService] ensureTenantTimescaleSchema error (non-blocking):', err.message);
    return { skipped: true, schema, error: err.message };
  } finally {
    try {
      await client.end();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Example SQL for Grafana panels when searchPath is set to the tenant schema.
 * Without searchPath, qualify as `{schema}.sensor_telemetry`.
 */
function buildTimescaleSensorPanelSql() {
  return [
    'SELECT',
    '  time AS "time",',
    '  signal_value AS value,',
    "  COALESCE(sensor_id, actuator_id, 'unknown') AS metric",
    'FROM sensor_telemetry',
    "WHERE $__timeFilter(time) AND signal_type = 'sensor'",
    'ORDER BY 1',
  ].join('\n');
}

module.exports = {
  timescaleSchemaName,
  timescaleDatasourceUid,
  isTimescaleConfigured,
  resolveTimescaleAdminConfig,
  grafanaTenantTimescaleUrl,
  ensureTenantTimescaleSchema,
  buildTimescaleSensorPanelSql,
  tenantIdShort,
};

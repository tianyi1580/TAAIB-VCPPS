/**
 * Per-tenant TimescaleDB schema provisioning (parallel to Influx DB naming).
 *
 * Schema = same as Influx DB: taaib_tenant_{first 8 hex of tenantId}.
 * That prefix is the ObjectId timestamp second, not a per-user id. Users of one
 * company share the schema. Two tenants created in the same second collide;
 * provisioning of the later one stops instead of merging their data.
 *
 * Grafana logs in as taaib_ro_{8hex} (SELECT on that schema only).
 * Node-RED writes stay on TIMESCALE_USER (admin).
 */

const crypto = require('crypto');
const mongoose = require('mongoose');
const { Client } = require('pg');
const { tenantIdShort, influxDbName } = require('./stampVcppsInfluxRouting');
const configService = require('./configService');
const SubscriptionTenant = require('../models/SubscriptionTenant');

const TIMESCALE_DS_CONFIG_VERSION = 7;

/** Same naming as Influx database / Node-RED ensure-timescale-tenant-schema. */
function timescaleSchemaName(tenantId) {
  return influxDbName(tenantId);
}

function timescaleDatasourceUid(tenantId) {
  return `taaib_ts_${tenantIdShort(tenantId)}`;
}

/** Read-only Postgres login for Grafana. Same 8 hex as the schema. */
function timescaleRoleName(tenantId) {
  const short = tenantIdShort(tenantId).toLowerCase();
  return /^[a-f0-9]{8}$/.test(short) ? `taaib_ro_${short}` : null;
}

function timescaleRoleConfigKey(tenantId) {
  return `timescale_ro_password_${String(tenantId)}`;
}

/**
 * ObjectId window covering every id that shares this tenant's 8-hex prefix.
 * Returns null when the id is not a 24-hex ObjectId.
 */
function tenantPrefixBounds(tenantId) {
  const hex = String(tenantId || '').replace(/[^a-fA-F0-9]/g, '').toLowerCase();
  if (!/^[a-f0-9]{24}$/.test(hex)) return null;
  const short = hex.slice(0, 8);
  const seconds = Number.parseInt(short, 16);
  const next = (seconds + 1).toString(16).padStart(8, '0');
  if (next.length !== 8) return null;
  return {
    short,
    seconds,
    start: new mongoose.Types.ObjectId(short + '0000000000000000'),
    end: new mongoose.Types.ObjectId(next + '0000000000000000'),
  };
}

async function findTenantPrefixCollisions(tenantId) {
  const bounds = tenantPrefixBounds(tenantId);
  if (!bounds) return [];
  const self = new mongoose.Types.ObjectId(String(tenantId).replace(/[^a-fA-F0-9]/g, ''));
  const rows = await SubscriptionTenant.find({
    _id: { $gte: bounds.start, $lt: bounds.end, $ne: self },
  })
    .select('_id')
    .limit(5)
    .lean();
  return rows.map((row) => String(row._id));
}

async function execFormat(client, formatSql, params) {
  // format() is variadic "any". Untyped node-pg params fail with
  // "could not determine data type of parameter $2", so CREATE ROLE never runs.
  const placeholders = params.map((_, index) => `$${index + 2}::text`).join(', ');
  const built = await client.query(
    `SELECT format($1::text, ${placeholders}) AS stmt`,
    [formatSql, ...params]
  );
  await client.query(built.rows[0].stmt);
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

  let collisions = [];
  try {
    collisions = await findTenantPrefixCollisions(tenantId);
  } catch (err) {
    return { skipped: true, schema, reason: 'prefix_check_failed', error: err.message };
  }
  if (collisions.length) {
    console.warn(
      `[timescaleTenantService] prefix collision schema=${schema} tenantId=${tenantId} others=${collisions.join(',')}`
    );
    return { skipped: true, schema, reason: 'tenant_id_prefix_collision', collisions };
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
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${schema}.vcpps_labels (
        vcpps_id      TEXT PRIMARY KEY,
        display_name  TEXT NOT NULL,
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const roleResult = await ensureTenantReadRole(client, tenantId, schema);
    if (roleResult.error || !roleResult.role || !roleResult.password) {
      return {
        skipped: true,
        schema,
        reason: roleResult.reason || 'read_role_failed',
        error: roleResult.error,
      };
    }
    console.log(`[timescaleTenantService] schema ready schema=${schema} role=${roleResult.role} tenantId=${tenantId}`);
    return {
      schema,
      ensured: true,
      readRole: roleResult.role,
      readPassword: roleResult.password,
      readRoleConfigKey: roleResult.configKey,
    };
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
 * Idempotent LOGIN role with SELECT on the tenant schema only.
 * Password is stored encrypted in PlatformConfiguration, never on the provisioning doc.
 */
async function ensureTenantReadRole(client, tenantId, schema) {
  const role = timescaleRoleName(tenantId);
  const configKey = timescaleRoleConfigKey(tenantId);
  if (!role || !/^taaib_ro_[a-f0-9]{8}$/.test(role)) {
    return { reason: 'invalid_role_name', configKey };
  }

  let password = await configService.getConfig(configKey);
  if (!password) {
    password = crypto.randomBytes(24).toString('base64url');
    await configService.setConfig(configKey, password, {
      adminEmail: 'system:grafana-worker',
      description: `Timescale read-only password for ${role}`,
      isSensitive: true,
    });
  }

  // Config is the password Postgres must accept. A parallel create can store one
  // secret and leave another on the role; always write the stored secret back.
  const existing = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
  if (!existing.rowCount) {
    try {
      await execFormat(
        client,
        'CREATE ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT',
        [role, password]
      );
    } catch (err) {
      if (err.code !== '42710') throw err;
      await execFormat(client, 'ALTER ROLE %I WITH LOGIN PASSWORD %L', [role, password]);
    }
  } else {
    await execFormat(client, 'ALTER ROLE %I WITH LOGIN PASSWORD %L', [role, password]);
  }

  await execFormat(client, 'GRANT USAGE ON SCHEMA %I TO %I', [schema, role]);
  await execFormat(client, 'GRANT SELECT ON ALL TABLES IN SCHEMA %I TO %I', [schema, role]);
  await execFormat(
    client,
    'ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT ON TABLES TO %I',
    [schema, role]
  );
  // public stays on the path so Grafana's time_bucket() stays visible.
  await execFormat(client, 'ALTER ROLE %I SET search_path TO %I, public', [role, schema]);
  return { role, password, configKey };
}

function assertConsoleSchema(sql, schema) {
  const expected = String(schema || '').toLowerCase();
  const mentioned = String(sql || '').match(/taaib_tenant_[a-f0-9]+/ig) || [];
  for (const name of mentioned) {
    if (name.toLowerCase() !== expected) return { ok: false, reason: 'foreign_schema' };
  }
  if (/\b(public|pg_catalog|information_schema)\s*\./i.test(sql)) {
    return { ok: false, reason: 'foreign_schema' };
  }
  return { ok: true };
}

function assertConsoleSelect(sql) {
  const text = String(sql || '').trim().replace(/;+\s*$/, '');
  if (!text) return { ok: false, reason: 'empty_sql' };
  if (text.includes(';')) return { ok: false, reason: 'single_statement_only' };
  if (!/^\s*(select|with)\b/i.test(text)) return { ok: false, reason: 'select_only' };
  if (/(--|\/\*|\b(insert|update|delete|drop|alter|create|grant|revoke|copy|truncate|call|do|set|reset|into)\b)/i.test(text)) {
    return { ok: false, reason: 'select_only' };
  }
  return { ok: true, sql: text };
}

async function openTenantReadClient(tenantId) {
  if (!isTimescaleConfigured()) return { skipped: true, reason: 'timescale_not_configured' };
  const role = timescaleRoleName(tenantId);
  const password = role ? await configService.getConfig(timescaleRoleConfigKey(tenantId)) : null;
  if (!role || !password) return { skipped: true, reason: 'role_not_ready', role };
  const admin = resolveTimescaleAdminConfig();
  const client = new Client({
    host: admin.host,
    port: admin.port,
    user: role,
    password,
    database: admin.database,
    ssl: false,
    connectionTimeoutMillis: 10000,
  });
  try {
    await client.connect();
    return { client, role };
  } catch (err) {
    try {
      await client.end();
    } catch {
      /* ignore */
    }
    return {
      skipped: true,
      reason: 'query_failed',
      error: err.message,
      role,
      authFailed: /password authentication failed/i.test(err.message),
    };
  }
}

async function withTenantReadClient(tenantId, fn) {
  let opened = await openTenantReadClient(tenantId);
  if (opened.authFailed) {
    await ensureTenantTimescaleSchema(tenantId);
    opened = await openTenantReadClient(tenantId);
  }
  if (!opened.client) {
    return { skipped: true, reason: opened.reason || 'query_failed', error: opened.error, role: opened.role };
  }
  try {
    await opened.client.query('SET statement_timeout = 8000');
    return await fn(opened.client, opened.role);
  } catch (err) {
    return { skipped: true, reason: 'query_failed', error: err.message, role: opened.role };
  } finally {
    try {
      await opened.client.end();
    } catch {
      /* ignore */
    }
  }
}

async function listTenantConsoleTables(tenantId) {
  const schema = timescaleSchemaName(tenantId);
  if (!isSafeTenantSchema(schema)) {
    return { skipped: true, reason: 'invalid_schema_name', schema };
  }
  return withTenantReadClient(tenantId, async (client, role) => {
    const result = await client.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = $1
       ORDER BY 1`,
      [schema]
    );
    const tables = result.rows.map((row) => row.table_name);
    let simulations = [];
    if (tables.includes('sensor_telemetry')) {
      const listed = await client.query(
        `SELECT vcpps_id, count(*)::int AS row_count, max(time) AS last_time
         FROM ${schema}.sensor_telemetry
         GROUP BY vcpps_id
         ORDER BY max(time) DESC NULLS LAST
         LIMIT 100`
      );
      simulations = listed.rows.map((row) => ({
        vcppsId: row.vcpps_id,
        rowCount: row.row_count,
        lastTime: row.last_time,
      }));
    }
    return {
      schema,
      role,
      tables,
      simulations,
    };
  });
}

function isSafeVcppsId(value) {
  return /^[\w.:-]{1,200}$/.test(String(value || ''));
}

async function queryTenantConsole(tenantId, sql, vcppsId) {
  const checked = assertConsoleSelect(sql);
  if (!checked.ok) return { skipped: true, reason: checked.reason };
  const schema = timescaleSchemaName(tenantId);
  const scoped = assertConsoleSchema(checked.sql, schema);
  if (!scoped.ok) return { skipped: true, reason: scoped.reason };
  const selectedVcpps = String(vcppsId || '').trim();
  if (selectedVcpps && !isSafeVcppsId(selectedVcpps)) {
    return { skipped: true, reason: 'invalid_vcpps' };
  }
  if (selectedVcpps && /^\s*with\b/i.test(checked.sql)) {
    return { skipped: true, reason: 'vcpps_filter_select_only' };
  }
  const inner = selectedVcpps
    ? `SELECT * FROM (\n${checked.sql}\n) AS tenant_console_q\nWHERE vcpps_id = $1\nLIMIT 200`
    : (/\blimit\s+\d+\s*$/i.test(checked.sql)
      ? checked.sql
      : /^\s*with\b/i.test(checked.sql)
        ? `${checked.sql}\nLIMIT 200`
        : `SELECT * FROM (\n${checked.sql}\n) AS tenant_console_q\nLIMIT 200`);
  return withTenantReadClient(tenantId, async (client, role) => {
    const result = selectedVcpps
      ? await client.query(inner, [selectedVcpps])
      : await client.query(inner);
    return {
      schema,
      role,
      vcppsId: selectedVcpps || null,
      fields: result.fields.map((field) => field.name),
      rows: result.rows,
      rowCount: result.rowCount,
    };
  });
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

/**
 * Drop this tenant's schema and read role.
 * Refuses when another tenant shares the 8-hex prefix (same schema name).
 */
async function dropTenantTimescale(tenantId) {
  if (!isTimescaleConfigured()) {
    return { skipped: true, reason: 'timescale_not_configured' };
  }
  const schema = timescaleSchemaName(tenantId);
  const role = timescaleRoleName(tenantId);
  if (!isSafeTenantSchema(schema) || !role) {
    return { skipped: true, reason: 'invalid_schema_name', schema };
  }
  const collisions = await findTenantPrefixCollisions(tenantId);
  if (collisions.length) {
    return { skipped: true, schema, role, reason: 'tenant_id_prefix_collision', collisions };
  }

  const cfg = resolveTimescaleAdminConfig();
  const client = new Client(cfg);
  try {
    await client.connect();
    await execFormat(client, 'DROP SCHEMA IF EXISTS %I CASCADE', [schema]);
    const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1::text', [role]);
    if (exists.rowCount) {
      await execFormat(client, 'REASSIGN OWNED BY %I TO %I', [role, cfg.user]);
      await execFormat(client, 'DROP OWNED BY %I', [role]);
      await execFormat(client, 'DROP ROLE IF EXISTS %I', [role]);
    }
    await configService.deleteConfig(timescaleRoleConfigKey(tenantId));
    console.log(`[timescaleTenantService] dropped schema=${schema} role=${role} tenantId=${tenantId}`);
    return { schema, role, dropped: true };
  } catch (err) {
    console.warn('[timescaleTenantService] dropTenantTimescale error (non-blocking):', err.message);
    return { skipped: true, schema, role, error: err.message };
  } finally {
    try {
      await client.end();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Cheap, read-only check: tenant schema and RO role exist, and the stored
 * PlatformConfiguration password can authenticate. Does not create or alter.
 */
async function verifyTenantTimescaleAccess(tenantId) {
  if (!isTimescaleConfigured()) {
    return { ok: false, reason: 'timescale_not_configured' };
  }
  const schema = timescaleSchemaName(tenantId);
  const role = timescaleRoleName(tenantId);
  if (!isSafeTenantSchema(schema) || !role) {
    return { ok: false, reason: 'invalid_schema_or_role', schema };
  }

  const cfg = resolveTimescaleAdminConfig();
  const admin = new Client(cfg);
  try {
    await admin.connect();
    const found = await admin.query(
      `SELECT
         EXISTS(SELECT 1 FROM pg_namespace WHERE nspname = $1) AS schema_ok,
         EXISTS(SELECT 1 FROM pg_roles WHERE rolname = $2) AS role_ok`,
      [schema, role]
    );
    if (!found.rows[0]?.schema_ok) return { ok: false, reason: 'schema_missing', schema, role };
    if (!found.rows[0]?.role_ok) return { ok: false, reason: 'role_missing', schema, role };
  } catch (err) {
    return { ok: false, reason: 'admin_check_failed', error: err.message, schema, role };
  } finally {
    try {
      await admin.end();
    } catch {
      /* ignore */
    }
  }

  const opened = await openTenantReadClient(tenantId);
  if (opened.client) {
    try {
      await opened.client.end();
    } catch {
      /* ignore */
    }
    return { ok: true, schema, role };
  }
  return {
    ok: false,
    reason: opened.authFailed ? 'auth_failed' : (opened.reason || 'query_failed'),
    error: opened.error,
    schema,
    role,
  };
}

/**
 * Upsert friendly vCPPS names into tenant schema so Grafana variables can
 * show __text (name) / __value (vcpps_id). Source of truth: Mongo Vcpps.
 */
async function syncVcppsLabels(schema, labels = [], tenantId = null) {
  const name = String(schema || '');
  if (!/^taaib_tenant_[a-fA-F0-9]{1,8}$/.test(name)) {
    return { skipped: true, reason: 'invalid_schema' };
  }
  if (!isTimescaleConfigured()) {
    return { skipped: true, reason: 'timescale_not_configured' };
  }
  const rows = (labels || [])
    .map((row) => ({
      vcppsId: String(row.vcppsId || '').trim(),
      displayName: String(row.displayName || '').trim(),
    }))
    .filter((row) => row.vcppsId && row.displayName);
  if (!rows.length) return { schema: name, upserted: 0 };

  const cfg = resolveTimescaleAdminConfig();
  const client = new Client(cfg);
  const upsertLabels = async () => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${name}.vcpps_labels (
        vcpps_id      TEXT PRIMARY KEY,
        display_name  TEXT NOT NULL,
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    let upserted = 0;
    for (const row of rows) {
      await client.query(
        `INSERT INTO ${name}.vcpps_labels (vcpps_id, display_name, updated_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (vcpps_id) DO UPDATE
           SET display_name = EXCLUDED.display_name,
               updated_at = NOW()`,
        [row.vcppsId, row.displayName],
      );
      upserted += 1;
    }
    const short = name.replace(/^taaib_tenant_/i, '').toLowerCase();
    const role = /^[a-f0-9]{1,8}$/.test(short) ? `taaib_ro_${short}` : timescaleRoleName(tenantId);
    if (role) {
      try {
        await execFormat(client, 'GRANT SELECT ON ALL TABLES IN SCHEMA %I TO %I', [name, role]);
      } catch (grantErr) {
        console.warn('[timescaleTenantService] vcpps_labels grant failed:', grantErr.message);
      }
    }
    return upserted;
  };
  try {
    await client.connect();
    let upserted;
    try {
      upserted = await upsertLabels();
    } catch (err) {
      const missingSchema =
        err.code === '3F000' || /schema ".*" does not exist/i.test(err.message);
      if (!missingSchema || !tenantId) throw err;
      const ensured = await ensureTenantTimescaleSchema(tenantId);
      if (!ensured?.ensured) throw err;
      upserted = await upsertLabels();
    }
    return { schema: name, upserted };
  } catch (err) {
    console.warn('[timescaleTenantService] syncVcppsLabels failed:', err.message);
    return { skipped: true, schema: name, error: err.message };
  } finally {
    try {
      await client.end();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Load Mongo vCPPS for a company and sync display labels into Timescale.
 */
async function syncVcppsLabelsForCompany(schema, companyId, tenantId = null) {
  const companyKey = String(companyId || '').trim();
  if (!companyKey) return { skipped: true, reason: 'no_company' };
  let Vcpps;
  try {
    Vcpps = require('../../models/Vcpps');
  } catch (err) {
    return { skipped: true, reason: 'vcpps_model', error: err.message };
  }
  const docs = await Vcpps.find({
    $or: [
      { 'payload.companyId': companyKey },
      { 'payload.companyID': companyKey },
    ],
  })
    .select('payload.vcppsId payload.userFriendlyName payload.simulationName')
    .lean();
  const labels = docs
    .map((doc) => {
      const p = doc?.payload || {};
      const vcppsId = String(p.vcppsId || '').trim();
      const displayName = String(p.userFriendlyName || p.simulationName || '').trim();
      return vcppsId && displayName ? { vcppsId, displayName } : null;
    })
    .filter(Boolean);
  return syncVcppsLabels(schema, labels, tenantId);
}

module.exports = {
  TIMESCALE_DS_CONFIG_VERSION,
  timescaleSchemaName,
  timescaleDatasourceUid,
  timescaleRoleName,
  timescaleRoleConfigKey,
  tenantPrefixBounds,
  isTimescaleConfigured,
  resolveTimescaleAdminConfig,
  grafanaTenantTimescaleUrl,
  ensureTenantTimescaleSchema,
  dropTenantTimescale,
  listTenantConsoleTables,
  queryTenantConsole,
  assertConsoleSelect,
  assertConsoleSchema,
  buildTimescaleSensorPanelSql,
  tenantIdShort,
  syncVcppsLabels,
  syncVcppsLabelsForCompany,
  verifyTenantTimescaleAccess,
};

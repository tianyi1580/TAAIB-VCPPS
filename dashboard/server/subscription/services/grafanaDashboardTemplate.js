/**
 * Managed tenant Overview dashboard.
 * Primary panels: InfluxQL (existing).
 * Optional Timescale panel when timescaleDatasourceUid is provided
 * (searchPath on the Postgres DS should include the tenant schema).
 */

const DASHBOARD_TEMPLATE_VERSION = 3;

function influxDs(uid) {
  return { type: 'influxdb', uid };
}

function postgresDs(uid) {
  return { type: 'postgres', uid };
}

function queryVariable({ name, label, query, datasourceUid, includeAll = true, multi = false }) {
  return {
    name,
    label,
    type: 'query',
    datasource: influxDs(datasourceUid),
    definition: query,
    query,
    refresh: 2,
    includeAll,
    multi,
    allValue: '.*',
    current: {},
    options: [],
    hide: 0,
    skipUrlSync: false,
    sort: 1,
  };
}

function timeseriesPanel({ id, title, gridPos, datasourceUid, query, refId }) {
  return {
    id,
    type: 'timeseries',
    title,
    datasource: influxDs(datasourceUid),
    gridPos,
    fieldConfig: {
      defaults: { custom: { drawStyle: 'line', spanNulls: false } },
      overrides: [],
    },
    options: {
      legend: { displayMode: 'list', placement: 'bottom', showLegend: true },
      tooltip: { mode: 'multi' },
    },
    targets: [
      {
        refId,
        datasource: influxDs(datasourceUid),
        query,
        rawQuery: true,
        resultFormat: 'time_series',
      },
    ],
  };
}

/**
 * Minimal Timescale SQL panel. Relies on datasource jsonData.searchPath
 * so sensor_telemetry resolves inside taaib_tenant_XXXX.
 * If searchPath is missing, change FROM to taaib_tenant_XXXX.sensor_telemetry.
 */
function timescaleTimeseriesPanel({ id, title, gridPos, timescaleDatasourceUid, refId }) {
  const rawSql = [
    'SELECT',
    '  time AS "time",',
    '  signal_value AS value,',
    "  COALESCE(sensor_id, actuator_id, 'unknown') AS metric",
    'FROM sensor_telemetry',
    "WHERE $__timeFilter(time) AND signal_type = 'sensor'",
    'ORDER BY 1',
  ].join('\n');

  return {
    id,
    type: 'timeseries',
    title,
    datasource: postgresDs(timescaleDatasourceUid),
    gridPos,
    fieldConfig: {
      defaults: { custom: { drawStyle: 'line', spanNulls: false } },
      overrides: [],
    },
    options: {
      legend: { displayMode: 'list', placement: 'bottom', showLegend: true },
      tooltip: { mode: 'multi' },
    },
    targets: [
      {
        refId,
        datasource: postgresDs(timescaleDatasourceUid),
        format: 'time_series',
        rawQuery: true,
        rawSql,
        editorMode: 'code',
      },
    ],
  };
}

/**
 * Full Grafana dashboard JSON body (without id/uid - caller sets those).
 */
function buildTenantOverviewDashboard({ title, datasourceUid, timescaleDatasourceUid = null, timescaleSchema = null }) {
  const templating = datasourceUid
    ? {
        list: [
          queryVariable({
            name: 'vcpps',
            label: 'vCPPS',
            datasourceUid,
            includeAll: false,
            query: 'SHOW TAG VALUES FROM "sensor" WITH KEY = "vcppsId"',
          }),
          queryVariable({
            name: 'pa',
            label: 'Process area',
            datasourceUid,
            query: 'SHOW TAG VALUES FROM "sensor" WITH KEY = "pa" WHERE "vcppsId" =~ /^$vcpps$/',
          }),
          queryVariable({
            name: 'sensor',
            label: 'Sensor',
            datasourceUid,
            query:
              'SHOW TAG VALUES FROM "sensor" WITH KEY = "sensor" WHERE "vcppsId" =~ /^$vcpps$/ AND "pa" =~ /^$pa$/',
          }),
          queryVariable({
            name: 'actuator',
            label: 'Actuator',
            datasourceUid,
            query:
              'SHOW TAG VALUES FROM "actuator" WITH KEY = "actuator" WHERE "vcppsId" =~ /^$vcpps$/ AND "pa" =~ /^$pa$/',
          }),
        ],
      }
    : { list: [] };

  const panels = datasourceUid
    ? [
        timeseriesPanel({
          id: 1,
          title: 'Sensors',
          gridPos: { h: 10, w: 24, x: 0, y: 0 },
          datasourceUid,
          refId: 'A',
          query:
            'SELECT mean("value") FROM "sensor" WHERE "vcppsId" =~ /^$vcpps$/ AND "pa" =~ /^$pa$/ AND "sensor" =~ /^$sensor$/ AND $timeFilter GROUP BY time($__interval), "pa", "machine", "sensor" fill(null)',
        }),
        timeseriesPanel({
          id: 2,
          title: 'Actuators',
          gridPos: { h: 10, w: 24, x: 0, y: 10 },
          datasourceUid,
          refId: 'B',
          query:
            'SELECT mean("value") FROM "actuator" WHERE "vcppsId" =~ /^$vcpps$/ AND "pa" =~ /^$pa$/ AND "actuator" =~ /^$actuator$/ AND $timeFilter GROUP BY time($__interval), "pa", "machine", "actuator" fill(null)',
        }),
      ]
    : [];

  if (timescaleDatasourceUid) {
    panels.push(
      timescaleTimeseriesPanel({
        id: 3,
        title: timescaleSchema
          ? `Sensors (Timescale / ${timescaleSchema})`
          : 'Sensors (Timescale)',
        gridPos: { h: 10, w: 24, x: 0, y: 20 },
        timescaleDatasourceUid,
        refId: 'C',
      })
    );
  }

  return {
    title,
    tags: ['vcpps', 'tenant', 'taaib-managed', `template:v${DASHBOARD_TEMPLATE_VERSION}`],
    timezone: 'browser',
    schemaVersion: 38,
    version: 0,
    refresh: '30s',
    description:
      'TAAIB managed telemetry. Influx panels use vCPPS selectors. Optional Timescale panel uses tenant schema search_path.',
    templating,
    panels,
    time: { from: 'now-1h', to: 'now' },
  };
}

module.exports = {
  DASHBOARD_TEMPLATE_VERSION,
  buildTenantOverviewDashboard,
};

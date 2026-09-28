/**
 * Managed tenant Overview dashboard.
 * When a Timescale datasource uid is present, Sensors / Actuators and the
 * vCPPS selectors query that Postgres datasource (searchPath = tenant schema).
 * Influx panels remain only as a fallback when Timescale was not provisioned.
 * The Influx datasource itself stays in the org either way.
 */

const DASHBOARD_TEMPLATE_VERSION = 8;

function influxDs(uid) {
  return { type: 'influxdb', uid };
}

function postgresDs(uid) {
  return { type: 'postgres', uid };
}

function queryVariable({ name, label, query, datasource, includeAll = true, multi = false, allValue = '.*' }) {
  return {
    name,
    label,
    type: 'query',
    datasource,
    definition: query,
    query,
    refresh: 2,
    includeAll,
    multi,
    allValue,
    current: {},
    options: [],
    hide: 0,
    skipUrlSync: false,
    sort: 1,
  };
}

function timeseriesPanel({ id, title, gridPos, datasource, target }) {
  return {
    id,
    type: 'timeseries',
    title,
    description: datasource.type === 'postgres' ? 'Timescale' : 'Influx',
    datasource,
    gridPos,
    fieldConfig: {
      defaults: { custom: { drawStyle: 'line', spanNulls: false } },
      overrides: [],
    },
    options: {
      legend: { displayMode: 'list', placement: 'bottom', showLegend: true },
      tooltip: { mode: 'multi' },
    },
    targets: [{ refId: target.refId, datasource, ...target }],
  };
}

/**
 * Grafana 12 does not apply a connection search_path, so queries must use
 * schema.table. Schema names are taaib_tenant_{8 hex} only.
 */
function tenantTelemetryTable(schema) {
  const name = String(schema || '');
  if (!/^taaib_tenant_[a-fA-F0-9]{1,8}$/.test(name)) return 'sensor_telemetry';
  return `${name}.sensor_telemetry`;
}

function tenantLabelsTable(schema) {
  const name = String(schema || '');
  if (!/^taaib_tenant_[a-fA-F0-9]{1,8}$/.test(name)) return 'vcpps_labels';
  return `${name}.vcpps_labels`;
}

/**
 * Pick by friendly name OR by raw id (leave the other on All).
 * Do not use '%' as allValue — Grafana forwards it and Postgres errors.
 */
function timescaleVcppsFilterSql() {
  return [
    "  AND ('${vcpps_name}' = '__all__' OR vcpps_id = ${vcpps_name:sqlstring})",
    "  AND ('${vcpps_id}' = '__all__' OR vcpps_id = ${vcpps_id:sqlstring})",
  ].join('\n');
}

/**
 * allValue '__all__' so the dropdown label stays "All".
 */
function timescaleVariableList(timescaleDatasourceUid, schema) {
  const datasource = postgresDs(timescaleDatasourceUid);
  const table = tenantTelemetryTable(schema);
  const labelsTable = tenantLabelsTable(schema);
  const vcppsFilter = timescaleVcppsFilterSql();
  return [
    queryVariable({
      name: 'vcpps_name',
      label: 'vCPPS name',
      datasource,
      allValue: '__all__',
      query: [
        'SELECT DISTINCT',
        '  l.display_name AS __text,',
        '  l.vcpps_id AS __value',
        'FROM ' + labelsTable + ' l',
        'INNER JOIN ' + table + ' t ON t.vcpps_id = l.vcpps_id',
        "WHERE l.display_name IS NOT NULL AND l.display_name <> ''",
        'ORDER BY 1',
      ].join('\n'),
    }),
    queryVariable({
      name: 'vcpps_id',
      label: 'vCPPS id',
      datasource,
      allValue: '__all__',
      query: [
        'SELECT DISTINCT vcpps_id AS __text, vcpps_id AS __value',
        'FROM ' + table,
        'WHERE vcpps_id IS NOT NULL',
        'ORDER BY 1',
      ].join('\n'),
    }),
    queryVariable({
      name: 'pa',
      label: 'Process area',
      datasource,
      allValue: '__all__',
      query: [
        'SELECT DISTINCT process_area_id',
        'FROM ' + table,
        'WHERE process_area_id IS NOT NULL',
        vcppsFilter,
        'ORDER BY 1',
      ].join('\n'),
    }),
    queryVariable({
      name: 'sensor',
      label: 'Sensor',
      datasource,
      allValue: '__all__',
      query: [
        'SELECT DISTINCT sensor_id',
        'FROM ' + table,
        "WHERE signal_type = 'sensor'",
        '  AND sensor_id IS NOT NULL',
        vcppsFilter,
        "  AND ('${pa}' = '__all__' OR process_area_id = '${pa}')",
        'ORDER BY 1',
      ].join('\n'),
    }),
    queryVariable({
      name: 'actuator',
      label: 'Actuator',
      datasource,
      allValue: '__all__',
      query: [
        'SELECT DISTINCT actuator_id',
        'FROM ' + table,
        "WHERE signal_type = 'actuator'",
        '  AND actuator_id IS NOT NULL',
        vcppsFilter,
        "  AND ('${pa}' = '__all__' OR process_area_id = '${pa}')",
        'ORDER BY 1',
      ].join('\n'),
    }),
  ];
}

function timescaleSensorSql(schema) {
  const table = tenantTelemetryTable(schema);
  return [
    'SELECT',
    '  $__timeGroupAlias(time, $__interval),',
    "  'pa: ' || COALESCE(process_area_id, '-') || ', machine: ' || COALESCE(machine_id, '-') || ', sensor: ' || COALESCE(sensor_id, '-') AS metric,",
    '  AVG(signal_value) AS value',
    'FROM ' + table,
    'WHERE $__timeFilter(time)',
    "  AND signal_type = 'sensor'",
    timescaleVcppsFilterSql(),
    "  AND ('${pa}' = '__all__' OR process_area_id = '${pa}')",
    "  AND ('${sensor}' = '__all__' OR sensor_id = '${sensor}')",
    'GROUP BY 1, process_area_id, machine_id, sensor_id',
    'ORDER BY 1',
  ].join('\n');
}

function timescaleActuatorSql(schema) {
  const table = tenantTelemetryTable(schema);
  return [
    'SELECT',
    '  $__timeGroupAlias(time, $__interval),',
    "  'pa: ' || COALESCE(process_area_id, '-') || ', machine: ' || COALESCE(machine_id, '-') || ', actuator: ' || COALESCE(actuator_id, '-') AS metric,",
    '  AVG(signal_value) AS value',
    'FROM ' + table,
    'WHERE $__timeFilter(time)',
    "  AND signal_type = 'actuator'",
    timescaleVcppsFilterSql(),
    "  AND ('${pa}' = '__all__' OR process_area_id = '${pa}')",
    "  AND ('${actuator}' = '__all__' OR actuator_id = '${actuator}')",
    'GROUP BY 1, process_area_id, machine_id, actuator_id',
    'ORDER BY 1',
  ].join('\n');
}

function influxVariableList(datasourceUid) {
  const datasource = influxDs(datasourceUid);
  return [
    queryVariable({
      name: 'vcpps',
      label: 'vCPPS',
      datasource,
      includeAll: false,
      query: 'SHOW TAG VALUES FROM "sensor" WITH KEY = "vcppsId"',
    }),
    queryVariable({
      name: 'pa',
      label: 'Process area',
      datasource,
      query: 'SHOW TAG VALUES FROM "sensor" WITH KEY = "pa" WHERE "vcppsId" =~ /^$vcpps$/',
    }),
    queryVariable({
      name: 'sensor',
      label: 'Sensor',
      datasource,
      query:
        'SHOW TAG VALUES FROM "sensor" WITH KEY = "sensor" WHERE "vcppsId" =~ /^$vcpps$/ AND "pa" =~ /^$pa$/',
    }),
    queryVariable({
      name: 'actuator',
      label: 'Actuator',
      datasource,
      query:
        'SHOW TAG VALUES FROM "actuator" WITH KEY = "actuator" WHERE "vcppsId" =~ /^$vcpps$/ AND "pa" =~ /^$pa$/',
    }),
  ];
}

/**
 * Full Grafana dashboard JSON body (without id/uid - caller sets those).
 */
function buildTenantOverviewDashboard({ title, datasourceUid, timescaleDatasourceUid = null, timescaleSchema = null }) {
  const useTimescale = !!timescaleDatasourceUid;
  const templating = useTimescale
    ? { list: timescaleVariableList(timescaleDatasourceUid, timescaleSchema) }
    : datasourceUid
      ? { list: influxVariableList(datasourceUid) }
      : { list: [] };

  const panels = useTimescale
    ? [
        timeseriesPanel({
          id: 1,
          title: 'Sensors',
          gridPos: { h: 10, w: 24, x: 0, y: 0 },
          datasource: postgresDs(timescaleDatasourceUid),
          target: {
            refId: 'A',
            format: 'time_series',
            rawQuery: true,
            rawSql: timescaleSensorSql(timescaleSchema),
            editorMode: 'code',
          },
        }),
        timeseriesPanel({
          id: 2,
          title: 'Actuators',
          gridPos: { h: 10, w: 24, x: 0, y: 10 },
          datasource: postgresDs(timescaleDatasourceUid),
          target: {
            refId: 'B',
            format: 'time_series',
            rawQuery: true,
            rawSql: timescaleActuatorSql(timescaleSchema),
            editorMode: 'code',
          },
        }),
      ]
    : datasourceUid
      ? [
          timeseriesPanel({
            id: 1,
            title: 'Sensors',
            gridPos: { h: 10, w: 24, x: 0, y: 0 },
            datasource: influxDs(datasourceUid),
            target: {
              refId: 'A',
              query:
                'SELECT mean("value") FROM "sensor" WHERE "vcppsId" =~ /^$vcpps$/ AND "pa" =~ /^$pa$/ AND "sensor" =~ /^$sensor$/ AND $timeFilter GROUP BY time($__interval), "pa", "machine", "sensor" fill(null)',
              rawQuery: true,
              resultFormat: 'time_series',
            },
          }),
          timeseriesPanel({
            id: 2,
            title: 'Actuators',
            gridPos: { h: 10, w: 24, x: 0, y: 10 },
            datasource: influxDs(datasourceUid),
            target: {
              refId: 'B',
              query:
                'SELECT mean("value") FROM "actuator" WHERE "vcppsId" =~ /^$vcpps$/ AND "pa" =~ /^$pa$/ AND "actuator" =~ /^$actuator$/ AND $timeFilter GROUP BY time($__interval), "pa", "machine", "actuator" fill(null)',
              rawQuery: true,
              resultFormat: 'time_series',
            },
          }),
        ]
      : [];

  return {
    title,
    tags: ['vcpps', 'tenant', 'taaib-managed', `template:v${DASHBOARD_TEMPLATE_VERSION}`],
    timezone: 'browser',
    schemaVersion: 38,
    version: 0,
    refresh: '30s',
    description: useTimescale
      ? `TAAIB managed telemetry from Timescale${timescaleSchema ? ` (${timescaleSchema})` : ''}. Filter by vCPPS name (Mongo labels) or raw vCPPS id (historical Timescale). Leave the other on All.`
      : 'TAAIB managed telemetry. Influx panels use vCPPS selectors.',
    templating,
    panels,
    time: { from: 'now-1h', to: 'now' },
  };
}

module.exports = {
  DASHBOARD_TEMPLATE_VERSION,
  buildTenantOverviewDashboard,
};

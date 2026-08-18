/**
 * Phase 4 managed tenant Overview dashboard (InfluxQL).
 * Datasource jsonData.version is InfluxQL — keep SHOW TAG VALUES / SELECT mean.
 *
 * Tags on writes (Node-RED format-outputs): vcppsId, userId, pa, machine, sensor|actuator.
 * SKU is a field (activeSku), not a tag — no SKU variable until that is tagged at source.
 */

const DASHBOARD_TEMPLATE_VERSION = 2;

function influxDs(uid) {
  return { type: 'influxdb', uid };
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
 * Full Grafana dashboard JSON body (without id/uid — caller sets those).
 */
function buildTenantOverviewDashboard({ title, datasourceUid }) {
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

  return {
    title,
    tags: ['vcpps', 'tenant', 'taaib-managed', `template:v${DASHBOARD_TEMPLATE_VERSION}`],
    timezone: 'browser',
    schemaVersion: 38,
    version: 0,
    refresh: '30s',
    description:
      'TAAIB managed telemetry. Pick a vCPPS to isolate one simulation. Process area / sensor / actuator default to All.',
    templating,
    panels,
    time: { from: 'now-1h', to: 'now' },
  };
}

module.exports = {
  DASHBOARD_TEMPLATE_VERSION,
  buildTenantOverviewDashboard,
};

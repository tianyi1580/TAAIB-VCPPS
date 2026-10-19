'use strict';
/**
 * Shared Smart-Manufacturing pack helpers for the industry-template fill scripts.
 *
 * packToWorkbook() writes the same sheets/columns as the PLC Logic UI export
 * (rev4/code/endpoints/plc-logic/index.js -> smPackToWorkbook), including the optional v5 columns:
 *   SKUs:         totalTarget, additive, productionUnit, totalProductionTarget, cycleTimeSeconds, cycleTimeSource
 *   ProcessAreas: skuDataJson
 *   Flow:         share (output rows), machineJson (isGrouped / groupWith / batchSize when non-default)
 *   Sensors:      timeParamsJson, linkParamsJson, constantValue, errorRate
 *   AMBP:         paramsJson
 * Empty cell = "not set" -> the importer keeps its old default. Files without these columns import as before.
 *
 * applyRuntimeDefaults() adds neutral, generic per-SKU defaults to a pack (any simulation):
 *   totalTarget    = maximumSimulationVolume (the runtime fallback anyway; omitted when 0)
 *   additive       = true
 *   productionUnit = 'units' (or the value passed in opts / already in the pack)
 * Plant-level fields (totalProductionTarget, cycleTimeSeconds, cycleTimeSource) are only written when
 * passed in opts, so importing a template never overrides the plant's own settings by accident.
 */
const path = require('path');

function loadXlsx(extraDirs = []) {
  const candidates = [
    ...extraDirs,
    process.env.XLSX_MODULE,
    'xlsx',
    path.join(__dirname, '..', '..', 'nodered', 'node_modules', 'xlsx'),
    path.join(__dirname, '..', '..', 'node_modules', 'xlsx'),
    path.join(__dirname, '..', '..', 'rev4', 'code', 'node_modules', 'xlsx'),
  ].filter(Boolean);
  for (const c of candidates) {
    try { return require(c); } catch (_e) { /* try next */ }
  }
  throw new Error('xlsx module not found (npm i xlsx, or set XLSX_MODULE=/path/to/node_modules/xlsx)');
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const optNum = (v) => { if (!has(v)) return undefined; const n = typeof v === 'number' ? v : parseFloat(String(v)); return Number.isFinite(n) ? n : undefined; };
const optBool = (v) => {
  if (!has(v)) return undefined;
  if (typeof v === 'boolean') return v;
  const t = String(v).trim().toLowerCase();
  if (['true', '1', 'yes', 'y'].includes(t)) return true;
  if (['false', '0', 'no', 'n'].includes(t)) return false;
  return undefined;
};
const optStr = (v) => (has(v) ? String(v).trim() : undefined);
const cellOf = (v) => (v === undefined ? '' : v);
const jsonCell = (v) => {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) return '';
  return JSON.stringify(v);
};
const skuFields = (src) => ({ totalTarget: optNum(src?.totalTarget), additive: optBool(src?.additive), productionUnit: optStr(src?.productionUnit) });
const plantFields = (src) => ({ totalProductionTarget: optNum(src?.totalProductionTarget), cycleTimeSeconds: optNum(src?.cycleTimeSeconds), cycleTimeSource: optStr(src?.cycleTimeSource) });
const machineExtra = (m) => {
  const o = {};
  if (m?.isGrouped) o.isGrouped = true;
  if (m?.groupWith) o.groupWith = String(m.groupWith);
  if (m?.batchSize != null && Number(m.batchSize) !== 1) o.batchSize = Number(m.batchSize);
  return o;
};

/**
 * Generic neutral defaults. opts: { productionUnit, additive, fillTotalTarget (default true), skuOverrides: { SKU1: {...} }, plant: {...} }
 * Also normalizes two structural details so that json and xlsx import to the same config:
 *   - every process area has a wipBins array (xlsx always produces one)
 *   - unnamed sensors/actuators get their id as name (xlsx rows without a name are skipped by the importer)
 */
function applyRuntimeDefaults(pack, opts = {}) {
  const unit = opts.productionUnit || 'units';
  const additiveDefault = opts.additive !== undefined ? !!opts.additive : true;
  Object.entries(pack.skuProduction || {}).forEach(([skuId, prod]) => {
    const ov = (opts.skuOverrides || {})[skuId] || {};
    const maxVol = num(prod.maximumSimulationVolume, 0);
    if (ov.totalTarget !== undefined) prod.totalTarget = ov.totalTarget;
    else if (prod.totalTarget === undefined && maxVol > 0 && opts.fillTotalTarget !== false) prod.totalTarget = maxVol;
    if (prod.totalTarget === null || prod.totalTarget === undefined) delete prod.totalTarget;
    prod.additive = ov.additive !== undefined ? !!ov.additive : (prod.additive !== undefined ? !!prod.additive : additiveDefault);
    prod.productionUnit = ov.productionUnit || prod.productionUnit || unit;
    const fields = Object.fromEntries(Object.entries(skuFields(prod)).filter(([, v]) => v !== undefined));
    (pack.processAreas?.[skuId] || []).forEach((pa) => {
      pa.skuData = { ...(pa.skuData || {}), ...fields };
    });
  });
  Object.values(pack.processAreas || {}).forEach((areas) => (areas || []).forEach((pa) => {
    if (!Array.isArray(pa.wipBins)) pa.wipBins = [];
    (pa.machineries || []).forEach((m) => {
      (m.sensors || []).forEach((s) => { if (!has(s.name) && has(s.id)) s.name = String(s.id); });
      (m.actuators || []).forEach((a) => { if (!has(a.name) && has(a.id)) a.name = String(a.id); });
    });
  }));
  Object.entries(plantFields(opts.plant || {})).forEach(([k, v]) => { if (v !== undefined) pack[k] = v; });
  return pack;
}

function packToWorkbook(XLSX, pack, readme = [['Smart Manufacturing pack']]) {
  const skus = [[
    'skuId', 'displayName', 'volume', 'dailyVolume', 'minimumSimulationVolume',
    'dailyMinimumVolume', 'dailyTarget', 'maximumSimulationVolume',
    'skuSwitchingMode', 'communicationProtocol',
    'totalTarget', 'additive', 'productionUnit',
    'totalProductionTarget', 'cycleTimeSeconds', 'cycleTimeSource',
  ]];
  const pf = plantFields(pack);
  Object.entries(pack.skuProduction || {}).forEach(([skuId, prod]) => {
    const displayName = (pack.processAreas?.[skuId] || []).map((pa) => pa.skuDisplayName).find(Boolean) || skuId;
    const sf = skuFields(prod);
    skus.push([
      skuId, displayName, prod.volume, prod.dailyVolume, prod.minimumSimulationVolume,
      prod.dailyMinimumVolume, prod.dailyTarget, prod.maximumSimulationVolume,
      pack.skuSwitchingMode, pack.communicationProtocol,
      cellOf(sf.totalTarget), cellOf(sf.additive), cellOf(sf.productionUnit),
      cellOf(pf.totalProductionTarget), cellOf(pf.cycleTimeSeconds), cellOf(pf.cycleTimeSource),
    ]);
  });
  const pas = [['skuId', 'paId', 'paName', 'skuDisplayName', 'outputType', 'isContinuous', 'wipBinCapacity', 'wipBinName', 'wipBinType', 'wipBinCap', 'skuDataJson']];
  const flow = [['skuId', 'paId', 'paName', 'machineId', 'machineName', 'capacity', 'direction', 'type', 'name', 'processArea', 'share', 'machineJson']];
  const sensors = [['skuId', 'paId', 'machineName', 'sensorId', 'sensorName', 'from', 'to', 'unit', 'behaviorType', 'linkedActuator', 'linkFunction', 'timePattern', 'randomness',
    'timeParamsJson', 'linkParamsJson', 'constantValue', 'errorRate']];
  const actuators = [['skuId', 'paId', 'machineName', 'actuatorId', 'actuatorName', 'from', 'to', 'unit', 'motionType', 'motionParamsJson']];
  const ambp = [['skuId', 'paId', 'machineName', 'family', 'enabled', 'distribution', 'paramsJson']];
  const rules = [['skuId', 'paId', 'machineName', 'sensorName', 'comparison', 'value', 'actuatorName', 'command', 'groupLogic', 'comment']];

  Object.entries(pack.processAreas || {}).forEach(([skuId, areas]) => {
    (areas || []).forEach((pa) => {
      const skuDataCell = jsonCell(pa.skuData);
      if (Array.isArray(pa.wipBins) && pa.wipBins.length) {
        pa.wipBins.forEach((wb) => {
          pas.push([skuId, pa.id, pa.name, pa.skuDisplayName, pa.outputType || 'discrete', !!pa.isContinuous, num(pa.wipBinCapacity, 100), wb.name, wb.type || 'intermediate', num(wb.capacity, 100), skuDataCell]);
        });
      } else {
        pas.push([skuId, pa.id, pa.name, pa.skuDisplayName, pa.outputType || 'discrete', !!pa.isContinuous, num(pa.wipBinCapacity, 100), '', '', '', skuDataCell]);
      }
      (pa.machineries || []).forEach((m) => {
        const extra = jsonCell(machineExtra(m));
        (m.inputSources || []).forEach((src) => {
          flow.push([skuId, pa.id, pa.name, m.id, m.name, num(m.capacity, 0), 'input', src.type, src.name, src.processArea, '', extra]);
        });
        (m.outputDestinations || []).forEach((dest) => {
          flow.push([skuId, pa.id, pa.name, m.id, m.name, num(m.capacity, 0), 'output', dest.type, dest.name, dest.processArea, cellOf(optNum(dest.share)), extra]);
        });
        (m.sensors || []).forEach((s) => {
          sensors.push([skuId, pa.id, m.name, s.id || s.name, s.name, num(s.from), num(s.to), s.unit || '', s.behaviorType || '', s.linkedActuator || '', s.linkFunction || '', s.timePattern || '', num(s.randomness, 5),
            jsonCell(s.timeParams), jsonCell(s.linkParams), cellOf(optNum(s.constantValue)), cellOf(optNum(s.errorRate))]);
        });
        (m.actuators || []).forEach((a) => {
          actuators.push([skuId, pa.id, m.name, a.id || a.name, a.name, num(a.from), num(a.to), a.unit || '', a.motionType || '', JSON.stringify(a.motionParams || {})]);
        });
        Object.entries(m.ambp || {}).forEach(([family, cfg]) => {
          ambp.push([skuId, pa.id, m.name, family, !!(cfg && cfg.enabled), (cfg && cfg.distribution) || '', jsonCell(cfg)]);
        });
      });
    });
  });

  (pack.plcLogic || []).forEach((rule) => {
    const c = rule.conditions?.[0];
    const a = rule.actions?.[0];
    if (!c || !a) return;
    rules.push([rule.sku, c.processArea, c.machine, c.sensor, c.comparison, c.value, a.actuator, a.command, rule.groupLogic || 'AND', rule.comment || '']);
  });

  const dropped = [['dropped'], ...((pack.dropped || []).map((d) => [d]))];
  const wb = XLSX.utils.book_new();
  const add = (name, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  add('README', readme);
  add('SKUs', skus);
  add('ProcessAreas', pas);
  add('Flow', flow);
  add('Rules', rules);
  add('Sensors', sensors);
  add('Actuators', actuators);
  add('AMBP', ambp);
  add('Dropped', dropped);
  return wb;
}

module.exports = { loadXlsx, applyRuntimeDefaults, packToWorkbook, num };

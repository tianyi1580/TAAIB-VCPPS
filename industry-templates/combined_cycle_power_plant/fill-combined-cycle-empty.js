/**
 * Fill Combined Cycle Power Plant EMPTY SM pack
 * per Smart_Manufacturing_NodeRED_Config_Contract_for_AI.md
 * → FILLED json/xlsx + SKU1-only (safe for Mongo BSON / Commit).
 */
const fs = require('fs');
const path = require('path');

function loadXlsx() {
  const candidates = [
    path.join(__dirname, '../../nodered/node_modules/xlsx'),
    'C:/Users/marek/Desktop/tiemac/git/node-red-tiemac/rev4/code/node_modules/xlsx',
    'xlsx',
  ];
  for (const c of candidates) {
    try {
      // eslint-disable-next-line import/no-dynamic-require, global-require
      return require(c);
    } catch {
      /* next */
    }
  }
  throw new Error('xlsx module not found — npm i xlsx or use node-red-tiemac path');
}

const XLSX = loadXlsx();

const DIR = __dirname;
const EMPTY_PATH = path.join(DIR, 'Smart_Manufacturing_Combined_cycle_power_plant_EMPTY.json');
const OUT_JSON = path.join(DIR, 'Smart_Manufacturing_Combined_cycle_power_plant_FILLED.json');
const OUT_XLSX = path.join(DIR, 'Smart_Manufacturing_Combined_cycle_power_plant_FILLED.xlsx');
const OUT_SKU1_JSON = path.join(DIR, 'Smart_Manufacturing_Combined_cycle_power_plant_FILLED_SKU1.json');
const OUT_SKU1_XLSX = path.join(DIR, 'Smart_Manufacturing_Combined_cycle_power_plant_FILLED_SKU1.xlsx');

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function sortById(a, b) {
  return String(a.id || a.name || '').localeCompare(String(b.id || b.name || ''), undefined, { numeric: true });
}

function rebuildMbpConfig(machine) {
  const sensors = {};
  const actuators = {};
  (machine.sensors || []).forEach((s) => {
    const key = s.id || s.name;
    sensors[key] = {
      name: s.name,
      behaviorType: s.behaviorType || 'random',
      linkParams: s.linkParams || { multiplier: 1, offset: 0 },
      timeParams: s.timeParams || { rate: 1, min: num(s.from), max: num(s.to) },
      faultParams: s.faultParams || { driftAmount: 5, stuckValue: 0, noiseLevel: 2 },
      enableFaults: !!s.enableFaults,
      faultProbability: num(s.faultProbability, 5),
      faultType: s.faultType || 'drift',
      from: num(s.from),
      to: num(s.to),
    };
  });
  (machine.actuators || []).forEach((a) => {
    const key = a.id || a.name;
    actuators[key] = {
      name: a.name,
      motionType: a.motionType || 'linear',
      motionParams: a.motionParams || {},
      from: num(a.from),
      to: num(a.to),
    };
  });
  machine.mbpConfig = { type: '', sensors, actuators };
}

function applyDefaultSequentialFlow(areas) {
  const orderedPas = areas.slice().sort(sortById);
  const flat = [];
  orderedPas.forEach((pa) => {
    const machines = (pa.machineries || []).slice().sort(sortById);
    machines.forEach((m) => flat.push({ pa, m }));
  });
  if (!flat.length) return;

  flat.forEach((entry, idx) => {
    const { pa, m } = entry;
    m.capacity = num(m.capacity, 100);
    m.isGrouped = false;
    m.groupWith = '';
    m.batchSize = 1;
    if (idx === 0) {
      m.inputSources = [{ type: 'wipBin', name: 'Process Start', processArea: 'System' }];
    } else {
      const prev = flat[idx - 1];
      m.inputSources = [{ type: 'machine', name: prev.m.name, processArea: prev.pa.name }];
    }
    if (idx === flat.length - 1) {
      m.outputDestinations = [{ type: 'wipBin', name: 'Process End', processArea: 'System' }];
    } else {
      const next = flat[idx + 1];
      m.outputDestinations = [{ type: 'machine', name: next.m.name, processArea: next.pa.name }];
    }
  });

  const firstPa = orderedPas[0];
  const lastPa = orderedPas[orderedPas.length - 1];
  const vol = 10000;
  if (firstPa) {
    firstPa.wipBins = [{ name: 'Process Start', capacity: vol, type: 'input' }];
    firstPa.wipBinCapacity = vol;
    firstPa.outputType = firstPa.outputType || 'discrete';
  }
  if (lastPa && lastPa !== firstPa) {
    lastPa.wipBins = [{ name: 'Process End', capacity: vol, type: 'finished' }];
    lastPa.wipBinCapacity = vol;
  } else if (firstPa) {
    firstPa.wipBins = [
      { name: 'Process Start', capacity: vol, type: 'input' },
      { name: 'Process End', capacity: vol, type: 'finished' },
    ];
  }
}

function fillMachineBpAndRules(skuId, pa, machine, ruleIdBase, rulesOut) {
  const actuators = machine.actuators || [];
  const sensors = machine.sensors || [];
  const primaryAct = actuators[0] || null;

  actuators.forEach((a) => {
    const from = num(a.from, 0);
    const to = num(a.to, 100);
    a.from = from;
    a.to = to;
    delete a.currentValue;
    delete a.lastUpdated;
    if (to <= 1) {
      a.motionType = 'constant';
      a.motionParams = { value: 1 };
    } else {
      a.motionType = 'linear';
      a.motionParams = { start: from, end: to, step: Math.max(1, Math.round((to - from) / 20) || 1) };
    }
  });

  sensors.forEach((s, sIdx) => {
    const from = num(s.from ?? s.minRange, 0);
    const to = num(s.to ?? s.maxRange, 100);
    s.from = from;
    s.to = to;
    delete s.currentValue;
    delete s.lastUpdated;
    s.randomness = num(s.randomness, 5) || 5;
    s.errorRate = num(s.errorRate, 0);
    s.enableFaults = false;
    s.faultProbability = 5;
    s.faultType = 'drift';
    s.faultParams = { driftAmount: 5, stuckValue: 0, noiseLevel: 2 };
    s.linkParams = { multiplier: 1, offset: 0 };
    s.timeParams = { rate: 1, min: from, max: to };
    s.constantValue = null;
    if (primaryAct && sIdx === 0) {
      s.behaviorType = 'linked';
      s.linkedActuator = primaryAct.id || primaryAct.name;
      s.linkFunction = 'direct';
      s.timePattern = 'linear';
    } else {
      s.behaviorType = 'random';
      s.linkedActuator = '';
      s.linkFunction = 'direct';
      s.timePattern = 'linear';
    }
  });

  machine.ambp = {
    mttf: { enabled: true, distribution: 'weibull', beta: 1.5, eta: 50000, lambda: 0.00002 },
    liquidFlow: { enabled: false, distribution: 'normal', mean: 100, stdDev: 5, shape: 2, scale: 50 },
    energy: { enabled: true, distribution: 'normal', mean: 500, stdDev: 20, shape: 3, scale: 100, lambda: 0.00001 },
    quality: { enabled: false, distribution: 'binomial', trials: 100, probability: 0.02, lambda: 0.005 },
    supplyChain: { enabled: false, distribution: 'exponential', lambda: 0.0001, mean: 100, stdDev: 10 },
  };

  rebuildMbpConfig(machine);

  if (primaryAct && sensors[0]) {
    const sensor = sensors[0];
    const from = num(sensor.from);
    const to = num(sensor.to);
    const mid = Math.round((from + to) / 2);
    const sensorRef = sensor.name;
    const actuatorRef = primaryAct.name;
    rulesOut.push({
      id: ruleIdBase,
      groupLogic: 'AND',
      conditions: [{
        processArea: pa.id,
        machine: machine.name,
        sensor: sensorRef,
        comparison: 'gt',
        value: mid,
        evaluationMode: 'real-time',
        duration: 0,
        hysteresis: 0,
        fuzzyThreshold: 0.1,
        spcRule: 'none',
      }],
      actions: [{
        processArea: pa.id,
        machine: machine.name,
        actuator: actuatorRef,
        command: 'true',
        pulseDuration: 0,
        safetyInterlock: 'none',
      }],
      sku: skuId,
      plc: '',
      priority: 1,
      comment: `${machine.name}: enable when ${sensorRef} > ${mid}`,
      isContinuous: false,
      wipBinCapacity: 100,
    });
    rulesOut.push({
      id: ruleIdBase + 1,
      groupLogic: 'AND',
      conditions: [{
        processArea: pa.id,
        machine: machine.name,
        sensor: sensorRef,
        comparison: 'lt',
        value: mid,
        evaluationMode: 'real-time',
        duration: 0,
        hysteresis: 0,
        fuzzyThreshold: 0.1,
        spcRule: 'none',
      }],
      actions: [{
        processArea: pa.id,
        machine: machine.name,
        actuator: actuatorRef,
        command: 'false',
        pulseDuration: 0,
        safetyInterlock: 'none',
      }],
      sku: skuId,
      plc: '',
      priority: 1,
      comment: `${machine.name}: disable when ${sensorRef} < ${mid}`,
      isContinuous: false,
      wipBinCapacity: 100,
    });
  }
}

function fillPack(empty) {
  const pack = JSON.parse(JSON.stringify(empty));
  pack.skuSwitchingMode = pack.skuSwitchingMode || 'total';
  pack.communicationProtocol = pack.communicationProtocol || 'MQTT';
  pack.plcLogic = [];
  pack.dropped = [
    'Auto-filled Combined Cycle from EMPTY: sequential flow P1→…→P46, complementary gt/lt rules per machine, linked/random BP, light AMBP. Catalog ids/names preserved.',
  ];

  let ruleId = Date.now();
  Object.entries(pack.processAreas || {}).forEach(([skuId, areas]) => {
    (areas || []).forEach((pa) => {
      pa.skuName = pa.skuName || skuId;
      pa.skuDisplayName = pa.skuDisplayName || skuId;
      pa.outputType = pa.outputType || 'discrete';
      pa.isContinuous = !!pa.isContinuous;
    });
    applyDefaultSequentialFlow(areas || []);
    (areas || []).forEach((pa) => {
      (pa.machineries || []).forEach((m) => {
        fillMachineBpAndRules(skuId, pa, m, ruleId, pack.plcLogic);
        ruleId += 2;
      });
    });

    const prod = pack.skuProduction?.[skuId];
    if (prod) {
      const volume = num(prod.volume, 1000);
      const daily = num(prod.dailyVolume, volume);
      prod.minimumSimulationVolume = num(prod.minimumSimulationVolume, volume);
      prod.dailyMinimumVolume = num(prod.dailyMinimumVolume, daily);
      prod.dailyTarget = num(prod.dailyTarget, daily);
      prod.maximumSimulationVolume = num(prod.maximumSimulationVolume, Math.max(volume, daily));
      prod.defaultPercentage = num(prod.defaultPercentage, 50);
    }
  });

  return pack;
}

function sku1Only(filled) {
  const pack = JSON.parse(JSON.stringify(filled));
  pack.processAreas = { SKU1: pack.processAreas.SKU1 || [] };
  pack.skuProduction = { SKU1: pack.skuProduction.SKU1 };
  pack.plcLogic = (pack.plcLogic || []).filter((r) => r.sku === 'SKU1');
  pack.dropped = [
    ...(pack.dropped || []),
    'SKU1-only subset (CT1 Gross Power) for Mongo BSON / Commit safety. Full FILLED kept beside this file.',
  ];
  return pack;
}

function packToWorkbook(pack, title) {
  const readme = [
    ['Smart Manufacturing pack for PLC Logic Import/Export'],
    ['Simulation', title],
    ['Mode', 'FILLED (auto from EMPTY + contract defaults)'],
    ['Contract', 'industry-templates/Smart_Manufacturing_NodeRED_Config_Contract_for_AI.md'],
    ['Import', 'PLC Logic → Import xlsx/json on marked Industry Starter source plant'],
    [''],
    ['Notes'],
    ['Flow', 'Sequential Process Start → machine chain → Process End'],
    ['Rules', 'Per machine: sensor0 mid gt→true / lt→false'],
    ['BP', 'First sensor linked to first actuator; others random; actuators linear/constant'],
  ];
  const skus = [[
    'skuId', 'displayName', 'volume', 'dailyVolume', 'minimumSimulationVolume',
    'dailyMinimumVolume', 'dailyTarget', 'maximumSimulationVolume',
    'skuSwitchingMode', 'communicationProtocol',
  ]];
  Object.entries(pack.skuProduction || {}).forEach(([skuId, prod]) => {
    const displayName = (pack.processAreas?.[skuId] || []).map((pa) => pa.skuDisplayName).find(Boolean) || skuId;
    skus.push([
      skuId, displayName, prod.volume, prod.dailyVolume, prod.minimumSimulationVolume,
      prod.dailyMinimumVolume, prod.dailyTarget, prod.maximumSimulationVolume,
      pack.skuSwitchingMode, pack.communicationProtocol,
    ]);
  });
  const pas = [['skuId', 'paId', 'paName', 'skuDisplayName', 'outputType', 'isContinuous', 'wipBinCapacity', 'wipBinName', 'wipBinType', 'wipBinCap']];
  const flow = [['skuId', 'paId', 'paName', 'machineId', 'machineName', 'capacity', 'direction', 'type', 'name', 'processArea']];
  const sensors = [['skuId', 'paId', 'machineName', 'sensorId', 'sensorName', 'from', 'to', 'unit', 'behaviorType', 'linkedActuator', 'linkFunction', 'timePattern', 'randomness']];
  const actuators = [['skuId', 'paId', 'machineName', 'actuatorId', 'actuatorName', 'from', 'to', 'unit', 'motionType', 'motionParamsJson']];
  const ambp = [['skuId', 'paId', 'machineName', 'family', 'enabled', 'distribution']];
  const rules = [['skuId', 'paId', 'machineName', 'sensorName', 'comparison', 'value', 'actuatorName', 'command', 'groupLogic', 'comment']];

  Object.entries(pack.processAreas || {}).forEach(([skuId, areas]) => {
    (areas || []).forEach((pa) => {
      if (Array.isArray(pa.wipBins) && pa.wipBins.length) {
        pa.wipBins.forEach((wb) => {
          pas.push([skuId, pa.id, pa.name, pa.skuDisplayName, pa.outputType || 'discrete', !!pa.isContinuous, num(pa.wipBinCapacity, 100), wb.name, wb.type || 'intermediate', num(wb.capacity, 100)]);
        });
      } else {
        pas.push([skuId, pa.id, pa.name, pa.skuDisplayName, pa.outputType || 'discrete', !!pa.isContinuous, num(pa.wipBinCapacity, 100), '', '', '']);
      }
      (pa.machineries || []).forEach((m) => {
        (m.inputSources || []).forEach((src) => {
          flow.push([skuId, pa.id, pa.name, m.id, m.name, num(m.capacity, 0), 'input', src.type, src.name, src.processArea]);
        });
        (m.outputDestinations || []).forEach((dest) => {
          flow.push([skuId, pa.id, pa.name, m.id, m.name, num(m.capacity, 0), 'output', dest.type, dest.name, dest.processArea]);
        });
        (m.sensors || []).forEach((s) => {
          sensors.push([skuId, pa.id, m.name, s.id || s.name, s.name, num(s.from), num(s.to), s.unit || '', s.behaviorType || '', s.linkedActuator || '', s.linkFunction || '', s.timePattern || '', num(s.randomness, 5)]);
        });
        (m.actuators || []).forEach((a) => {
          actuators.push([skuId, pa.id, m.name, a.id || a.name, a.name, num(a.from), num(a.to), a.unit || '', a.motionType || '', JSON.stringify(a.motionParams || {})]);
        });
        Object.entries(m.ambp || {}).forEach(([family, cfg]) => {
          ambp.push([skuId, pa.id, m.name, family, !!(cfg && cfg.enabled), (cfg && cfg.distribution) || '']);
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

console.log('Loading EMPTY…');
const empty = JSON.parse(fs.readFileSync(EMPTY_PATH, 'utf8'));
console.log('Filling…');
const filled = fillPack(empty);
console.log('rules', filled.plcLogic.length, 'skus', Object.keys(filled.processAreas).length);

fs.writeFileSync(OUT_JSON, JSON.stringify(filled));
console.log('Wrote', path.basename(OUT_JSON), (fs.statSync(OUT_JSON).size / 1e6).toFixed(2), 'MB');

const sku1 = sku1Only(filled);
fs.writeFileSync(OUT_SKU1_JSON, JSON.stringify(sku1, null, 2));
console.log('Wrote', path.basename(OUT_SKU1_JSON), (fs.statSync(OUT_SKU1_JSON).size / 1e6).toFixed(2), 'MB', 'rules', sku1.plcLogic.length);

console.log('Building xlsx (SKU1)…');
XLSX.writeFile(packToWorkbook(sku1, 'Combined_cycle_power_plant_SKU1'), OUT_SKU1_XLSX);
console.log('Wrote', path.basename(OUT_SKU1_XLSX), (fs.statSync(OUT_SKU1_XLSX).size / 1e6).toFixed(2), 'MB');

console.log('Building xlsx (full)…');
XLSX.writeFile(packToWorkbook(filled, 'Combined_cycle_power_plant_ALL_SKU'), OUT_XLSX);
console.log('Wrote', path.basename(OUT_XLSX), (fs.statSync(OUT_XLSX).size / 1e6).toFixed(2), 'MB');

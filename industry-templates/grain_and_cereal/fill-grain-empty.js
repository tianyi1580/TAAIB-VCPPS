/**
 * Fill Grain EMPTY SM pack per Smart_Manufacturing_NodeRED_Config_Contract_for_AI.md
 * → FILLED json + xlsx for PLC Logic Import.
 */
const fs = require('fs');
const path = require('path');

const { loadXlsx, applyRuntimeDefaults, packToWorkbook: sharedPackToWorkbook } = require('../_shared/sm-pack-workbook');
const XLSX = loadXlsx(['C:/Users/marek/Desktop/tiemac/git/node-red-tiemac/rev4/code/node_modules/xlsx']);

const DIR = __dirname;
const EMPTY_PATH = path.join(DIR, 'Smart_Manufacturing_Grain_and_Cereal_Manufacturing_2_EMPTY.json');
const OUT_JSON = path.join(DIR, 'Smart_Manufacturing_Grain_and_Cereal_Manufacturing_2_FILLED.json');
const OUT_XLSX = path.join(DIR, 'Smart_Manufacturing_Grain_and_Cereal_Manufacturing_2_FILLED.xlsx');
const OUT_SUBSET = (sku, ext) => path.join(DIR, `Smart_Manufacturing_Grain_and_Cereal_Manufacturing_2_FILLED_${sku}.${ext}`);
const { checkRuleSafety } = require('../_shared/rule-safety');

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
      m.outputDestinations = [{ type: 'machine', name: m.name, processArea: pa.name }];
    }
  });

  const firstPa = orderedPas[0];
  const lastPa = orderedPas[orderedPas.length - 1];
  const vol = 10000;
  // fix/v6: Process Start is the raw grain supply for the whole run (SKU targets up to 30600 units);
  // 10000 ran dry before the target. Process End stays 10000 (dispatched to finishedArchive when full).
  const startVol = START_VOLUME;
  if (firstPa) {
    firstPa.wipBins = [{ name: 'Process Start', capacity: startVol, type: 'input' }];
    firstPa.wipBinCapacity = startVol;
    firstPa.outputType = firstPa.outputType || 'discrete';
  }
  if (lastPa && lastPa !== firstPa) {
    lastPa.wipBins = [{ name: 'Process End', capacity: vol, type: 'finished' }];
    lastPa.wipBinCapacity = vol;
  } else if (firstPa) {
    firstPa.wipBins = [
      { name: 'Process Start', capacity: startVol, type: 'input' },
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
      // fix/v6 (rule safety S1): the rule condition sensor is an independent process signal.
      // Before it was 'linked' (direct) to primaryAct = the actuator the same rules drive: A1 starts at 0,
      // the sensor reads 0, the OFF rule keeps firing, the machine never produces (self-loop, contract 3a).
      // ONE common sinusoidal rate for all machines: the default flow is a long series chain and a
      // machine produces only while ALL its actuators are ON, so synchronized phases keep the chain ON.
      s.behaviorType = 'time-based';
      s.linkedActuator = '';
      s.linkFunction = 'direct';
      s.timePattern = 'sinusoidal';
      s.timeParams = { rate: COMMON_SENSOR_RATE, min: from, max: to };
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
    // fix/v6 (rule safety S2): ON above 20 % of range, OFF below 10 % of range (10-20 % = hysteresis
    // band, ~70 % ON time on a sine). No integer rounding (small ranges). Sensor/actuator by id: Grain 2
    // has machines with several sensors of the same name (e.g. 3x 'Moisture/Humidity Sensors').
    const range = to - from;
    const onThr = Math.round((from + 0.2 * range) * 1000) / 1000;
    const offThr = Math.round((from + 0.1 * range) * 1000) / 1000;
    const sensorRef = sensor.id || sensor.name;
    const actuatorRef = primaryAct.id || primaryAct.name;
    rulesOut.push({
      id: ruleIdBase,
      groupLogic: 'AND',
      conditions: [{
        processArea: pa.id,
        machine: machine.name,
        sensor: sensorRef,
        comparison: 'gt',
        value: onThr,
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
      comment: `${machine.name}: enable ${primaryAct.name} when ${sensor.name} > ${onThr}`,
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
        value: offThr,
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
      comment: `${machine.name}: disable ${primaryAct.name} when ${sensor.name} < ${offThr}`,
      isContinuous: false,
      wipBinCapacity: 100,
    });
  }
}

// ---------------------------------------------------------------------------
// fix/v6 CAPACITY / OUTPUT POLICY (contract 3a, rules S3/S4)
// The default flow chains EVERY machine in series (P1 ... P30), including dust collection, air handling,
// utilities, sanitation, safety and QC analyzers. In a real mill these do not limit flour output, but in
// the chain e.g. Water Softener 12/h, Maintenance Hoist 12/h, Sanitation 15/h would throttle the whole
// plant. They get MONITORING_CAPACITY. The value-adding train keeps its catalog rates; the real bottleneck
// is Palletizing 35/h (SKU2 target 280/day = 11.7/h).
// outputType = 'continuous' on all areas: grain/flour is a quantity, output accrues every cycle instead of
// waiting for whole parts in each of ~95 chained machines.
// ---------------------------------------------------------------------------
const COMMON_SENSOR_RATE = 1;
const START_VOLUME = 100000;
const MONITORING_CAPACITY = 10000;
const SUPPORT_RE = /dust collector|air handler|maintenance hoist|waste recycler|sanitation|utility pump|boiler|compressor|electrical panel|waste water|backup generator|hvac|water softener|fire suppression|lighting control|security gate|analyzer|contaminant detector/i;

function applyCapacityPolicy(areas, changes) {
  (areas || []).forEach((pa) => {
    pa.outputType = 'continuous';
    pa.isContinuous = true;
    (pa.machineries || []).forEach((m) => {
      const before = num(m.capacity, 100);
      if (SUPPORT_RE.test(m.name) && before < MONITORING_CAPACITY) {
        m.capacity = MONITORING_CAPACITY;
        if (changes) changes.push(`${pa.id}/${m.name}: ${before} -> ${MONITORING_CAPACITY}`);
      }
    });
  });
}

function fillPack(empty) {
  const pack = JSON.parse(JSON.stringify(empty));
  pack.skuSwitchingMode = pack.skuSwitchingMode || 'total';
  pack.communicationProtocol = pack.communicationProtocol || 'MQTT';
  pack.plcLogic = [];
  pack.dropped = [
    'Auto-filled from EMPTY: sequential source-buffer flow, per machine gt 20 % -> A1 true / lt 10 % -> A1 false on an independent time-based sinusoidal sensor0 (no sensor/actuator self-loop, ids), random BP for other sensors, light AMBP. Catalog ids/names preserved.',
  ];

  const capacityLog = [];
  // fix/v6: deterministic rule ids (regenerating gives identical files; ids only need to be unique)
  let ruleId = 1760000000000;
  Object.entries(pack.processAreas || {}).forEach(([skuId, areas]) => {
    (areas || []).forEach((pa) => {
      pa.skuName = pa.skuName || skuId;
      pa.skuDisplayName = pa.skuDisplayName || skuId;
      pa.outputType = pa.outputType || 'discrete';
      pa.isContinuous = !!pa.isContinuous;
    });
    applyDefaultSequentialFlow(areas || []);
    const capChanges = [];
    applyCapacityPolicy(areas || [], capChanges);
    if (skuId === 'SKU2') capacityLog.push(...capChanges);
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
      prod.maximumSimulationVolume = num(prod.maximumSimulationVolume, volume);
      prod.defaultPercentage = num(prod.defaultPercentage, 50);
    }
  });

  pack.dropped.push(
    `fix/v6 capacity: support/utility/QC-analyzer machines -> ${MONITORING_CAPACITY}/h (not throughput-limiting in a real mill); value-adding train kept (bottleneck Palletizing 35/h). outputType continuous on all areas. Process Start ${START_VOLUME}.`,
    `SKU2 capacity changes (${capacityLog.length}): ${capacityLog.join('; ')}`,
  );
  return pack;
}

function skuOnly(filled, sku) {
  const pack = JSON.parse(JSON.stringify(filled));
  pack.processAreas = { [sku]: pack.processAreas[sku] || [] };
  pack.skuProduction = { [sku]: pack.skuProduction[sku] };
  pack.plcLogic = (pack.plcLogic || []).filter((r) => r.sku === sku);
  pack.dropped = [...(pack.dropped || []), `${sku}-only subset (Mongo BSON / Commit safety). Full FILLED kept beside this file.`];
  return pack;
}

function packToWorkbook(pack) {
  const readme = [
    ['Smart Manufacturing pack for PLC Logic Import/Export'],
    ['Simulation', 'Grain_and_Cereal_Manufacturing_2'],
    ['Mode', 'FILLED (auto from EMPTY + contract defaults)'],
    ['Contract', 'industry-templates/Smart_Manufacturing_NodeRED_Config_Contract_for_AI.md'],
    ['Import', 'PLC Logic → Import xlsx/json on marked Industry Starter source plant'],
    [''],
    ['Notes'],
    ['Flow', 'Sequential source-buffer (Process Start → … → Process End)'],
    ['Rules', 'Per machine: sensor0 > 20 % of range -> A1 true, < 10 % -> A1 false (sensor/actuator by id)'],
    ['BP', 'First sensor time-based sinusoidal (independent of A1, no self-loop); others random; actuators linear/constant'],
    ['Capacity', 'Support/utility/QC analyzers 10000/h; value-adding train as catalog (bottleneck Palletizing 35/h)'],
    ['outputType', 'continuous on all areas'],
  ];
  // fix/v5: sheets/columns shared with the PLC Logic UI export (incl. optional v5 columns)
  return sharedPackToWorkbook(XLSX, pack, readme);
}

console.log('Loading EMPTY…');
const empty = JSON.parse(fs.readFileSync(EMPTY_PATH, 'utf8'));
console.log('Filling…');
const filled = fillPack(empty);
// fix/v5: generic runtime fields with neutral defaults (totalTarget = maximumSimulationVolume,
// additive = true, productionUnit) -> SKUs columns + skuData; plant-level fields stay unset.
applyRuntimeDefaults(filled, { productionUnit: 'units' });
console.log('rules', filled.plcLogic.length, 'skus', Object.keys(filled.processAreas).length);
const issues = checkRuleSafety(filled);
if (issues.length) { console.error('rule safety violations', issues.length, issues.slice(0, 5)); process.exit(1); }
console.log('rule safety OK (no self-loops, thresholds reachable)');
fs.writeFileSync(OUT_JSON, JSON.stringify(filled, null, 2));
console.log('Wrote', OUT_JSON, (fs.statSync(OUT_JSON).size / 1e6).toFixed(2), 'MB');
console.log('Building xlsx…');
const wb = packToWorkbook(filled);
XLSX.writeFile(wb, OUT_XLSX);
console.log('Wrote', OUT_XLSX, (fs.statSync(OUT_XLSX).size / 1e6).toFixed(2), 'MB');
// fix/v6: per-SKU subsets (the full 10-SKU pack is too big for one Mongo document / Commit).
// SKU1 = the short line, SKU2 = the line with Secondary Milling + the second 'Sifting' area (P8).
['SKU1', 'SKU2'].forEach((sku) => {
  const sub = skuOnly(filled, sku);
  fs.writeFileSync(OUT_SUBSET(sku, 'json'), JSON.stringify(sub, null, 2));
  XLSX.writeFile(packToWorkbook(sub), OUT_SUBSET(sku, 'xlsx'));
  console.log('Wrote', path.basename(OUT_SUBSET(sku, 'json')), (fs.statSync(OUT_SUBSET(sku, 'json')).size / 1e6).toFixed(2), 'MB +', path.basename(OUT_SUBSET(sku, 'xlsx')), 'rules', sub.plcLogic.length);
});

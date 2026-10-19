/**
 * Fill Automated Beverage Bottling Line EMPTY SM pack
 * per Smart_Manufacturing_NodeRED_Config_Contract_for_AI.md
 * → FILLED json + xlsx for PLC Logic Import.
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
const EMPTY_XLSX = path.join(DIR, 'Smart_Manufacturing_Automated_Beverage_Bottling_Line_EMPTY.xlsx');
const OUT_JSON = path.join(DIR, 'Smart_Manufacturing_Automated_Beverage_Bottling_Line_FILLED.json');
const OUT_XLSX = path.join(DIR, 'Smart_Manufacturing_Automated_Beverage_Bottling_Line_FILLED.xlsx');

const ALLOWED_PROTOCOLS = new Set(['MQTT', 'OPC-UA', 'Modbus TCP/RTU', 'EtherNet/IP']);

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function trimName(v) {
  return typeof v === 'string' ? v.trim() : v;
}

// Leading/trailing spaces in catalog names make exact-name lookups fragile.
function trimPlantNames(areas) {
  (areas || []).forEach((pa) => {
    pa.name = trimName(pa.name);
    (pa.machineries || []).forEach((m) => {
      m.name = trimName(m.name);
      (m.sensors || []).forEach((s) => { s.name = trimName(s.name); });
      (m.actuators || []).forEach((a) => { a.name = trimName(a.name); });
    });
  });
}

function sortById(a, b) {
  return String(a.id || a.name || '').localeCompare(String(b.id || b.name || ''), undefined, { numeric: true });
}

function normalizeProtocol(raw) {
  const s = String(raw || '').trim();
  if (ALLOWED_PROTOCOLS.has(s)) return s;
  const lower = s.toLowerCase().replace(/\s+/g, '');
  if (lower === 'opcua' || lower === 'opc-ua') return 'OPC-UA';
  if (lower.includes('ethernet')) return 'EtherNet/IP';
  if (lower.includes('modbus')) return 'Modbus TCP/RTU';
  if (lower.includes('mqtt')) return 'MQTT';
  return 'MQTT';
}

function inferMachineId(sensorOrActuatorId, machineName) {
  const id = String(sensorOrActuatorId || '');
  const m = id.match(/P\d+(M\d+)/i);
  if (m) return m[1].toUpperCase();
  return machineName || 'M1';
}

function sheetRows(wb, name) {
  return XLSX.utils.sheet_to_json(wb.Sheets[name] || {}, { defval: '' });
}

function parseEmptyWorkbook(wb) {
  const skuRows = sheetRows(wb, 'SKUs');
  const first = skuRows[0] || {};
  const pack = {
    skuSwitchingMode: first.skuSwitchingMode || 'total',
    communicationProtocol: normalizeProtocol(first.communicationProtocol || 'MQTT'),
    skuProduction: {},
    plcLogic: [],
    processAreas: {},
    dropped: [],
  };

  skuRows.forEach((r) => {
    if (!r.skuId) return;
    const volume = num(r.volume, 5000);
    const daily = num(r.dailyVolume, 500);
    pack.skuProduction[r.skuId] = {
      volume,
      dailyVolume: daily,
      minimumSimulationVolume: num(r.minimumSimulationVolume, volume),
      dailyMinimumVolume: num(r.dailyMinimumVolume, daily),
      dailyTarget: num(r.dailyTarget, daily),
      maximumSimulationVolume: num(r.maximumSimulationVolume, volume),
      defaultPercentage: 50,
    };
  });

  const paMap = {};
  sheetRows(wb, 'ProcessAreas').forEach((r) => {
    if (!r.skuId || !r.paId) return;
    const key = `${r.skuId}::${r.paId}`;
    if (!paMap[key]) {
      paMap[key] = {
        skuId: r.skuId,
        id: r.paId,
        name: r.paName,
        skuName: r.skuId,
        skuDisplayName: r.skuDisplayName || r.skuId,
        outputType: r.outputType || 'discrete',
        isContinuous: String(r.isContinuous).toLowerCase() === 'true',
        wipBinCapacity: num(r.wipBinCapacity, 100),
        wipBins: [],
        machineries: [],
        skuData: {
          minSimulationVolume: num(pack.skuProduction[r.skuId]?.volume, 5000),
          dailyMinSimulationVolume: num(pack.skuProduction[r.skuId]?.dailyVolume, 500),
          defaultPercentage: 50,
          maximumSimulationVolume: num(pack.skuProduction[r.skuId]?.maximumSimulationVolume, 5000),
        },
      };
    }
  });

  const machineMap = {};
  const ensureMachine = (r) => {
    const key = `${r.skuId}::${r.paId}::${r.machineName}`;
    if (!machineMap[key]) {
      machineMap[key] = {
        skuId: r.skuId,
        paId: r.paId,
        id: r.machineId || inferMachineId(r.sensorId || r.actuatorId, r.machineName),
        name: r.machineName,
        capacity: 100,
        isGrouped: false,
        groupWith: '',
        batchSize: 1,
        inputSources: [],
        outputDestinations: [],
        sensors: [],
        actuators: [],
        mbpConfig: { type: '', sensors: {}, actuators: {} },
        ambp: {
          mttf: { enabled: false, distribution: 'weibull', beta: 1.5, eta: 50000, lambda: 0.00002 },
          liquidFlow: { enabled: false, distribution: 'normal', mean: 100, stdDev: 5, shape: 2, scale: 50 },
          energy: { enabled: false, distribution: 'normal', mean: 500, stdDev: 20, shape: 3, scale: 100, lambda: 0.00001 },
          quality: { enabled: false, distribution: 'binomial', trials: 100, probability: 0.02, lambda: 0.005 },
          supplyChain: { enabled: false, distribution: 'exponential', lambda: 0.0001, mean: 100, stdDev: 10 },
        },
      };
    }
    return machineMap[key];
  };

  sheetRows(wb, 'Sensors').forEach((r) => {
    if (!r.machineName || !r.sensorName) return;
    const machine = ensureMachine(r);
    if (r.machineId) machine.id = r.machineId;
    else if (!machine.id || machine.id === machine.name) {
      machine.id = inferMachineId(r.sensorId, r.machineName);
    }
    const from = num(r.from, 0);
    const to = num(r.to, 100);
    machine.sensors.push({
      id: r.sensorId || r.sensorName,
      name: r.sensorName,
      from,
      to,
      unit: r.unit || '',
      randomness: 5,
      errorRate: 0,
      behaviorType: 'random',
      linkedActuator: '',
      linkFunction: 'direct',
      linkParams: { multiplier: 1, offset: 0 },
      timePattern: 'linear',
      timeParams: { rate: 1, min: from, max: to },
      constantValue: null,
      enableFaults: false,
      faultProbability: 5,
      faultType: 'drift',
      faultParams: { driftAmount: 5, stuckValue: 0, noiseLevel: 2 },
    });
  });

  sheetRows(wb, 'Actuators').forEach((r) => {
    if (!r.machineName || !r.actuatorName) return;
    const machine = ensureMachine(r);
    if (r.machineId) machine.id = r.machineId;
    machine.actuators.push({
      id: r.actuatorId || r.actuatorName,
      name: r.actuatorName,
      from: num(r.from, 0),
      to: num(r.to, 100),
      unit: r.unit || '',
      motionType: 'linear',
      motionParams: {},
    });
  });

  Object.values(machineMap).forEach((machine) => {
    const paKey = `${machine.skuId}::${machine.paId}`;
    if (!paMap[paKey]) return;
    paMap[paKey].machineries.push(machine);
  });

  Object.values(paMap).forEach((pa) => {
    if (!pack.processAreas[pa.skuId]) pack.processAreas[pa.skuId] = [];
    pack.processAreas[pa.skuId].push(pa);
  });

  Object.keys(pack.processAreas).forEach((skuId) => {
    pack.processAreas[skuId].sort(sortById);
    pack.processAreas[skuId].forEach((pa) => {
      (pa.machineries || []).sort(sortById);
    });
  });

  return pack;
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
      constantValue: s.constantValue ?? null,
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

function applyDefaultSequentialFlow(areas, volume) {
  const orderedPas = areas.slice().sort(sortById);
  const flat = [];
  orderedPas.forEach((pa) => {
    const machines = (pa.machineries || []).slice().sort(sortById);
    machines.forEach((m) => flat.push({ pa, m }));
  });
  if (!flat.length) return;

  flat.forEach((entry, idx) => {
    const { pa, m } = entry;
    m.capacity = num(m.capacity, 100) || 100;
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

  const vol = num(volume, 5000);
  const firstPa = orderedPas[0];
  const lastPa = orderedPas[orderedPas.length - 1];
  if (firstPa && lastPa && firstPa !== lastPa) {
    firstPa.wipBins = [{ name: 'Process Start', capacity: vol, type: 'input' }];
    firstPa.wipBinCapacity = vol;
    lastPa.wipBins = [{ name: 'Process End', capacity: vol, type: 'finished' }];
    lastPa.wipBinCapacity = vol;
    orderedPas.slice(1, -1).forEach((pa) => {
      pa.wipBins = [];
      pa.wipBinCapacity = num(pa.wipBinCapacity, 100);
    });
  } else if (firstPa) {
    firstPa.wipBins = [
      { name: 'Process Start', capacity: vol, type: 'input' },
      { name: 'Process End', capacity: vol, type: 'finished' },
    ];
    firstPa.wipBinCapacity = vol;
  }
}

function fillMachineBpAndRules(skuId, pa, machine, ruleIdBase, rulesOut, machineIdx = 0) {
  const actuators = machine.actuators || [];
  const sensors = machine.sensors || [];
  const primaryAct = actuators[0] || null;
  const mName = String(machine.name || '');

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
      a.motionParams = {
        start: from,
        end: to,
        step: Math.max(0.1, Math.round(((to - from) / 20) * 10) / 10 || 1),
      };
    }
  });

  sensors.forEach((s, sIdx) => {
    const from = num(s.from, 0);
    const to = num(s.to, 100);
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

    const sName = String(s.name || '');
    // Contract heuristics: level/flow/temp → time-based; proximity → linked; else random.
    // FIX (self-loop): sensor0 is the rule condition sensor for primaryAct, so it must
    // NEVER be linked to primaryAct. Before, Rotary Rinser / High-Torque Capper had
    // Proximity Sensors linked (direct) to the actuator their own rules drive:
    // A1=0 -> S1=0 -> "lt" rule -> A1 false -> stays 0 forever (and for the rinser the
    // valve max 5 could never reach the gt 25 threshold anyway). Now sensor0 is an
    // independent sinusoidal signal over its own range.
    if (sIdx === 0 && primaryAct) {
      s.behaviorType = 'time-based';
      s.timePattern = 'sinusoidal';
      s.timeParams = { rate: Math.round((0.5 + (machineIdx % 10) / 10) * 100) / 100, min: from, max: to };
      s.linkedActuator = '';
      s.linkFunction = 'direct';
    } else if (/level|ultrasonic|flow|pressure|temperature|moisture/i.test(sName)) {
      s.behaviorType = 'time-based';
      s.timePattern = 'sinusoidal';
      s.linkedActuator = '';
      s.linkFunction = 'direct';
    } else if (primaryAct && /proximity|switch|encoder|presence/i.test(sName)) {
      // Linked is fine here: no rule uses this sensor to drive primaryAct.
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

  // Bottling heuristics: rinser/filler → liquidFlow; capper/motor → energy+mttf; filler → quality
  machine.ambp = {
    mttf: {
      enabled: /capper|motor|servo/i.test(mName),
      distribution: 'weibull',
      beta: 1.5,
      eta: 50000,
      lambda: 0.00002,
    },
    liquidFlow: {
      enabled: /rinser|filler|fill/i.test(mName),
      distribution: 'normal',
      mean: 100,
      stdDev: 5,
      shape: 2,
      scale: 50,
    },
    energy: {
      enabled: /capper|motor|servo|filler/i.test(mName),
      distribution: 'normal',
      mean: 500,
      stdDev: 20,
      shape: 3,
      scale: 100,
      lambda: 0.00001,
    },
    quality: {
      enabled: /filler|capper|seal/i.test(mName),
      distribution: 'binomial',
      trials: 100,
      probability: 0.02,
      lambda: 0.005,
    },
    supplyChain: {
      enabled: false,
      distribution: 'exponential',
      lambda: 0.0001,
      mean: 100,
      stdDev: 10,
    },
  };

  rebuildMbpConfig(machine);

  if (primaryAct && sensors[0]) {
    const sensor = sensors[0];
    const from = num(sensor.from);
    const to = num(sensor.to);
    // ON above 20 % of range, OFF below 10 % (10-20 % band = hysteresis, actuator holds).
    // Old "mid" used Math.round, so a 0..1 sensor got threshold 1 and "gt 1" never fired.
    const range = to - from;
    const onThr = Math.round((from + 0.2 * range) * 1000) / 1000;
    const offThr = Math.round((from + 0.1 * range) * 1000) / 1000;
    // Reference by id (runtime accepts id or name); robust to untrimmed live names.
    const sensorRef = sensor.id || sensor.name;
    const actuatorRef = primaryAct.id || primaryAct.name;
    const sensorLabel = sensor.name;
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
      comment: `${machine.name}: enable ${primaryAct.name} when ${sensorLabel} > ${onThr}`,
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
      comment: `${machine.name}: disable ${primaryAct.name} when ${sensorLabel} < ${offThr}`,
      isContinuous: false,
      wipBinCapacity: 100,
    });
  }
}

function fillPack(empty) {
  const pack = JSON.parse(JSON.stringify(empty));
  pack.skuSwitchingMode = pack.skuSwitchingMode || 'total';
  pack.communicationProtocol = normalizeProtocol(pack.communicationProtocol || 'MQTT');
  pack.plcLogic = [];
  pack.dropped = [
    'Auto-filled from EMPTY xlsx per Smart_Manufacturing_NodeRED_Config_Contract_for_AI.md.',
    'Catalog ids preserved; names trimmed (typo Decontaminationtion kept).',
    'Flow: sequential source-buffer Process Start → … → Process End.',
    'Rules: per machine first sensor > 20 % of range → first actuator true, < 10 % → false (by id).',
    'BP: first (rule) sensor time-based sinusoidal, never linked to the actuator its rule drives; other proximity sensors linked; level sensors sinusoidal; actuators linear.',
    'AMBP: rinser/filler liquidFlow; filler/capper quality; capper/filler energy; capper mttf.',
    'Protocol normalized to OPC-UA (EMPTY had "OPC UA").',
  ];

  let ruleId = Date.now();
  Object.entries(pack.processAreas || {}).forEach(([skuId, areas]) => {
    const prod = pack.skuProduction?.[skuId];
    const volume = num(prod?.volume, 5000);

    (areas || []).forEach((pa) => {
      pa.skuName = pa.skuName || skuId;
      pa.skuDisplayName = pa.skuDisplayName || skuId;
      pa.outputType = pa.outputType || 'discrete';
      pa.isContinuous = !!pa.isContinuous;
      pa.skuData = {
        minSimulationVolume: volume,
        dailyMinSimulationVolume: num(prod?.dailyVolume, 500),
        defaultPercentage: 50,
        maximumSimulationVolume: num(prod?.maximumSimulationVolume, volume),
      };
    });

    trimPlantNames(areas || []);
    applyDefaultSequentialFlow(areas || [], volume);

    let machineIdx = 0;
    (areas || []).forEach((pa) => {
      (pa.machineries || []).forEach((m) => {
        fillMachineBpAndRules(skuId, pa, m, ruleId, pack.plcLogic, machineIdx);
        machineIdx += 1;
        ruleId += 2;
      });
    });

    if (prod) {
      prod.minimumSimulationVolume = num(prod.minimumSimulationVolume, volume);
      prod.dailyMinimumVolume = num(prod.dailyMinimumVolume, prod.dailyVolume);
      prod.dailyTarget = num(prod.dailyTarget, prod.dailyVolume);
      prod.maximumSimulationVolume = num(prod.maximumSimulationVolume, volume);
      prod.defaultPercentage = num(prod.defaultPercentage, 50);
    }
  });

  return pack;
}

function packToWorkbook(pack) {
  const readme = [
    ['Smart Manufacturing pack for PLC Logic Import/Export'],
    ['Simulation', 'Automated Beverage Bottling Line'],
    ['Mode', 'FILLED (auto from EMPTY + contract defaults)'],
    ['Contract', 'industry-templates/Smart_Manufacturing_NodeRED_Config_Contract_for_AI.md'],
    ['Import', 'PLC Logic → Import xlsx/json on marked Industry Starter source plant'],
    [''],
    ['Notes'],
    ['Flow', 'Sequential source-buffer (Process Start → Rinser → Filler → Capper → Process End)'],
    ['Rules', 'Per machine: sensor0 > 20 % of range → A1 true, < 10 % → A1 false (sensor/actuator referenced by id)'],
    ['BP', 'Rule sensor (sensor0) time-based sinusoidal — no self-loop; other proximity sensors linked; level sinusoidal; actuators linear'],
    ['Protocol', pack.communicationProtocol],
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

console.log('Loading EMPTY xlsx…');
const emptyWb = XLSX.readFile(EMPTY_XLSX);
const empty = parseEmptyWorkbook(emptyWb);
console.log('SKUs', Object.keys(empty.processAreas), 'PAs', Object.values(empty.processAreas).map((a) => a.length));
console.log('Filling…');
const filled = fillPack(empty);
console.log('rules', filled.plcLogic.length, 'protocol', filled.communicationProtocol);
fs.writeFileSync(OUT_JSON, JSON.stringify(filled, null, 2));
console.log('Wrote', OUT_JSON, (fs.statSync(OUT_JSON).size / 1024).toFixed(1), 'KB');
console.log('Building xlsx…');
const wb = packToWorkbook(filled);
XLSX.writeFile(wb, OUT_XLSX);
console.log('Wrote', OUT_XLSX, (fs.statSync(OUT_XLSX).size / 1024).toFixed(1), 'KB');

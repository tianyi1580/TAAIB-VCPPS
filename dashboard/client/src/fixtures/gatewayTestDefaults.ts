import type { ProductionArea, SKU } from '../types/simulation';

/** Fresh simulation name on each apply — avoids gateway save-lock on repeat tests. */
export function newGatewayTestProcessName(): string {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(8, 14);
  return `GWT_${stamp}`;
}

type MachineSpec = {
  name: string;
  capacity: string;
  sensors: Array<{ name: string; type: string; unit: string; value?: number }>;
  actuators: Array<{ name: string; type?: string }>;
};

function makeSensor(
  name: string,
  machineName: string,
  processName: string,
  type: string,
  unit: string,
  value = 0,
) {
  return {
    id: '',
    name,
    type,
    unit,
    customUnit: '',
    range: [0, 100] as [number, number],
    frequency: 1,
    icon: 'BeakerIcon',
    process: processName.toLowerCase(),
    machine: machineName,
    value,
    minRange: 0,
    maxRange: 100,
    randomness: 0,
    errorRate: 0,
    role: '',
    default: [],
    location: '',
    mode: '',
    multiqty: 0,
  };
}

function makeActuator(name: string, machineName: string, processName: string, type = 'valve') {
  return {
    id: '',
    name,
    type,
    unit: '',
    customUnit: '',
    range: [0, 1] as [number, number],
    frequency: 1,
    process: processName.toLowerCase(),
    machine: machineName,
    icon: 'TagIcon',
    start: 0,
    end: 1,
    role: '',
    default: [],
    triggers: [] as [],
  };
}

function makeProcessArea(paId: string, name: string, description: string, machines: MachineSpec[]): ProductionArea {
  const sensors: ProductionArea['sensors'] = [];
  const actuators: ProductionArea['actuators'] = [];
  const machinaries = machines.map((m) => ({
    id: '',
    name: m.name,
    capacity: m.capacity,
  }));

  for (const machine of machines) {
    for (const s of machine.sensors) {
      sensors.push(makeSensor(s.name, machine.name, name, s.type, s.unit, s.value ?? 0));
    }
    for (const a of machine.actuators) {
      actuators.push(makeActuator(a.name, machine.name, name, a.type));
    }
  }

  return {
    id: paId,
    name,
    description,
    icon: 'BeakerIcon',
    sensors,
    actuators,
    machinaries,
  };
}

/** Mixing + green tire building (compound → ply → bead). */
function makeMixingBuildingPa(): ProductionArea {
  return makeProcessArea('P1', 'Mixing & Building', 'Rubber compound prep and green tire assembly', [
    {
      name: 'Compound Mixer',
      capacity: '120',
      sensors: [
        { name: 'Batch Temperature', type: 'temperature', unit: '°C', value: 95 },
        { name: 'Rotor Speed', type: 'speed', unit: 'rpm', value: 42 },
      ],
      actuators: [{ name: 'Compound Feed Valve', type: 'valve' }],
    },
    {
      name: 'Tire Builder',
      capacity: '80',
      sensors: [
        { name: 'Drum Position', type: 'position', unit: 'mm', value: 0 },
        { name: 'Ply Tension', type: 'force', unit: 'N', value: 120 },
      ],
      actuators: [{ name: 'Bead Clamp', type: 'clamp' }],
    },
  ]);
}

/** Curing press + final check (vulcanization, trim, QA). */
function makeCuringFinishingPa(): ProductionArea {
  return makeProcessArea('P2', 'Curing & Finishing', 'Vulcanization, trimming and quality inspection', [
    {
      name: 'Curing Press',
      capacity: '60',
      sensors: [
        { name: 'Mold Temperature', type: 'temperature', unit: '°C', value: 170 },
        { name: 'Curing Pressure', type: 'pressure', unit: 'bar', value: 12 },
      ],
      actuators: [{ name: 'Heat Zone', type: 'heater' }],
    },
    {
      name: 'Inspection Station',
      capacity: '100',
      sensors: [
        { name: 'Tread Profile', type: 'profile', unit: 'mm', value: 8 },
        { name: 'Uniformity Index', type: 'quality', unit: '%', value: 98 },
      ],
      actuators: [{ name: 'Reject Gate', type: 'gate' }],
    },
  ]);
}

function makeTireSku(id: string, name: string, volume: number): SKU {
  return {
    id,
    name,
    volume: String(volume),
    time: 0,
    dailyVolume: volume,
    defaultPercentage: 50,
    maximumSimulationVolume: 0,
    productionAreas: [makeMixingBuildingPa(), makeCuringFinishingPa()],
  };
}

function makeSiemensPlc(
  id: string,
  productionAreas: string[],
  skus: string[],
  templates: string,
) {
  return {
    id,
    type: 'Siemens',
    name: '',
    productionAreas,
    skus,
    protocol: 'Profinet',
    templates,
  };
}

/**
 * Tire-plant shaped defaults: 2 SKUs × 2 PAs × 2 machines, Siemens PLCs on P1/P2.
 * Hierarchical ids (P1M1S1…) are assigned on submit by CreateSimulation.
 */
export function buildGatewayTestDefaults() {
  const processName = newGatewayTestProcessName();
  const productionTarget = 2880;
  const perSku = Math.floor(productionTarget / 2);

  return {
    formData: {
      processName,
      simulationDescription: 'Gateway test — summer/winter tire line (mixing, building, curing, inspection)',
      skuType: '',
      target: productionTarget,
      productionTime: 1,
      productionTarget,
      selectedAreas: [] as string[],
      sensorValues: [],
      actuatorValues: [],
      percentages: [],
      multiplier: 1,
    },
    skuTypes: [
      makeTireSku('SKU1', 'Summer Tire', perSku),
      makeTireSku('SKU2', 'Winter Tire', perSku),
    ],
    plcs: [
      makeSiemensPlc('PLC1', ['P1'], ['SKU1', 'SKU2'], 'Sequencing Control'),
      makeSiemensPlc('PLC2', ['P2'], ['SKU1', 'SKU2'], 'State Machine Logic'),
    ],
  };
}

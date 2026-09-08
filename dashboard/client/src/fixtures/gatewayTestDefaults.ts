import type { ProductionArea, SKU } from '../types/simulation';

/** Fresh simulation name on each apply — avoids gateway save-lock on repeat creates. */
export function newGatewayTestProcessName(): string {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(8, 14);
  return `Tire_Line_${stamp}`;
}

/** Tire-plant fixture names (Tire_Line_HHMMSS) plus legacy GWT_HHMMSS. */
export function isGatewayTestSimulationName(name: unknown): boolean {
  const n = String(name || '').trim();
  return /^(Tire_Line_|GWT_)\d{6}$/i.test(n);
}

type SensorSpec = {
  name: string;
  type: string;
  unit: string;
  value?: number;
  minRange?: number;
  maxRange?: number;
  randomness?: number;
  errorRate?: number;
  location?: string;
  mode?: string;
};

type MachineSpec = {
  name: string;
  capacity: string;
  sensors: SensorSpec[];
  actuators: Array<{ name: string; type?: string }>;
};

function makeSensor(
  spec: SensorSpec,
  machineId: string,
  processName: string,
) {
  const minRange = spec.minRange ?? 0;
  const maxRange = spec.maxRange ?? 100;
  return {
    id: '',
    name: spec.name,
    type: spec.type,
    unit: spec.unit,
    customUnit: '',
    range: [minRange, maxRange] as [number, number],
    frequency: 1,
    icon: 'BeakerIcon',
    process: processName.toLowerCase(),
    machine: machineId,
    value: spec.value ?? minRange,
    minRange,
    maxRange,
    randomness: spec.randomness ?? 0,
    errorRate: spec.errorRate ?? 0,
    role: '',
    default: [],
    location: spec.location ?? 'Inside',
    mode: spec.mode ?? 'Single',
    multiqty: 0,
  };
}

function makeActuator(name: string, machineId: string, processName: string, type = 'valve') {
  return {
    id: '',
    name,
    type,
    unit: '',
    customUnit: '',
    range: [0, 1] as [number, number],
    frequency: 1,
    process: processName.toLowerCase(),
    machine: machineId,
    icon: 'TagIcon',
    start: 0,
    end: 1,
    role: '',
    default: [],
    triggers: [] as [],
  };
}

function makeProcessArea(paId: string, name: string, description: string, machines: MachineSpec[]): ProductionArea {
  const paPrefix = paId.toUpperCase();
  const processLower = name.toLowerCase();
  const sensors: ProductionArea['sensors'] = [];
  const actuators: ProductionArea['actuators'] = [];
  const machinaries = machines.map((m, i) => ({
    id: `${paPrefix}M${i + 1}`,
    name: m.name,
    capacity: m.capacity,
  }));

  const sensorCount: Record<string, number> = {};
  const actuatorCount: Record<string, number> = {};

  machines.forEach((machine, mi) => {
    const machId = `${paPrefix}M${mi + 1}`;

    for (const s of machine.sensors) {
      sensorCount[machId] = (sensorCount[machId] || 0) + 1;
      sensors.push({
        ...makeSensor(s, machId, name),
        id: `${machId}S${sensorCount[machId]}`,
        machine: machId,
        process: processLower,
      });
    }
    for (const a of machine.actuators) {
      actuatorCount[machId] = (actuatorCount[machId] || 0) + 1;
      actuators.push({
        ...makeActuator(a.name, machId, name, a.type),
        id: `${machId}A${actuatorCount[machId]}`,
        machine: machId,
        process: processLower,
      });
    }
  });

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
        {
          name: 'Batch Temperature',
          type: 'temperature',
          unit: '°C',
          value: 95,
          minRange: 85,
          maxRange: 105,
          randomness: 3,
          errorRate: 0.5,
          location: 'Inside',
        },
        {
          name: 'Rotor Speed',
          type: 'speed',
          unit: 'rpm',
          value: 42,
          minRange: 35,
          maxRange: 50,
          randomness: 2,
          errorRate: 0.3,
          location: 'Inside',
        },
      ],
      actuators: [{ name: 'Compound Feed Valve', type: 'valve' }],
    },
    {
      name: 'Tire Builder',
      capacity: '80',
      sensors: [
        {
          name: 'Drum Position',
          type: 'position',
          unit: 'mm',
          value: 250,
          minRange: 0,
          maxRange: 500,
          randomness: 1,
          errorRate: 0.2,
          location: 'Inside',
        },
        {
          name: 'Ply Tension',
          type: 'force',
          unit: 'N',
          value: 120,
          minRange: 100,
          maxRange: 150,
          randomness: 5,
          errorRate: 0.4,
          location: 'Input',
        },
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
        {
          name: 'Mold Temperature',
          type: 'temperature',
          unit: '°C',
          value: 170,
          minRange: 165,
          maxRange: 175,
          randomness: 2,
          errorRate: 0.3,
          location: 'Inside',
        },
        {
          name: 'Curing Pressure',
          type: 'pressure',
          unit: 'bar',
          value: 12,
          minRange: 10,
          maxRange: 14,
          randomness: 1,
          errorRate: 0.2,
          location: 'Inside',
        },
      ],
      actuators: [{ name: 'Heat Zone', type: 'heater' }],
    },
    {
      name: 'Inspection Station',
      capacity: '100',
      sensors: [
        {
          name: 'Tread Profile',
          type: 'profile',
          unit: 'mm',
          value: 8,
          minRange: 7,
          maxRange: 9,
          randomness: 0.5,
          errorRate: 0.1,
          location: 'Outside',
        },
        {
          name: 'Uniformity Index',
          type: 'quality',
          unit: '%',
          value: 98,
          minRange: 95,
          maxRange: 100,
          randomness: 1,
          errorRate: 0.2,
          location: 'Outside',
        },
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
 * Hierarchical ids (P1M1S1…) are part of the fixture data — no CreateSimulation logic changes.
 */
export function buildGatewayTestDefaults() {
  const processName = newGatewayTestProcessName();
  const productionTarget = 2880;
  const perSku = Math.floor(productionTarget / 2);

  return {
    formData: {
      processName,
      simulationDescription: 'Passenger tire plant: mixing and building, then curing and inspection. SKUs are summer and winter tires.',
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

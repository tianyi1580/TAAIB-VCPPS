import type { ProductionArea, SKU } from '../types/simulation';

/** Fresh simulation name on each apply — avoids gateway save-lock on repeat tests. */
export function newGatewayTestProcessName(): string {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(8, 14);
  return `GWT_${stamp}`;
}

function makeProcessArea(name: string): ProductionArea {
  return {
    id: 'P1',
    name,
    description: 'Gateway test process area',
    icon: 'BeakerIcon',
    sensors: [
      {
        id: 'P1M1S1',
        name: 'Temperature',
        type: 'temperature',
        unit: '°C',
        customUnit: '',
        range: [0, 100] as [number, number],
        frequency: 1,
        icon: 'BeakerIcon',
        process: name.toLowerCase(),
        machine: 'P1M1',
        value: 25,
        minRange: 0,
        maxRange: 100,
        randomness: 0,
        errorRate: 0,
        role: '',
        default: [],
        location: '',
        mode: '',
        multiqty: 0,
      },
    ],
    actuators: [
      {
        id: 'P1M1A1',
        name: 'Valve',
        type: 'valve',
        unit: '',
        customUnit: '',
        range: [0, 1] as [number, number],
        frequency: 1,
        process: name.toLowerCase(),
        machine: 'P1M1',
        icon: 'TagIcon',
        start: 0,
        end: 1,
        role: '',
        default: [],
        triggers: [] as [],
      },
    ],
    machinaries: [
      { id: 'P1M1', name: 'Machine1', capacity: '100' },
    ],
  } as ProductionArea;
}

function makeSku(id: string, name: string, volume: number, paName: string): SKU {
  return {
    id,
    name,
    volume: String(volume),
    time: 0,
    dailyVolume: volume,
    defaultPercentage: 50,
    maximumSimulationVolume: 0,
    productionAreas: [makeProcessArea(paName)],
  };
}

/** Minimal 2-SKU / 1-PA simulation — enough for ~30 gateway tasks. */
export function buildGatewayTestDefaults() {
  const processName = newGatewayTestProcessName();
  const productionTarget = 2880;
  const perSku = Math.floor(productionTarget / 2);

  return {
    formData: {
      processName,
      simulationDescription: 'Auto-filled gateway test simulation (B3 dev defaults)',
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
      makeSku('SKU1', 'test', perSku, 'mixing'),
      makeSku('SKU2', 'winter', perSku, 'packing'),
    ],
    plcs: [] as any[],
  };
}

export interface SKU {
  id: string;
  name: string;
  volume: string;
  time?:number;
  dailyVolume: number;
  defaultPercentage: number;
  maximumSimulationVolume:number;
  productionAreas: ProductionArea[];
}

export interface Sensor {
  id: string;
  name: string;
  type: string;
  customUnit:string;
  unit: string;
  range: [number, number];
  frequency: number;
  icon: string;
  process?:string;
  value?: number;
  minRange?: number;
  machine?:string;
  maxRange?: number;
  randomness?: number;
  errorRate?: number;
  location?:string;
  role?: String;
  mode?:string;
  multiqty?:number;
  default?: SensorValue[];
}

export interface Actuator {
  id: string;
  name: string;
  unit: string;
  customUnit:string;
  range: [number, number];
  frequency: number;
  process?:string;
  machine?:string;
  icon: string;
  start?: number;
  role?: String;
  end?: number;
  default?: ActuatorValue[];
  type?: string;
  triggers:[]
}

export interface ProductionArea {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  sensors: Sensor[];
  actuators: Actuator[];
  status?: 'running' | 'stopped';
  downtimePercentage?: number;
  errorRate?: number;
  machinaries?: any[];
}

export interface SensorValue {
  skuID: string;
  start: number;
  end: number;
  randomness: number;
  errorRate: number;
}

export interface ActuatorValue {
  skuID: string;
  start: number;
  end: number;
}

export interface SimulationFormData {
  processName: string;
  simulationDescription: string;
  skuType: string;
  target: number | null;
  productionTime: number | null;
  selectedArea: string;
  sensorValues: Record<string, SensorValue>[];
  actuatorValues: Record<string, ActuatorValue>[];
  multiplier: number | null;
  percentages: number[];
  selectedAreas: string[];
}

export interface ProductionProcess {
  id: string;
  skuName: string;
  runtime: number;
  downtime: number;
  target: number;
  currentOutput: number;
  allotedHours: number;
  errorRate: number;
  throughput: number;
  status: 'active' | 'completed' | 'paused';
  startTime: string;
  productionAreas: ProductionArea[];
}

export interface DraftListItem {
  _id: string;
  draftName: string;
  simulationName?: string;
  currentStep?: number;
  steps?: string[];
  updatedAt?: string;
  createdAt?: string;
}

export interface SimulationDraft {
  _id: string;
  userID: string;
  companyID: string;
  draftName: string;
  draftSchemaVersion: number;
  currentStep: number;
  steps: string[];
  simulationName?: string;
  simulationData: SKU[];
  plcs: any[];
  metadata?: {
    formData?: SimulationFormData;
    draftSavedAt?: string;
  };
  updatedAt?: string;
  createdAt?: string;
}

export interface SaveDraftRequest {
  draftId?: string;
  userID: string;
  companyID: string;
  draftName: string;
  draftSchemaVersion: number;
  currentStep: number;
  steps: string[];
  formData: SimulationFormData;
  skuTypes: SKU[];
  plcs: any[];
}

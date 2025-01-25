import type { SKU, ProductionArea, SensorValue, ActuatorValue } from '../types/simulation'

// SKU definitions
export const skuTypes: SKU[] = [
  { id: 'SKU1', name: 'Passenger Tire', volume: '4,000 tires', dailyVolume: 4000, defaultPercentage: 20 },
  { id: 'SKU2', name: 'Truck Tire', volume: '6,000 tires', dailyVolume: 6000, defaultPercentage: 20 },
  { id: 'SKU3', name: 'Off-Road Tire', volume: '3,000 tires', dailyVolume: 3000, defaultPercentage: 20 },
  { id: 'SKU4', name: 'High-Performance Tire', volume: '4,500 tires', dailyVolume: 4500, defaultPercentage: 20 },
  { id: 'SKU5', name: 'All-Terrain Tire', volume: '2,000 tires', dailyVolume: 2000, defaultPercentage: 20 }
]

// Production areas and their sensors/actuators
export const productionAreas: ProductionArea[] = [
  {
    id: 'mixing',
    name: 'Process Area 1: <h5 class="text-gray-300">Mixing</h5>',
    description: 'Raw material mixing and preparation process',
    icon: 'BeakerIcon',
    sensors: [
      {
        id: 'S1',
        name: 'Weight Sensor',
        type: 'Load Cell',
        unit: 'kg',
        range: [0, 50], 
        frequency: 1,
        icon: 'ScaleIcon',
        role: 'Controls raw material weight, essential for mixture accuracy.',
        default : [
          {skuID:"SKU1",start:41,end:42,randomness:0,errorRate:0},
          {skuID:"SKU2",start:62,end:65,randomness:0,errorRate:0},
          {skuID:"SKU3",start:41,end:43,randomness:0,errorRate:0},
          {skuID:"SKU4",start:52,end:54,randomness:0,errorRate:0},
          {skuID:"SKU5",start:31,end:32,randomness:0,errorRate:0},
        ],
      }, 
      {
        id: 'S2',
        name: 'Temperature Sensor',
        type: 'Thermocouple',
        unit: '°C',
        range: [0, 200],
        frequency: 1,
        icon: 'FireIcon',
        role: 'Monitors temperature during mixing, crucial for consistent material texture.',
        default : [
          {skuID:"SKU1",start:182,end:185,randomness:0,errorRate:0},
          {skuID:"SKU2",start:202,end:208,randomness:0,errorRate:0},
          {skuID:"SKU3",start:151,end:154,randomness:0,errorRate:0},
          {skuID:"SKU4",start:182,end:186,randomness:0,errorRate:0},
          {skuID:"SKU5",start:121,end:123,randomness:0,errorRate:0},
        ]
      }
    ],
    actuators: [
      {
        id: 'A1',
        name: 'Conveyor Motor',
        unit: 'rpm',
        range: [0, 1000],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Controls material flow to the mixing process, impacting overall throughput.',
        default : [
          {skuID:"SKU1",start:90,end:95},
          {skuID:"SKU2",start:88,end:92},
          {skuID:"SKU3",start:92,end:96},
          {skuID:"SKU4",start:89,end:93},
          {skuID:"SKU5",start:90,end:94},
        ],
      },
      {
        id: 'A2',
        name: 'Mixing Motor',
        unit: 'rpm',
        range: [0, 1000],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Drives the mixing process, directly impacting mixture consistency and throughput.',
        default : [
          {skuID:"SKU1",start:930,end:960},
          {skuID:"SKU2",start:945,end:955},
          {skuID:"SKU3",start:940,end:950},
          {skuID:"SKU4",start:950,end:965},
          {skuID:"SKU5",start:985,end:990},
        ],
      }
    ]
  },
  {
    id: 'curing',
    name: 'Process Area 2: <h5 class="text-gray-300">Curing</h5>',
    description: 'Curing process to harden the material',
    icon: 'FireIcon',
    sensors: [
      {
        id: 'S6',
        name: 'Level Sensor',
        type: 'Ultrasonic Sensor',
        unit: 'bar',
        range: [0, 1000],
        frequency: 1,
        icon: 'TagIcon',
        role: 'Monitores curing process level to ensure consistent product quality.',
        default : [
          {skuID:"SKU1",start:505,end:515,randomness:0,errorRate:0},
          {skuID:"SKU2",start:604,end:612,randomness:0,errorRate:0},
          {skuID:"SKU3",start:403,end:408,randomness:0,errorRate:0},
          {skuID:"SKU4",start:505,end:510,randomness:0,errorRate:0},
          {skuID:"SKU5",start:301,end:305,randomness:0,errorRate:0},
        ]
      },
      {
        id: 'S7',
        name: 'Flow Sensor',
        type: 'Magnetic Flow Meter',
        unit: 'liters/minute',
        range: [0, 100],
        frequency: 1,
        icon: 'TruckIcon',
        role: 'Verifies material flow, maintaining consistent curing conditions.',
        default : [
          {skuID:"SKU1",start:51,end:54,randomness:0,errorRate:0},
          {skuID:"SKU2",start:62,end:65,randomness:0,errorRate:0},
          {skuID:"SKU3",start:41,end:43,randomness:0,errorRate:0},
          {skuID:"SKU4",start:63,end:64,randomness:0,errorRate:0},
          {skuID:"SKU5",start:31,end:32,randomness:0,errorRate:0},
        ]
      }
    ],
    actuators: [
      {
        id: 'A3',
        name: 'Curing Press Hydraulic Cylinder',
        unit: 'bar',
        range: [0, 100],
        frequency: 10,
        icon: 'ArrowPathIcon',
        role: 'Applies curing pressure, impacting tire quality and overall throughput.',
        default : [
          {skuID:"SKU1",start:90,end:93},
          {skuID:"SKU2",start:93,end:96},
          {skuID:"SKU3",start:94,end:95},
          {skuID:"SKU4",start:92,end:96},
          {skuID:"SKU5",start:93,end:95},
        ],
      },
      {
        id: 'A4',
        name: 'Tire Building Robot',
        unit: 'pieces/hour',
        range: [0, 100],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Automates tire building, directly impacting throughput and product consistency.',
        default : [
          {skuID:"SKU1",start:91,end:94},
          {skuID:"SKU2",start:92,end:93},
          {skuID:"SKU3",start:94,end:96},
          {skuID:"SKU4",start:93,end:98},
          {skuID:"SKU5",start:95,end:96},
        ],
      }
    ]
  },
  {
    id: 'inspection',
    name: 'Process Area 3: <h5 class="text-gray-300">Inspection</h5>',
    description: 'Inspection process for quality control',
    icon: 'MagnifyingGlassIcon',
    sensors: [
      {
        id: 'S11',
        name: 'Humidity Sensor',
        type: 'Humidity Sensor',
        unit: '%RH',
        range: [0, 100],
        frequency: 1,
        icon: 'BeakerIcon',
        role: 'Monitors ambient humidity, ensuring suitable inspection conditions.',
        default : [
          {skuID:"SKU1",start:51,end:53,randomness:0,errorRate:0},
          {skuID:"SKU2",start:62,end:65,randomness:0,errorRate:0},
          {skuID:"SKU3",start:41,end:42,randomness:0,errorRate:0},
          {skuID:"SKU4",start:52,end:54,randomness:0,errorRate:0},
          {skuID:"SKU5",start:31,end:32,randomness:0,errorRate:0},
        ]
      },
      {
        id: 'S12',
        name: 'Pressure Sensor',
        type: 'Pressure Transducer',
        unit: 'bar',
        range: [0, 10],
        frequency: 10,
        icon: 'TagIcon',
        role: 'Checks final product pressure, helping detect defects before further processing.',
        default : [
          {skuID:"SKU1",start:5.1,end:5.2,randomness:0,errorRate:0},
          {skuID:"SKU2",start:6.2,end:6.4,randomness:0,errorRate:0},
          {skuID:"SKU3",start:4.1,end:4.3,randomness:0,errorRate:0},
          {skuID:"SKU4",start:5.1,end:5.3,randomness:0,errorRate:0},
          {skuID:"SKU5",start:3.1,end:3.2,randomness:0,errorRate:0},
        ]
      }
    ],
    actuators: [
      {
        id: 'A5',
        name: 'Inspection Light',
        unit: 'lux',
        range: [0, 10000],
        frequency: 1,
        icon: 'FireIcon',
        role: 'Provides adequate lighting for inspection, ensuring quality control and minimizing errors.',
        default : [
          {skuID:"SKU1",start:9000,end:9500},
          {skuID:"SKU2",start:9250,end:9400},
          {skuID:"SKU3",start:9300,end:9425},
          {skuID:"SKU4",start:9125,end:9650},
          {skuID:"SKU5",start:9675,end:9900},
        ],
      },
      {
        id: 'A6',
        name: 'Cooling Fan',
        unit: 'rpm',
        range: [0, 1000],
        frequency: 1,
        icon: 'FireIcon',
        role: 'Controls cooling, maintaining suitable inspection conditions and product quality.',
        default : [
          {skuID:"SKU1",start:960,end:975},
          {skuID:"SKU2",start:935,end:980},
          {skuID:"SKU3",start:950,end:965},
          {skuID:"SKU4",start:925,end:940},
          {skuID:"SKU5",start:955,end:985},
        ],
      }
    ]
  },
  {
    id: 'markingPackaging',
    name: 'Process Area 4: <h5 class="text-gray-300">Packaging</h5>',
    description: 'Marking and packaging process',
    icon: 'TruckIcon',
    sensors: [
      {
        id: 'S1',
        name: 'Weight Sensor',
        type: 'Load Cell',
        unit: 'kg',
        range: [0, 50],
        frequency: 1,
        icon: 'ScaleIcon',
        role: 'Confirms correct weight before packaging, ensuring product consistency.',
        default : [
          {skuID:"SKU1",start:41,end:42,randomness:0,errorRate:0},
          {skuID:"SKU2",start:62,end:65,randomness:0,errorRate:0},
          {skuID:"SKU3",start:41,end:43,randomness:0,errorRate:0},
          {skuID:"SKU4",start:52,end:54,randomness:0,errorRate:0},
          {skuID:"SKU5",start:31,end:32,randomness:0,errorRate:0},
        ]
      },
      {
        id: 'S2',
        name: 'Temperature Sensor',
        type: 'Thermocouple',
        unit: '°C',
        range: [0, 200],
        frequency: 1,
        icon: 'FireIcon',
        role: 'Monitors temperature to verify that product conditions meet packaging standards.',
        default : [
          {skuID:"SKU1",start:182,end:185,randomness:0,errorRate:0},
          {skuID:"SKU2",start:202,end:208,randomness:0,errorRate:0},
          {skuID:"SKU3",start:151,end:154,randomness:0,errorRate:0},
          {skuID:"SKU4",start:182,end:186,randomness:0,errorRate:0},
          {skuID:"SKU5",start:121,end:123,randomness:0,errorRate:0},
        ]
      }
    ],
    actuators: [
      {
        id: 'A14',
        name: 'Marking System',
        unit: 'characters/second',
        range: [0, 100],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Automates tire marking, ensuring product traceability and compliance.',
        default : [
          {skuID:"SKU1",start:96,end:98},
          {skuID:"SKU2",start:92,end:95},
          {skuID:"SKU3",start:93,end:94},
          {skuID:"SKU4",start:91,end:97},
          {skuID:"SKU5",start:95,end:99},
        ],
      },
      {
        id: 'A15',
        name: 'Packaging System',
        unit: 'packages/minute',
        range: [0, 100],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Controls packaging rate, directly affecting throughput and delivery schedule.',
        default : [
          {skuID:"SKU1",start:96,end:98},
          {skuID:"SKU2",start:92,end:95},
          {skuID:"SKU3",start:93,end:94},
          {skuID:"SKU4",start:91,end:97},
          {skuID:"SKU5",start:95,end:99},
        ],
      }
    ]
  },
  {
    id: 'finalInspectionShipping',
    name: 'Process Area 5: <h5 class="text-gray-300">Final Inspection</h5>',
    description: 'Final inspection and shipping process',
    icon: 'TruckIcon',
    sensors: [
      {
        id: 'S8',
        name: 'Acidity Sensor',
        type: 'pH Sensor',
        unit: 'pH',
        range: [0, 14],
        frequency: 1,
        icon: 'FireIcon',
        role: 'Monitors acidity levels, ensuring product quality and compliance.',
        default : [
          {skuID:"SKU1",start:52,end:55,randomness:0,errorRate:0},
          {skuID:"SKU2",start:63,end:66,randomness:0,errorRate:0},
          {skuID:"SKU3",start:51,end:53,randomness:0,errorRate:0},
          {skuID:"SKU4",start:62,end:65,randomness:0,errorRate:0},
          {skuID:"SKU5",start:41,end:42,randomness:0,errorRate:0},
        ]
      },
      {
        id: 'S9',
        name: 'Conductivity Sensor',
        type: 'Conductivity Sensor',
        unit: 'μS/cm',
        range: [0, 100],
        frequency: 1,
        icon: 'BeakerIcon',
        role: 'Verifies product condition, ensuring readiness for shipping.',
        default : [
          {skuID:"SKU1",start:53,end:54,randomness:0,errorRate:0},
          {skuID:"SKU2",start:62,end:65,randomness:0,errorRate:0},
          {skuID:"SKU3",start:52,end:55,randomness:0,errorRate:0},
          {skuID:"SKU4",start:61,end:66,randomness:0,errorRate:0},
          {skuID:"SKU5",start:42,end:43,randomness:0,errorRate:0},
        ]
      }
    ],
    actuators: [
      {
        id: 'A13',
        name: 'Tire Inspection System',
        unit: 'Pass/Fail',
        range: [0, 1], // 0: Fail, 1: Pass
        frequency: 1,
        icon: 'TagIcon',
        role: 'Final quality check, impacting overall product quality and compliance before shipping.',
        default : [
          {skuID:"SKU1",start:1,end:1},
          {skuID:"SKU2",start:1,end:1},
          {skuID:"SKU3",start:1,end:1},
          {skuID:"SKU4",start:1,end:1},
          {skuID:"SKU5",start:1,end:1},
        ],
      },
      {
        id: 'A14',
        name: 'Marking System',
        unit: 'characters/second',
        range: [0, 100],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Automates tire marking, ensuring product traceability and compliance.',
        default : [
          {skuID:"SKU1",start:96,end:98},
          {skuID:"SKU2",start:92,end:95},
          {skuID:"SKU3",start:93,end:94},
          {skuID:"SKU4",start:91,end:97},
          {skuID:"SKU5",start:95,end:99},
        ],
      },
      {
        id: 'A15',
        name: 'Packaging System',
        unit: 'packages/minute',
        range: [0, 100],
        frequency: 1,
        icon: 'ArrowPathIcon',
        role: 'Controls packaging rate, directly affecting throughput and delivery schedule.',
        default : [
          {skuID:"SKU1",start:96,end:98},
          {skuID:"SKU2",start:92,end:95},
          {skuID:"SKU3",start:93,end:94},
          {skuID:"SKU4",start:91,end:97},
          {skuID:"SKU5",start:95,end:99},
        ],
      }
    ]
  }
]

export const defaultSensorValue: SensorValue = {
  skuID: '',
  start: 0,
  end: 0,
  randomness: 0,
  errorRate: 0
}

export const defaultActuatorValue: ActuatorValue = {
  skuID: '',
  start: 0,
  end: 0
}

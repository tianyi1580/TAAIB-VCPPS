export const mockSimulations: any[] = [
  {
    id: '1',
    skuName: 'T-2000 All Season',
    runtime: 48,
    downtime: 2,
    target: 1000,
    currentOutput: 850,
    allotedHours: 72,
    errorRate: 1.2,
    throughput: 20,
    status: 'active',
    startTime: '2024-02-20T08:00:00',
    productionAreas: [
      {
        id: '1',
        name: 'Mixing Area',
        status: 'running',
        downtimePercentage: 2,
        errorRate: 1,
        sensors: [
          {
            id: '1',
            name: 'Temperature Sensor',
            value: 150,
            unit: '°C',
            type: 'Temperature',
            minRange: 140,
            maxRange: 160,
            randomness: 5,
            errorRate: 0.5
          },
          {
            id: '2',
            name: 'Pressure Sensor',
            value: 2.5,
            unit: 'bar',
            type: 'Pressure',
            minRange: 2,
            maxRange: 3,
            randomness: 0.2,
            errorRate: 0.3
          }
        ]
      },
      {
        id: '2',
        name: 'Extrusion Area',
        status: 'running',
        downtimePercentage: 0,
        errorRate: 0.5,
        sensors: [
          {
            id: '3',
            name: 'Speed Sensor',
            value: 100,
            unit: 'rpm',
            type: 'Speed',
            minRange: 90,
            maxRange: 110,
            randomness: 5,
            errorRate: 0.2
          }
        ]
      }
    ]
  },
  {
    id: '2',
    skuName: 'P-500 Performance',
    runtime: 24,
    downtime: 1,
    target: 500,
    currentOutput: 320,
    allotedHours: 48,
    errorRate: 0.8,
    throughput: 15,
    status: 'active',
    startTime: '2024-02-20T10:00:00',
    productionAreas: [
      {
        id: '1',
        name: 'Mixing Area',
        status: 'running',
        downtimePercentage: 1,
        errorRate: 0.5,
        sensors: [
          {
            id: '1',
            name: 'Temperature Sensor',
            value: 155,
            unit: '°C',
            type: 'Temperature',
            minRange: 145,
            maxRange: 165,
            randomness: 5,
            errorRate: 0.3
          }
        ]
      }
    ]
  },
  {
    id: '3',
    skuName: 'W-100 Winter',
    runtime: 12,
    downtime: 0,
    target: 300,
    currentOutput: 300,
    allotedHours: 24,
    errorRate: 0.5,
    throughput: 25,
    status: 'completed',
    startTime: '2024-02-19T14:00:00',
    productionAreas: [
      {
        id: '1',
        name: 'Mixing Area',
        status: 'stopped',
        downtimePercentage: 0,
        errorRate: 0.5,
        sensors: [
          {
            id: '1',
            name: 'Temperature Sensor',
            value: 148,
            unit: '°C',
            type: 'Temperature',
            minRange: 140,
            maxRange: 160,
            randomness: 5,
            errorRate: 0.2
          }
        ]
      }
    ]
  }
];
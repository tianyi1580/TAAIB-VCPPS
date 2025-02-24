import type {   SensorValue, ActuatorValue } from '../types/simulation'

// SKU definitions


// Production areas and their sensors/actuators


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

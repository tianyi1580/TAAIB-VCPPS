import type { WorkflowScopeSelection } from '../types'

const MODEL_LABELS: Record<string, string> = {
  LIVE_INFLUX_IF: 'Live anomaly model',
  LIVE_INFLUX_IF_UNAVAILABLE: 'Anomaly model unavailable',
  LIVE_HEURISTIC: 'Live telemetry estimate',
  DISABLED: 'Not enabled for this run',
  GLOBAL: 'Standard baseline model',
}

const POLICY_LABELS: Record<string, string> = {
  conservative: 'Conservative safety policy',
  balanced: 'Balanced operations policy',
  high_sensitivity: 'High-sensitivity safety policy',
  influx_native: 'Live operating policy',
  live: 'Live operating policy',
  session_selection: 'Selection-based policy',
}

const PLANT_LABELS: Record<string, string> = {
  'vcpps-grain-atlanta': 'Grain & Cereals Facility - Atlanta',
  'vcpps-milling-berlin': 'Milling Plant - Berlin',
  'vcpps-packaging-dubai': 'Packaging Hub - Dubai',
  'vcpps-baking-milan': 'Baking Complex - Milan',
  'marek-4': 'Marek 4',
  'bottle-test-example': 'Bottle Test Example',
}

export function humanizeIdentifier(value?: string | null): string {
  const raw = (value ?? '').trim()
  if (!raw) return 'Not available'
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

export function shortRunLabel(runId?: string | null): string {
  const raw = (runId ?? '').trim()
  if (!raw) return 'No active run'
  if (raw.length <= 10) return raw
  return raw.slice(0, 10)
}

export function displayModelLabel(model?: string | null): string {
  const raw = (model ?? '').trim()
  if (!raw) return 'Operational model'
  return MODEL_LABELS[raw] ?? humanizeIdentifier(raw)
}

export function displayPolicyLabel(policy?: string | null): string {
  const raw = (policy ?? '').trim()
  if (!raw) return 'Operational policy'
  const normalized = raw.toLowerCase()
  return POLICY_LABELS[normalized] ?? humanizeIdentifier(raw)
}

export function displayPlantLabel(vcppsId?: string | null): string {
  const raw = (vcppsId ?? '').trim()
  if (!raw) return 'Plant not selected'

  const normalized = raw.toLowerCase()
  if (PLANT_LABELS[normalized]) {
    return PLANT_LABELS[normalized]
  }

  const withoutPrefix = raw.replace(/^vcpps[-_\s]*/i, '')
  return humanizeIdentifier(withoutPrefix)
}

export function formatLocalDateTime(value?: string | null): string {
  const raw = (value ?? '').trim()
  if (!raw) return 'Not available'
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return raw
  return parsed.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function formatLocalTimeRange(startUtc?: string | null, endUtc?: string | null): string {
  const startRaw = (startUtc ?? '').trim()
  const endRaw = (endUtc ?? '').trim()
  if (!startRaw || !endRaw) return 'Not available'

  const start = new Date(startRaw)
  const end = new Date(endRaw)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${startRaw} to ${endRaw}`
  }

  const sameDay = start.toDateString() === end.toDateString()
  const startDate = start.toLocaleDateString([], { month: 'short', day: 'numeric' })
  const startTime = start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const endDate = end.toLocaleDateString([], { month: 'short', day: 'numeric' })
  const endTime = end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

  if (sameDay) {
    return `${startDate}, ${startTime} - ${endTime}`
  }
  return `${startDate}, ${startTime} - ${endDate}, ${endTime}`
}

export function formatWorkflowScopeSummary(scope?: WorkflowScopeSelection | null): string {
  if (!scope) return 'Workflow scope: all process areas and machines'

  const areaCount = scope.selectedProcessAreaIds?.length ?? 0
  const machineCount = scope.selectedMachineScopeKeys?.length ?? scope.selectedMachineIds?.length ?? 0
  const focus = (scope.focusedMachineId ?? '').trim()

  if (areaCount === 0 && machineCount === 0) {
    return 'Workflow scope: all process areas and machines'
  }

  const segments = [`Workflow scope: ${areaCount} process area${areaCount === 1 ? '' : 's'}`]
  segments.push(`${machineCount} machine${machineCount === 1 ? '' : 's'}`)
  if (focus) {
    segments.push(`focus ${humanizeIdentifier(focus)}`)
  }

  return segments.join(' | ')
}

/** Friendly name with the ID next to it, e.g. "Rotary Rinser (P1M1)". */
export function assetLabel(name?: string | null, id?: string | null): string {
  const text = (name ?? '').trim()
  const key = (id ?? '').trim()
  if (!text) return key
  if (!key) return text
  const token = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '')
  if (token(text) === token(key)) return key
  return text.endsWith(`(${key})`) ? text : `${text} (${key})`
}

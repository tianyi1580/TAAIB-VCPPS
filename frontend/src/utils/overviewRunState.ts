import type { ZoneCard } from '../types'

export type OverviewRunState =
  | 'loading-hierarchy'
  | 'loading-telemetry'
  | 'computing'
  | 'partial'
  | 'failure'
  | 'no-data'
  | 'ready'

export interface OverviewRunStateInput {
  hierarchyLoading: boolean
  hierarchyAreaCount: number
  dashboardLoading: boolean
  dashboardError: boolean
  computeInProgress: boolean
  computeFailed: boolean
  liveZoneCount: number
  hasModelOutput: boolean
}

export interface DocumentProcessArea {
  id: string
  label: string
  machine_count: number
  machine_ids?: string[]
}

export function isComputeFailureStatus(status: unknown, servedFromPrevious: unknown): boolean {
  if (servedFromPrevious === true) return true
  const normalized = String(status ?? '').trim().toLowerCase()
  if (!normalized) return false
  return normalized.includes('fail')
}

export function classifyOverviewRunState(input: OverviewRunStateInput): OverviewRunState {
  const waitingOnHierarchy = input.hierarchyLoading && input.hierarchyAreaCount === 0 && input.liveZoneCount === 0
  if (input.computeInProgress && (input.liveZoneCount > 0 || input.hasModelOutput)) return 'partial'
  if (input.computeInProgress && waitingOnHierarchy) return 'loading-hierarchy'
  if (input.computeInProgress) return 'computing'
  if ((input.dashboardError || input.computeFailed) && input.liveZoneCount === 0) return 'failure'
  if (input.liveZoneCount > 0 || input.hasModelOutput) return 'ready'
  if (waitingOnHierarchy) return 'loading-hierarchy'
  if (input.dashboardLoading) return 'loading-telemetry'
  return 'no-data'
}

export function documentProcessAreaCards(
  areas: DocumentProcessArea[],
  selectedAreaIds: string[] = [],
  selectedMachineIds: string[] = [],
): ZoneCard[] {
  const areaFilter = new Set(selectedAreaIds.map((id) => id.trim()).filter(Boolean))
  const machineFilter = new Set(selectedMachineIds.map((id) => id.trim()).filter(Boolean))
  const visible = areas.filter((area) => {
    if (areaFilter.size > 0) return areaFilter.has(area.id)
    if (machineFilter.size === 0) return true
    return (area.machine_ids ?? []).some((machineId) => machineFilter.has(machineId))
  })
  return visible.map((area) => {
    const machines = Number(area.machine_count) || 0
    const machineLabel = machines === 1 ? '1 machine' : `${machines} machines`
    return {
      zoneId: area.id,
      zoneName: String(area.label || area.id).trim() || area.id,
      statusLabel: 'Telemetry still computing',
      severity: 'pending',
      source: 'vcpps_document',
      alertsCount: 0,
      bullets: [
        `${machineLabel} on the vCPPS document.`,
        'Telemetry and model status load separately and fill this card when compute finishes.',
      ],
      updatedAt: '',
      throughput: 0,
    }
  })
}

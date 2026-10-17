import type { AgenticReviewRequestListResponse, BehaviorProfileResponse, DashboardResponse, HealthMonitoringResponse, ModelingContextContract, OptimizationComparisonResponse, PlantHierarchyResponse, PlantHierarchyV2Response, PlantMachineDetailResponse, PlantMachinePageResponse, PlantManifestResponse, PlantScopeKeyPageResponse, PlatformJsonObject, TenantsResponse, VCPPSContextResponse, VCPPSListResponse, VCPPSSimulationControlResponse, VCPPSSimulationStateResponse } from '../types'

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? ''

type ScopeQuery = Partial<Pick<ModelingContextContract, 'tenantId' | 'vcppsId' | 'streamId' | 'horizon' | 'sku' | 'skuMode' | 'skuValues' | 'runId' | 'workflowScope'>> & {
  selectedActionIds?: string[]
}

function toScopeParams(scope?: ScopeQuery): Record<string, string> | undefined {
  if (!scope) return undefined
  const params: Record<string, string> = {}
  if (scope.tenantId) params.tenantId = scope.tenantId
  if (scope.vcppsId) params.vcppsId = scope.vcppsId
  if (scope.streamId) params.streamId = scope.streamId
  if (scope.horizon) params.horizon = scope.horizon
  if (scope.sku) params.sku = scope.sku
  if (scope.skuMode) params.skuMode = scope.skuMode
  if (scope.skuValues?.length) params.skuValues = scope.skuValues.join(',')
  if (scope.runId) params.runId = scope.runId
  if (scope.workflowScope?.selectedProcessAreaIds?.length) {
    params.workflowProcessAreaIds = scope.workflowScope.selectedProcessAreaIds.join(',')
  }
  if (scope.workflowScope?.selectedMachineIds?.length) {
    params.workflowMachineIds = scope.workflowScope.selectedMachineIds.join(',')
  }
  if (scope.workflowScope?.selectedMachineScopeKeys?.length) {
    params.workflowMachineScopeKeys = scope.workflowScope.selectedMachineScopeKeys.join(',')
  }
  if (scope.workflowScope?.focusedMachineId) {
    params.workflowFocusedMachineId = scope.workflowScope.focusedMachineId
  }
  if (scope.workflowScope?.focusedMachineScopeKey) {
    params.workflowFocusedMachineScopeKey = scope.workflowScope.focusedMachineScopeKey
  }
  return Object.keys(params).length ? params : undefined
}

function normalizeTenantId(value?: string | null): string | null {
  const trimmed = (value ?? '').trim()
  return trimmed.length > 0 ? trimmed : null
}

export function getInheritedTenantId(): string | null {
  const query = new URLSearchParams(window.location.search)
  const queryTenant = normalizeTenantId(
    query.get('inheritedTenant')
    ?? query.get('tenantId')
    ?? query.get('tenant')
  )
  if (queryTenant) return queryTenant

  const envTenant = normalizeTenantId(import.meta.env.VITE_INHERITED_TENANT_ID)
  if (envTenant) return envTenant

  const runtime = (window as Window & { __TAAIB_SESSION__?: { tenantId?: string }; __TAAIB_TENANT_ID__?: string })
  return normalizeTenantId(runtime.__TAAIB_SESSION__?.tenantId ?? runtime.__TAAIB_TENANT_ID__)
}

function withTenantHeader(init: RequestInit | undefined, tenantId?: string): RequestInit {
  const resolved = normalizeTenantId(tenantId)
  if (!resolved) return init ?? {}
  const headers = new Headers(init?.headers)
  headers.set('X-TAAIB-Tenant-ID', resolved)
  return { ...(init ?? {}), headers }
}

function apiUrl(path: string, params?: Record<string, string>): string {
  const base = API_BASE ? API_BASE.replace(/\/$/, '') : ''
  const url = base ? `${base}${path}` : path
  if (params && Object.keys(params).length > 0) {
    return `${url}?${new URLSearchParams(params).toString()}`
  }
  return url
}

function resolveBackendSkuMode(mode: string | undefined, skuValues: string[]): 'single' | 'family' | 'all' {
  const raw = String(mode ?? '').trim().toLowerCase()
  if (raw === 'single' || raw === 'family' || raw === 'all') return raw
  if (raw === 'multi') {
    return skuValues.length > 1 ? 'all' : 'single'
  }
  return 'single'
}

async function parseApiError(res: Response): Promise<string> {
  let detail = res.statusText
  try {
    const body = await res.json()
    if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
  } catch {
    try { detail = await res.text() } catch { /* keep statusText */ }
  }
  return detail
}

async function fetchJsonOrThrow<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), init)
  if (!res.ok) {
    const detail = await parseApiError(res)
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function fetchDashboard(params?: Record<string, string>): Promise<DashboardResponse> {
  const res = await fetch(apiUrl('/api/dashboard', params))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function healthCheck(): Promise<boolean> {
  try {
    const res = await fetch(apiUrl('/health'))
    return res.ok
  } catch {
    return false
  }
}

export async function fetchBehaviorProfiles(assetId?: string, scope?: ScopeQuery): Promise<BehaviorProfileResponse> {
  const params: Record<string, string> = { ...(toScopeParams(scope) ?? {}) }
  if (assetId) params.asset_id = assetId
  const res = await fetch(apiUrl('/api/behavior-profiles', params))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function fetchHealthMonitoring(scope?: ScopeQuery): Promise<HealthMonitoringResponse> {
  const res = await fetch(apiUrl('/api/health-monitoring', toScopeParams(scope)))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function fetchOptimizationComparison(scope?: ScopeQuery): Promise<OptimizationComparisonResponse> {
  const params = { ...(toScopeParams(scope) ?? {}) }
  if (scope?.selectedActionIds?.length) {
    params.selectedActionIds = scope.selectedActionIds.join(',')
  }
  const res = await fetch(apiUrl('/api/optimization/comparison', params))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function refreshDashboardRun(scope?: ScopeQuery & { selectedDescriptiveModels?: string[] }): Promise<DashboardResponse> {
  const params: Record<string, string> = { ...(toScopeParams(scope) ?? {}) }
  params.refresh = 'true'
  if (scope?.selectedDescriptiveModels?.length) {
    params.selectedDescriptiveModels = scope.selectedDescriptiveModels.join(',')
  }
  const res = await fetch(apiUrl('/api/dashboard', params))
  if (!res.ok) {
    const detail = await parseApiError(res)
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function fetchPlantHierarchy(tenant: string, vcpps: string, sku?: string): Promise<PlantHierarchyResponse> {
  const params: Record<string, string> = { tenant, vcpps }
  if (sku) params.sku = sku

  const res = await fetch(apiUrl('/api/plant-hierarchy', params))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export type PlantHierarchyV2Query = {
  tenant: string
  vcpps: string
  sku?: string
  horizon?: string
  timeRangeStartUtc?: string
  timeRangeEndUtc?: string
  runId?: string
}

export async function fetchPlantHierarchyV2(query: PlantHierarchyV2Query): Promise<PlantHierarchyV2Response> {
  const params: Record<string, string> = {
    tenant: query.tenant,
    vcpps: query.vcpps,
  }
  if (query.sku) params.sku = query.sku
  if (query.horizon) params.horizon = query.horizon
  if (query.timeRangeStartUtc) params.timeRangeStartUtc = query.timeRangeStartUtc
  if (query.timeRangeEndUtc) params.timeRangeEndUtc = query.timeRangeEndUtc
  if (query.runId) params.runId = query.runId

  const res = await fetch(apiUrl('/api/plant-hierarchy/v2', params))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function fetchPlantManifest(query: PlantHierarchyV2Query): Promise<PlantManifestResponse> {
  const params: Record<string, string> = {
    tenant: query.tenant,
    vcpps: query.vcpps,
  }
  if (query.sku) params.sku = query.sku
  const res = await fetch(apiUrl('/api/plant-hierarchy/manifest', params))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function fetchPlantMachinePage(query: PlantHierarchyV2Query & {
  areaId: string
  cursor?: string
  revision?: string
  pageSize?: number
}): Promise<PlantMachinePageResponse> {
  const params: Record<string, string> = {
    tenant: query.tenant,
    vcpps: query.vcpps,
  }
  if (query.sku) params.sku = query.sku
  if (query.cursor) params.cursor = query.cursor
  if (query.revision) params.revision = query.revision
  if (query.pageSize) params.pageSize = String(query.pageSize)
  const res = await fetch(apiUrl(`/api/plant-hierarchy/areas/${encodeURIComponent(query.areaId)}/machines`, params))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function fetchPlantScopeKeys(query: PlantHierarchyV2Query & {
  cursor?: string
  revision?: string
  pageSize?: number
}): Promise<PlantScopeKeyPageResponse> {
  const params: Record<string, string> = {
    tenant: query.tenant,
    vcpps: query.vcpps,
    pageSize: String(query.pageSize || 100),
  }
  if (query.sku) params.sku = query.sku
  if (query.cursor) params.cursor = query.cursor
  if (query.revision) params.revision = query.revision
  const res = await fetch(apiUrl('/api/plant-hierarchy/scope-keys', params))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function fetchPlantMachineDetail(query: PlantHierarchyV2Query & {
  scopeKey: string
}): Promise<PlantMachineDetailResponse> {
  const params: Record<string, string> = {
    tenant: query.tenant,
    vcpps: query.vcpps,
    scopeKey: query.scopeKey,
  }
  if (query.sku) params.sku = query.sku
  const res = await fetch(apiUrl('/api/plant-hierarchy/machine', params))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function fetchVcppsList(tenantId?: string): Promise<VCPPSListResponse> {
  const params: Record<string, string> = {}
  if (tenantId) params.tenant_id = tenantId

  const res = await fetch(apiUrl('/api/vcpps-list', params), withTenantHeader(undefined, tenantId))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function fetchTenants(): Promise<TenantsResponse> {
  const inheritedTenant = getInheritedTenantId()
  const requestInit = withTenantHeader(undefined, inheritedTenant ?? undefined)
  const candidates = ['/api/companies', '/api/tenants', '/api/users']
  let lastNotFoundDetail = 'Not Found'

  for (const path of candidates) {
    const res = await fetch(apiUrl(path), requestInit)
    if (res.ok) {
      return res.json()
    }
    if (res.status === 404) {
      lastNotFoundDetail = await parseApiError(res)
      continue
    }
    const detail = await parseApiError(res)
    throw new Error(`API ${res.status}: ${detail}`)
  }

  throw new Error(`API 404: ${lastNotFoundDetail}`)
}

export async function fetchVcppsContext(vcppsId: string, tenantId?: string): Promise<VCPPSContextResponse> {
  const params: Record<string, string> = { vcppsId }
  if (tenantId) params.tenant_id = tenantId

  const res = await fetch(apiUrl('/api/vcpps-context', params), withTenantHeader(undefined, tenantId))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function fetchVcppsSimulationState(vcppsId: string, tenantId?: string): Promise<VCPPSSimulationStateResponse> {
  const params: Record<string, string> = { vcppsId }
  if (tenantId) params.tenant_id = tenantId

  const stateRouteCandidates = [
    '/api/vcpps-simulation-state',
    '/api/vcpps-simulation-status',
    '/api/simulation-status',
  ]

  let res: Response | null = null
  for (const route of stateRouteCandidates) {
    const attempt = await fetch(apiUrl(route, params), withTenantHeader(undefined, tenantId))
    if (attempt.status === 404) {
      continue
    }
    res = attempt
    break
  }

  if (!res) {
    return {
      vcpps_id: vcppsId,
      controls_available: false,
      source: 'unavailable',
      message: 'Simulation controls are unavailable in the current deployment mode.',
      warnings: ['Simulation status route is not available in this environment.'],
    }
  }

  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

async function controlVcppsSimulation(vcppsId: string, desiredState: 'running' | 'stopped', tenantId?: string): Promise<VCPPSSimulationControlResponse> {
  const endpointCandidates = desiredState === 'running'
    ? ['/api/vcpps-simulation/start', '/api/vcpps-simulation-start', '/api/simulation/start']
    : ['/api/vcpps-simulation/stop', '/api/vcpps-simulation-stop', '/api/simulation/stop']
  const payload: Record<string, string> = { vcppsId }
  if (tenantId) payload.tenantId = tenantId

  let res: Response | null = null
  for (const endpoint of endpointCandidates) {
    const attempt = await fetch(apiUrl(endpoint), withTenantHeader({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }, tenantId))
    if (attempt.status === 404) {
      continue
    }
    res = attempt
    break
  }

  if (!res) {
    return {
      vcpps_id: vcppsId,
      requested_state: desiredState,
      success: false,
      source: 'unavailable',
      message: 'Simulation control actions are unavailable in the current deployment mode.',
      warnings: ['Simulation control route is not available in this environment.'],
    }
  }

  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }

  return res.json()
}

export function startVcppsSimulation(vcppsId: string, tenantId?: string): Promise<VCPPSSimulationControlResponse> {
  return controlVcppsSimulation(vcppsId, 'running', tenantId)
}

export function stopVcppsSimulation(vcppsId: string, tenantId?: string): Promise<VCPPSSimulationControlResponse> {
  return controlVcppsSimulation(vcppsId, 'stopped', tenantId)
}

export type TelemetryWindowResponse = {
  source: 'live_timescale' | 'live_influx' | 'fallback'
  vcppsId: string
  available_start_utc?: string | null
  available_end_utc?: string | null
  row_count: number
  detail: string
}

export async function fetchTelemetryWindow(
  vcppsId: string,
  lookbackHours = 24,
  timeRangeStartUtc?: string,
  timeRangeEndUtc?: string,
): Promise<TelemetryWindowResponse> {
  const params: Record<string, string> = { vcppsId, lookbackHours: String(lookbackHours) }
  if (timeRangeStartUtc && timeRangeEndUtc) {
    params.timeRangeStartUtc = timeRangeStartUtc
    params.timeRangeEndUtc = timeRangeEndUtc
  }
  const res = await fetch(apiUrl('/api/telemetry-window', params))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

type ModelingContextApiRecord = {
  run_id: string
  tenant: string
  vcpps: string
  stream: string
  modeling_type: string
  goals: string[]
  selected_descriptive_models?: string[]
  agentic_enabled?: boolean
  horizon: string
  sku?: string
  sku_mode?: string
  sku_values?: string[]
  target_skus?: string[]
  time_window?: { start_utc?: string; end_utc?: string; label?: string }
  created_at: string
  storage_backend: string
  persistence_status: string
  notes?: string
  warnings?: string[]
}

export type ModelingContextHistoryItem = {
  run_id: string
  tenant: string
  vcpps: string
  stream: string
  modeling_type: string
  goals: string[]
  selected_descriptive_models?: string[]
  agentic_enabled?: boolean
  horizon: string
  sku?: string
  sku_mode?: string
  sku_values?: string[]
  created_at: string
  storage_backend: string
  persistence_status: string
}

type ModelingContextHistoryResponse = {
  tenant: string
  vcpps: string
  sessions: ModelingContextHistoryItem[]
  storage_backend: string
  retrieval_status: string
  warnings: string[]
}

export async function createModelingContext(ctx: ModelingContextContract, idempotencyKey?: string): Promise<ModelingContextContract> {
  const skuValues = ctx.skuValues?.length ? ctx.skuValues : (ctx.sku ? [ctx.sku] : [])
  const resolvedSkuMode = resolveBackendSkuMode(ctx.skuMode, skuValues)
  const payload = {
    tenant: ctx.tenantId,
    vcpps: ctx.vcppsId,
    stream: ctx.streamId,
    modeling_type: ctx.modelingTypeId,
    goals: ctx.modelingGoals ?? [],
    selected_descriptive_models: ctx.selectedDescriptiveModels ?? [],
    agentic_enabled: Boolean(ctx.agenticEnabled),
    horizon: ctx.horizon,
    sku: resolvedSkuMode === 'all' ? '' : (ctx.sku || skuValues[0] || ''),
    sku_mode: resolvedSkuMode,
    sku_values: skuValues,
    target_skus: ctx.targetSkus ?? skuValues,
    time_window: {
      start_utc: ctx.timeRangeStartUtc,
      end_utc: ctx.timeRangeEndUtc,
    },
    notes: ctx.notes,
    user_id: ctx.userId,
    user_display_name: ctx.userDisplayName,
    ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
  }

  const res = await fetch(apiUrl('/api/modeling-context'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }

  const record: ModelingContextApiRecord = await res.json()
  const resolvedSkuValues = record.sku_values?.length
    ? record.sku_values
    : (record.target_skus?.length ? record.target_skus : (record.sku ? [record.sku] : []))
  return {
    ...ctx,
    tenantId: record.tenant,
    vcppsId: record.vcpps,
    streamId: record.stream,
    modelingTypeId: record.modeling_type as ModelingContextContract['modelingTypeId'],
    modelingGoals: (record.goals ?? []) as ModelingContextContract['modelingGoals'],
    selectedDescriptiveModels: ((record.selected_descriptive_models ?? ctx.selectedDescriptiveModels ?? []) as ModelingContextContract['selectedDescriptiveModels']),
    agenticEnabled: (typeof record.agentic_enabled === 'boolean' ? record.agentic_enabled : Boolean(ctx.agenticEnabled)),
    horizon: record.horizon,
    sku: record.sku ?? (record.sku_mode === 'all' ? '' : (resolvedSkuValues[0] ?? ctx.sku)),
    skuMode: (record.sku_mode as ModelingContextContract['skuMode']) ?? resolvedSkuMode,
    skuValues: resolvedSkuValues,
    targetSkus: record.target_skus ?? resolvedSkuValues,
    timeRangeStartUtc: record.time_window?.start_utc ?? ctx.timeRangeStartUtc,
    timeRangeEndUtc: record.time_window?.end_utc ?? ctx.timeRangeEndUtc,
    runId: record.run_id,
    createdAt: record.created_at,
    storageBackend: record.storage_backend,
    persistenceStatus: record.persistence_status,
    contextWarnings: record.warnings ?? [],
    notes: record.notes,
  }
}

export async function fetchModelingContextHistory(tenant: string, vcpps: string, limit = 5): Promise<ModelingContextHistoryResponse> {
  const res = await fetch(apiUrl('/api/modeling-context/history', { tenant, vcpps, limit: String(limit) }))
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function deleteModelingContextSession(runId: string, tenant: string, vcpps: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/modeling-context/${encodeURIComponent(runId)}`, { tenant, vcpps }), {
    method: 'DELETE',
  })
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
}

export async function updateModelingContextMachineScope(
  runId: string,
  body: {
    tenant: string
    vcpps: string
    selectedProcessAreaIds: string[]
    selectedMachineIds: string[]
    selectedMachineScopeKeys: string[]
    focusedMachineId?: string
    focusedMachineScopeKey?: string
    coversWholePlant: boolean
  },
): Promise<{ recompute_status: string; machine_count: number; detail: string }> {
  const res = await fetch(apiUrl(`/api/modeling-context/${encodeURIComponent(runId)}/machine-scope`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    let detail = res.statusText
    try {
      const payload = await res.json()
      if (payload?.detail) detail = typeof payload.detail === 'string' ? payload.detail : JSON.stringify(payload.detail)
    } catch {
      try { detail = await res.text() } catch { /* keep statusText */ }
    }
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function patchVcppsRoot(vcppsId: string, payload: PlatformJsonObject): Promise<PlatformJsonObject> {
  return fetchJsonOrThrow<PlatformJsonObject>(`/api/vcpps/${encodeURIComponent(vcppsId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

export async function enableAiControlForWrites(vcppsId: string): Promise<PlatformJsonObject> {
  return patchVcppsRoot(vcppsId, { aiControl: 'yes' })
}

export async function fetchPlcRulesCatalog(vcppsId: string): Promise<PlatformJsonObject> {
  return fetchJsonOrThrow<PlatformJsonObject>(`/api/vcpps/${encodeURIComponent(vcppsId)}/plc-rules/catalog`)
}

export async function fetchPlcRules(vcppsId: string): Promise<PlatformJsonObject> {
  return fetchJsonOrThrow<PlatformJsonObject>(`/api/vcpps/${encodeURIComponent(vcppsId)}/plc-rules`)
}

export async function patchPlcRule(vcppsId: string, ruleId: string, payload: PlatformJsonObject): Promise<PlatformJsonObject> {
  return fetchJsonOrThrow<PlatformJsonObject>(
    `/api/vcpps/${encodeURIComponent(vcppsId)}/plc-rules/${encodeURIComponent(ruleId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  )
}

export async function fetchBpCatalog(vcppsId: string): Promise<PlatformJsonObject> {
  return fetchJsonOrThrow<PlatformJsonObject>(`/api/vcpps/${encodeURIComponent(vcppsId)}/bp/catalog`)
}

export async function fetchBpSnapshot(vcppsId: string): Promise<PlatformJsonObject> {
  return fetchJsonOrThrow<PlatformJsonObject>(`/api/vcpps/${encodeURIComponent(vcppsId)}/bp`)
}

export async function patchBpMachine(
  vcppsId: string,
  sku: string,
  processAreaId: string,
  machineId: string,
  payload: PlatformJsonObject,
): Promise<PlatformJsonObject> {
  return fetchJsonOrThrow<PlatformJsonObject>(
    `/api/vcpps/${encodeURIComponent(vcppsId)}/bp/${encodeURIComponent(sku)}/${encodeURIComponent(processAreaId)}/${encodeURIComponent(machineId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  )
}

export async function fetchAmbpCatalog(vcppsId: string): Promise<PlatformJsonObject> {
  return fetchJsonOrThrow<PlatformJsonObject>(`/api/vcpps/${encodeURIComponent(vcppsId)}/ambp/catalog`)
}

export async function fetchAmbpSnapshot(vcppsId: string): Promise<PlatformJsonObject> {
  return fetchJsonOrThrow<PlatformJsonObject>(`/api/vcpps/${encodeURIComponent(vcppsId)}/ambp`)
}

export async function patchAmbpMachine(
  vcppsId: string,
  sku: string,
  processAreaId: string,
  machineId: string,
  payload: PlatformJsonObject,
): Promise<PlatformJsonObject> {
  return fetchJsonOrThrow<PlatformJsonObject>(
    `/api/vcpps/${encodeURIComponent(vcppsId)}/ambp/${encodeURIComponent(sku)}/${encodeURIComponent(processAreaId)}/${encodeURIComponent(machineId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  )
}

export async function fetchReviewRequests(params?: {
  tenantId?: string
  plantId?: string
  status?: string
  limit?: number
}): Promise<AgenticReviewRequestListResponse> {
  const query: Record<string, string> = {}
  if (params?.tenantId) query.tenant_id = params.tenantId
  if (params?.plantId) query.plant_id = params.plantId
  if (params?.status) query.status = params.status
  if (typeof params?.limit === 'number') query.limit = String(params.limit)
  const res = await fetch(apiUrl('/api/agentic/review-requests', query))
  if (!res.ok) {
    const detail = await parseApiError(res)
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function createReviewRequest(payload: {
  run_id?: string
  tenant_id: string
  plant_id: string
  user_id?: string
  user_display_name?: string
  source_job_id?: string
  source_type?: 'recommend' | 'draft_logic' | 'explain'
  goal?: string
  summary?: string
  recommendation?: string
  context?: Record<string, unknown>
  evidence_refs?: Array<Record<string, unknown>>
  payload?: Record<string, unknown>
}): Promise<Record<string, unknown>> {
  const res = await fetch(apiUrl('/api/agentic/review-request'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const detail = await parseApiError(res)
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function decideReviewRequest(requestId: string, payload: {
  decision: 'approve' | 'reject'
  reviewer_id?: string
  reviewer_display_name?: string
  note?: string
  simulation_precheck_passed?: boolean
}): Promise<Record<string, unknown>> {
  const res = await fetch(apiUrl(`/api/agentic/review-requests/${encodeURIComponent(requestId)}/decision`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const detail = await parseApiError(res)
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function applyReviewRequest(requestId: string, payload: {
  apply_target: 'plc_rule' | 'bp_machine' | 'ambp_machine'
  payload: Record<string, unknown>
  simulation_precheck_passed?: boolean
  note?: string
  rule_id?: string
  sku?: string
  process_area_id?: string
  machine_id?: string
  reviewer_id?: string
  reviewer_display_name?: string
}): Promise<Record<string, unknown>> {
  const res = await fetch(apiUrl(`/api/agentic/review-requests/${encodeURIComponent(requestId)}/apply`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const detail = await parseApiError(res)
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

export async function deleteReviewRequest(requestId: string): Promise<Record<string, unknown>> {
  const res = await fetch(apiUrl(`/api/agentic/review-requests/${encodeURIComponent(requestId)}`), {
    method: 'DELETE',
  })
  if (!res.ok) {
    const detail = await parseApiError(res)
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json()
}

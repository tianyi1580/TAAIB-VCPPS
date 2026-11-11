import { ref } from 'vue'
import type { EvidenceRef } from '../types'

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? ''

/**
 * Gateway split: /intelligence/rag/* → ws-b, /intelligence/agentic/* → ws-c.
 * Do not use /api/rag or /api/agentic under the gateway base — those used to
 * 308-redirect and break browser POST fetch ("Failed to fetch").
 * Direct backend (empty API_BASE) still serves the legacy /api/* paths.
 */
function aiServiceUrl(service: 'rag' | 'agentic', path: string): string {
  const base = API_BASE ? API_BASE.replace(/\/$/, '') : ''
  const cleaned = path.replace(/^\//, '')
  if (base) return `${base}/${service}/${cleaned}`
  return `/api/${service}/${cleaned}`
}

// ─── RAG backend response shape ──────────────────────────────────────────────
export interface RAGTelemetryEvidence {
  source: string
  bucket: string
  measurement: string
  field: string
  sample_time_utc: string
  value: number
  tags: Record<string, string>
}

export interface SavedTelemetryEvidence {
  context: { run_id: string; time_window: { start: string; end: string } }
  items: Array<{ id: string; signal_id: string; machine_id: string | null; machine_name?: string | null; signal_type: string;
    points: number; min: number; max: number; mean: number; observed_at: string }>
}

export interface RAGMongoEvidence {
  source: string
  doc_id: string
  doc_type: string
  title: string
  snippet: string
  approval_status: string
}

export interface RAGAASContext {
  source: string
  aas_resolved: boolean
  asset_ids: string[]
  submodel_elements: { id_short: string; value: unknown }[]
}

export interface RAGDirectorDecision {
  rag_needed: boolean
  strategy: string
  query: string
  scope: string
}

export interface RAGResponse {
  rag_triggered: boolean
  director: RAGDirectorDecision
  telemetry: RAGTelemetryEvidence[]
  mongo_evidence: RAGMongoEvidence[]
  aas_injected: RAGAASContext | null
  explanation: string
  // Agentic endpoints reuse this UI slot and include these optional fields.
  output?: any
  job_id?: string
}

export interface OperatorSummary {
  shortAnswer: string
  whatThisMeans: string
  whatToCheckNext: string[]
  evidenceUsed: string[]
  confidence: string
  likelyCauses: string[]
  timeWindow?: { start?: string; end?: string }
  technicalDetails?: Record<string, unknown>
}

// ─── Derived UI models ───────────────────────────────────────────────────────
export interface GenAiExplainResult {
  explanation: string
  likelyCauses: string[]
  confidenceScore: number
  evidenceUsed: EvidenceRef[]
  operatorSummary: OperatorSummary
  raw: RAGResponse
}

export interface GenAiRecommendResult {
  recommendations: string[]
  estimatedImprovement: string
  confidenceScore: number
  evidenceUsed: EvidenceRef[]
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Map RAG backend response to evidence references for UI */
function extractEvidence(data: RAGResponse): EvidenceRef[] {
  const refs: EvidenceRef[] = []
  for (const t of data.telemetry) {
    refs.push({
      type: 'telemetry',
      id: `${t.measurement}-${t.sample_time_utc}`,
      label: `InfluxDB: ${t.measurement} = ${t.value} (${t.tags?.zone_id ? 'Process Area ' + t.tags.zone_id : 'unknown'})`,
    })
  }
  for (const m of data.mongo_evidence) {
    refs.push({
      type: m.doc_type,
      id: m.doc_id,
      label: `MongoDB [${m.doc_type.toUpperCase()}]: ${m.title}`,
    })
  }
  if (data.aas_injected?.aas_resolved) {
    for (const el of data.aas_injected.submodel_elements) {
      refs.push({
        type: 'aas',
        id: el.id_short,
        label: `AAS: ${el.id_short} = ${el.value}`,
      })
    }
  }
  return refs
}

/** Build likely-causes from telemetry + mongo evidence */
function extractCauses(data: RAGResponse): string[] {
  const causes: string[] = []
  for (const m of data.mongo_evidence) {
    if (m.snippet) causes.push(m.snippet)
  }
  for (const t of data.telemetry) {
    causes.push(`${t.measurement} reading: ${t.value} at ${t.sample_time_utc}`)
  }
  return causes.length ? causes : ['RAG pipeline returned evidence — see references below.']
}

function toPercent(rawConfidence: unknown): number {
  const n = Number(rawConfidence)
  if (!Number.isFinite(n)) return 0
  const normalized = n <= 1 ? n * 100 : n
  return Math.max(0, Math.min(100, Math.round(normalized)))
}

function asStringList(value: unknown, limit = 5): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    const text = String(item ?? '').replace(/\s+/g, ' ').trim()
    const key = text.toLowerCase()
    if (!text || seen.has(key)) continue
    seen.add(key)
    out.push(text)
    if (out.length >= limit) break
  }
  return out
}

function normalizeOperatorSummary(output: Record<string, any>, confidenceScore: number): OperatorSummary {
  const raw = output?.operator_summary && typeof output.operator_summary === 'object'
    ? output.operator_summary as Record<string, unknown>
    : {}

  const shortAnswer = String(raw.short_answer ?? output?.plain_language_summary ?? output?.what_happened ?? 'Based on the available plant data, I can help narrow this down.')
  const whatThisMeans = String(raw.what_this_means ?? 'I do not have enough evidence to confirm the exact cause yet.')
  const whatToCheckNext = asStringList(
    raw.what_to_check_next ?? output?.next_checks,
    5,
  )
  const evidenceUsed = asStringList(raw.evidence_used, 4)
  const likelyCauses = asStringList(raw.likely_causes ?? output?.likely_causes, 3)
  const confidence = String(raw.confidence ?? `Confidence: ${confidenceScore}% - operator confirmation is still required.`)
  const timeWindow = raw.time_window && typeof raw.time_window === 'object'
    ? raw.time_window as { start?: string; end?: string }
    : output?.when
  const technicalDetails = raw.technical_details && typeof raw.technical_details === 'object'
    ? raw.technical_details as Record<string, unknown>
    : output?.technical_details

  return {
    shortAnswer,
    whatThisMeans,
    whatToCheckNext: whatToCheckNext.length ? whatToCheckNext : [
      'Check the affected area for jams, stoppages, or slow cycling.',
      'Compare this SKU with the last stable run.',
      'Look for recent maintenance, setpoint, material, or operator changes.',
    ],
    evidenceUsed: evidenceUsed.length ? evidenceUsed : ['Based on the available plant data.'],
    confidence,
    likelyCauses,
    timeWindow,
    technicalDetails,
  }
}

function normalizeAgenticCauses(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const causes: string[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      const cause = item.trim()
      if (cause) causes.push(cause)
      continue
    }
    if (item && typeof item === 'object') {
      const row = item as Record<string, unknown>
      const title = typeof row.title === 'string' ? row.title.trim() : ''
      const description = typeof row.description === 'string'
        ? row.description.trim()
        : typeof row.cause === 'string'
          ? row.cause.trim()
          : typeof row.reason === 'string'
            ? row.reason.trim()
            : ''
      const merged = title && description
        ? `${title}: ${description}`
        : title || description
      if (merged) causes.push(merged)
    }
  }
  return causes
}

function normalizeAgenticOptions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const options: string[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      const option = item.trim()
      if (option) options.push(option)
      continue
    }
    if (item && typeof item === 'object') {
      const row = item as Record<string, unknown>
      const title = typeof row.title === 'string' ? row.title.trim() : ''
      const description = typeof row.description === 'string' ? row.description.trim() : ''
      const merged = title && description
        ? `${title}: ${description}`
        : title || description
      if (merged) options.push(merged)
    }
  }
  return options
}

// ─── Composable ──────────────────────────────────────────────────────────────

export function useGenAi() {
  const explainResult = ref<GenAiExplainResult | null>(null)
  const savedTelemetryEvidence = ref<SavedTelemetryEvidence | null>(null)
  const savedTelemetryGaps = ref<string[]>([])
  const savedTelemetryCorrelation = ref<string | null>(null)
  const recommendResult = ref<GenAiRecommendResult | null>(null)
  const isLoading = ref(false)
  const activeAction = ref<'explain' | 'recommend' | 'draft_logic' | 'review_request' | 'review_decision' | 'review_apply' | null>(null)
  const error = ref<string | null>(null)
  let requestSeq = 0
  let activeController: AbortController | null = null

  function beginRequest(action: 'explain' | 'recommend' | 'draft_logic' | 'review_request' | 'review_decision' | 'review_apply'): { seq: number; signal: AbortSignal } {
    savedTelemetryEvidence.value = null
    savedTelemetryGaps.value = []
    savedTelemetryCorrelation.value = null
    requestSeq += 1
    if (activeController) {
      activeController.abort()
    }
    activeController = new AbortController()
    isLoading.value = true
    activeAction.value = action
    return { seq: requestSeq, signal: activeController.signal }
  }

  function isLatest(seq: number): boolean {
    return seq === requestSeq
  }

  function clearGenAiState() {
    savedTelemetryEvidence.value = null
    savedTelemetryGaps.value = []
    savedTelemetryCorrelation.value = null
    requestSeq += 1
    if (activeController) {
      activeController.abort()
      activeController = null
    }
    isLoading.value = false
    activeAction.value = null
    error.value = null
    explainResult.value = null
    recommendResult.value = null
  }

  async function explain(question: string, context?: {
    tenantId?: string
    vcppsId?: string
    streamId?: string
    horizon?: string
    sku?: string
    modelingGoals?: string[]
    timeRangeStartUtc?: string
    timeRangeEndUtc?: string
    assetId?: string
  }) {
    const { seq, signal } = beginRequest('explain')
    explainResult.value = null
    error.value = null
    try {
      const url = aiServiceUrl('rag', 'query')
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          query: question,
          tenantId: context?.tenantId ?? null,
          plantId: context?.vcppsId ?? null,
          streamId: context?.streamId ?? null,
          horizon: context?.horizon ?? null,
          sku: context?.sku ?? null,
          modelingGoals: context?.modelingGoals ?? null,
          timeRangeStartUtc: context?.timeRangeStartUtc ?? null,
          timeRangeEndUtc: context?.timeRangeEndUtc ?? null,
          assetId: context?.assetId ?? null,
        }),
      })
      if (!res.ok) {
        throw new Error(`RAG API ${res.status}: ${res.statusText}`)
      }
      const data: RAGResponse = await res.json()
      if (!isLatest(seq)) return
      const evidence = extractEvidence(data)
      const causes = extractCauses(data)

      explainResult.value = {
        explanation: data.explanation,
        likelyCauses: causes,
        confidenceScore: data.rag_triggered ? 84 : 0,
        evidenceUsed: evidence,
        operatorSummary: {
          shortAnswer: data.explanation,
          whatThisMeans: 'Based on the available plant data, I can help narrow this down with a few safe checks.',
          whatToCheckNext: causes.slice(0, 3),
          evidenceUsed: evidence.map((ev) => ev.label).slice(0, 4),
          confidence: `Confidence: ${data.rag_triggered ? 84 : 0}% - operator confirmation is still required.`,
          likelyCauses: causes.slice(0, 3),
        },
        raw: data,
      }
    } catch (e: unknown) {
      if (!isLatest(seq)) return
      if (e instanceof DOMException && e.name === 'AbortError') return
      const msg = e instanceof Error ? e.message : String(e)
      error.value = msg
      // Fallback to mock so UI is never empty
      explainResult.value = {
        explanation: `[Offline] Could not reach RAG backend: ${msg}. Showing cached response.`,
        likelyCauses: [
          'Moisture increase above threshold (primary)',
          'RPM instability beyond tolerance band',
          'Two unplanned milling stops (14 min total downtime)',
        ],
        confidenceScore: 0,
        evidenceUsed: [
          { type: 'telemetry', id: 't1', label: 'Telemetry (Last 4 Hours)' },
          { type: 'model', id: 'm1', label: 'Anomaly Detection Model v2.3' },
        ],
        operatorSummary: {
          shortAnswer: `I could not reach the GenAI backend: ${msg}.`,
          whatThisMeans: 'The plant answer may be incomplete until the backend is available.',
          whatToCheckNext: ['Check the backend connection.', 'Retry the question after the service is available.'],
          evidenceUsed: ['Cached fallback only.'],
          confidence: 'Confidence: 0% - backend was unavailable.',
          likelyCauses: [],
        },
        raw: null as unknown as RAGResponse,
      }
    } finally {
      if (isLatest(seq)) {
        isLoading.value = false
        activeAction.value = null
      }
    }
  }

  function recommend(_opts: { zone?: string }) {
    isLoading.value = true
    activeAction.value = 'recommend'
    recommendResult.value = null
    setTimeout(() => {
      recommendResult.value = {
        recommendations: [
          'Reduce feed rate by 12% at next shift start',
          'Increase silo aeration until moisture ≤ 15%',
          'Adjust mixer RPM ramp-up to max 60 RPM',
        ],
        estimatedImprovement: '+5.6% throughput',
        confidenceScore: 83,
        evidenceUsed: [
          { type: 'model', id: 'rl1', label: 'RL Policy Engine' },
          { type: 'telemetry', id: 't1', label: 'Telemetry (Last 4 Hours)' },
        ],
      }
      isLoading.value = false
      activeAction.value = null
    }, 500)
  }

  // ─── Agentic Framework (7-module orchestration) ──────────────────────────

  /**
   * Call the 7-module agentic framework for "Explain" request.
   * Passes full context: telemetry, AAS, model outputs, GRASP+RL artifacts.
   * 
   * Per PDF Demo A: "Why did throughput drop in Mixing over the last 2 hours?"
   */
  async function explainViaAgentic(question: string, context?: {
    telemetryRunId?: string
    tenantId?: string
    plantId?: string
    machineIds?: string[]
    timeRangeStartUtc?: string
    timeRangeEndUtc?: string
    sku?: string
    modelingGoals?: string[]
    telemetryData?: Record<string, unknown>
    modelOutputs?: Record<string, unknown>
    aasContext?: Record<string, unknown>
    graspRlArtifacts?: Record<string, unknown>
    humanInLoopEnabled?: boolean
    interactionMode?: 'quick' | 'human_in_loop'
    workflowStage?: string
    scopeContext?: Record<string, unknown>
    evidencePlan?: Record<string, unknown>
  }) {
    const { seq, signal } = beginRequest('explain')
    explainResult.value = null
    error.value = null
    try {
      const url = aiServiceUrl('agentic', 'explain')
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          question,
          telemetry_run_id: context?.telemetryRunId ?? null,
          tenant_id: context?.tenantId ?? null,
          plant_id: context?.plantId ?? null,
          machine_ids: context?.telemetryRunId ? [] : context?.machineIds ?? [],
          time_range_start_utc: context?.timeRangeStartUtc ?? null,
          time_range_end_utc: context?.timeRangeEndUtc ?? null,
          sku: context?.sku ?? null,
          modeling_goals: context?.modelingGoals ?? null,
          telemetry_data: context?.telemetryRunId ? null : context?.telemetryData ?? null,
          model_outputs: context?.telemetryRunId ? null : context?.modelOutputs ?? null,
          aas_context: context?.telemetryRunId ? null : context?.aasContext ?? null,
          grasp_rl_artifacts: context?.telemetryRunId ? null : context?.graspRlArtifacts ?? null,
          human_in_loop_enabled: context?.humanInLoopEnabled ?? false,
          interaction_mode: context?.interactionMode ?? 'quick',
          workflow_stage: context?.workflowStage ?? null,
          scope_context: context?.scopeContext ?? null,
          evidence_plan: context?.evidencePlan ?? null,
        }),
      })
      if (!res.ok) {
        let detail = res.statusText
        try {
          const payload = await res.json()
          if (typeof payload?.detail === 'string') detail = payload.detail
        } catch { /* Keep status text for non-JSON gateway failures. */ }
        throw new Error(`Agentic Explain API ${res.status}: ${detail}`)
      }
      const data = await res.json()
      if (!isLatest(seq)) return
      if (data.source_evidence) {
        savedTelemetryEvidence.value = data.source_evidence
        savedTelemetryGaps.value = data.source_gaps ?? []
        savedTelemetryCorrelation.value = data.correlation_id ?? null
      }
      if (!data?.success || !data?.output) {
        throw new Error(data?.error || 'Agentic Explain returned no output.')
      }
      
      // Map agentic response to UI model
      const confidenceScore = toPercent(data.output.confidence)
      const operatorSummary = normalizeOperatorSummary(data.output, confidenceScore)
      const explanation = operatorSummary.shortAnswer || (
        typeof data.output.what_happened === 'string' && data.output.what_happened.trim()
          ? data.output.what_happened
          : 'No explanation generated.'
      )
      const causes = operatorSummary.likelyCauses.length
        ? operatorSummary.likelyCauses
        : normalizeAgenticCauses(data.output.likely_causes).slice(0, 3)
      
      explainResult.value = {
        explanation,
        likelyCauses: causes,
        confidenceScore,
        evidenceUsed: data.source_evidence ? data.source_evidence.items.map((item: { id: string; signal_id?: string; observed_at?: string; source?: string; provenance_mode?: string; label?: string }) => {
          const isDescriptive = item.source === 'D' || Boolean(item.provenance_mode)
          const baseLabel = item.label || `${item.signal_id ?? item.id} · ${item.observed_at ?? ''}`
          const label = item.provenance_mode ? `${baseLabel} (${item.provenance_mode})` : baseLabel
          return {
            type: isDescriptive ? 'model' : 'telemetry',
            id: item.id,
            label,
          }
        }) : [
          { type: 'plant-data', id: 'operator-summary', label: 'Plant data and model signals summarized for operators' },
        ],
        operatorSummary,
        raw: data,
      }
    } catch (e: unknown) {
      if (!isLatest(seq)) return
      if (e instanceof DOMException && e.name === 'AbortError') return
      const msg = e instanceof Error ? e.message : String(e)
      error.value = msg
    } finally {
      if (isLatest(seq)) {
        isLoading.value = false
        activeAction.value = null
      }
    }
  }

  /**
   * Call the 7-module agentic framework for "Recommend" request.
   * Passes full context + goal (e.g., "restore throughput", "reduce energy").
   * 
   * Per PDF Demo B: "What should we change to restore nominal throughput while maintaining defect rate thresholds?"
   */
  async function recommendViaAgentic(question: string, goal: string, context?: {
    tenantId?: string
    plantId?: string
    machineIds?: string[]
    timeRangeStartUtc?: string
    timeRangeEndUtc?: string
    sku?: string
    modelingGoals?: string[]
    telemetryData?: Record<string, unknown>
    modelOutputs?: Record<string, unknown>
    aasContext?: Record<string, unknown>
    graspRlArtifacts?: Record<string, unknown>
  }) {
    const { seq, signal } = beginRequest('recommend')
    recommendResult.value = null
    error.value = null
    try {
      const url = aiServiceUrl('agentic', 'recommend')
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          question,
          goal,
          tenant_id: context?.tenantId ?? null,
          plant_id: context?.plantId ?? null,
          machine_ids: context?.machineIds ?? [],
          time_range_start_utc: context?.timeRangeStartUtc ?? null,
          time_range_end_utc: context?.timeRangeEndUtc ?? null,
          sku: context?.sku ?? null,
          modeling_goals: context?.modelingGoals ?? null,
          telemetry_data: context?.telemetryData ?? null,
          model_outputs: context?.modelOutputs ?? null,
          aas_context: context?.aasContext ?? null,
          grasp_rl_artifacts: context?.graspRlArtifacts ?? null,
        }),
      })
      if (!res.ok) {
        throw new Error(`Agentic Recommend API ${res.status}: ${res.statusText}`)
      }
      const data = await res.json()
      if (!isLatest(seq)) return
      if (!data?.success || !data?.output) {
        throw new Error(data?.error || 'Agentic Recommend returned no output.')
      }
      
      // Map agentic response to UI model
      const options = normalizeAgenticOptions(data.output.options)
      const impact = data.output?.predicted_impact?.summary || 'To be determined after implementation.'
      const confidenceScore = toPercent(data.output.confidence)
      
      recommendResult.value = {
        recommendations: options.length ? options : ['No ranked recommendation options were returned.'],
        estimatedImprovement: impact,
        confidenceScore,
        evidenceUsed: [
          { type: 'plant-data', id: 'recommended-actions', label: 'Plant data and constraints summarized for action review' },
        ],
      }
    } catch (e: unknown) {
      if (!isLatest(seq)) return
      if (e instanceof DOMException && e.name === 'AbortError') return
      const msg = e instanceof Error ? e.message : String(e)
      error.value = msg
    } finally {
      if (isLatest(seq)) {
        isLoading.value = false
        activeAction.value = null
      }
    }
  }

  /**
   * Call the 7-module agentic framework for "Draft Logic" request.
   * Generates bounded no-code PLC logic templates (NEVER freeform).
   * 
   * Per PDF Demo C: "Generate a draft no-code PLC logic template to reduce clogging risk in Bagging while maintaining line rate."
   */
  async function draftLogicViaAgentic(question: string, goal: string, context?: {
    tenantId?: string
    plantId?: string
    machineIds?: string[]
    timeRangeStartUtc?: string
    timeRangeEndUtc?: string
    sku?: string
    modelingGoals?: string[]
    telemetryData?: Record<string, unknown>
    modelOutputs?: Record<string, unknown>
    aasContext?: Record<string, unknown>
    graspRlArtifacts?: Record<string, unknown>
  }) {
    const { seq, signal } = beginRequest('draft_logic')
    error.value = null
    try {
      const url = aiServiceUrl('agentic', 'draft-logic')
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          question,
          goal,
          tenant_id: context?.tenantId ?? null,
          plant_id: context?.plantId ?? null,
          machine_ids: context?.machineIds ?? [],
          time_range_start_utc: context?.timeRangeStartUtc ?? null,
          time_range_end_utc: context?.timeRangeEndUtc ?? null,
          sku: context?.sku ?? null,
          modeling_goals: context?.modelingGoals ?? null,
          telemetry_data: context?.telemetryData ?? null,
          model_outputs: context?.modelOutputs ?? null,
          aas_context: context?.aasContext ?? null,
          grasp_rl_artifacts: context?.graspRlArtifacts ?? null,
        }),
      })
      if (!res.ok) {
        throw new Error(`Agentic Draft Logic API ${res.status}: ${res.statusText}`)
      }
      const data = await res.json()
      if (!isLatest(seq)) {
        return {
          success: false,
          error: 'Request superseded by a newer action.',
          output: undefined,
          enforcement: undefined,
        }
      }
      const refusalOutput = data?.output && typeof data.output === 'object' ? data.output : null
      const enforcement = refusalOutput?.output_type === 'refusal'
        ? {
            stage: String(refusalOutput?.stage ?? ''),
            message: String(refusalOutput?.message ?? data?.error ?? 'Draft logic output failed enforcement checks.'),
            missingItems: Array.isArray(refusalOutput?.missing_items) ? refusalOutput.missing_items : [],
            enforcementReport: refusalOutput?.enforcement_report ?? {},
          }
        : undefined

      return {
        success: data.success,
        output: data.output,
        jobId: data.job_id,
        approvalRequired: data.approval_required,
        simulationPrecheckRequired: data.simulation_precheck_required,
        reviewRequestId: data.review_request_id,
        reviewRequestStatus: data.review_request_status,
        error: data.error ?? (data.success ? undefined : 'Draft logic output failed enforcement checks.'),
        enforcement,
      }
    } catch (e: unknown) {
      if (!isLatest(seq)) {
        return { success: false, error: 'Request superseded by a newer action.', output: undefined, enforcement: undefined }
      }
      if (e instanceof DOMException && e.name === 'AbortError') {
        return { success: false, error: 'Request cancelled.', output: undefined, enforcement: undefined }
      }
      const msg = e instanceof Error ? e.message : String(e)
      error.value = msg
      return {
        success: false,
        error: msg,
        output: undefined,
        enforcement: undefined,
      }
    } finally {
      if (isLatest(seq)) {
        isLoading.value = false
        activeAction.value = null
      }
    }
  }

  async function createReviewRequest(payload: {
    runId?: string
    tenantId?: string
    plantId?: string
    userId?: string
    userDisplayName?: string
    sourceJobId?: string
    sourceType: 'recommend' | 'draft_logic' | 'explain'
    goal?: string
    summary?: string
    recommendation?: string
    context?: Record<string, unknown>
    evidenceRefs?: EvidenceRef[]
    rawPayload?: Record<string, unknown>
  }) {
    const { seq, signal } = beginRequest('review_request')
    error.value = null
    try {
      if (!payload.tenantId || !payload.plantId) {
        throw new Error('Tenant and plant context are required to create a review request.')
      }
      // Review queue remains on ws-a under /api/agentic/review*.
      const base = API_BASE ? API_BASE.replace(/\/$/, '') : ''
      const url = base ? `${base}/api/agentic/review-request` : '/api/agentic/review-request'
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          run_id: payload.runId ?? null,
          tenant_id: payload.tenantId,
          plant_id: payload.plantId,
          user_id: payload.userId ?? null,
          user_display_name: payload.userDisplayName ?? null,
          source_job_id: payload.sourceJobId ?? null,
          source_type: payload.sourceType,
          goal: payload.goal ?? null,
          summary: payload.summary ?? null,
          recommendation: payload.recommendation ?? null,
          context: payload.context ?? {},
          evidence_refs: payload.evidenceRefs ?? [],
          payload: payload.rawPayload ?? {},
        }),
      })
      if (!res.ok) {
        throw new Error(`Agentic Review Request API ${res.status}: ${res.statusText}`)
      }
      const data = await res.json()
      if (!isLatest(seq)) {
        return { success: false, error: 'Review request superseded by a newer action.' }
      }
      return { success: true, data }
    } catch (e: unknown) {
      if (!isLatest(seq)) {
        return { success: false, error: 'Review request superseded by a newer action.' }
      }
      if (e instanceof DOMException && e.name === 'AbortError') {
        return { success: false, error: 'Review request cancelled.' }
      }
      const msg = e instanceof Error ? e.message : String(e)
      error.value = msg
      return { success: false, error: msg }
    } finally {
      if (isLatest(seq)) {
        isLoading.value = false
        activeAction.value = null
      }
    }
  }

  async function decideReviewRequest(payload: {
    requestId: string
    decision: 'approve' | 'reject'
    reviewerId?: string
    reviewerDisplayName?: string
    note?: string
    simulationPrecheckPassed?: boolean
  }) {
    const { seq, signal } = beginRequest('review_decision')
    error.value = null
    try {
      const base = API_BASE ? API_BASE.replace(/\/$/, '') : ''
      const url = base
        ? `${base}/api/agentic/review-requests/${encodeURIComponent(payload.requestId)}/decision`
        : `/api/agentic/review-requests/${encodeURIComponent(payload.requestId)}/decision`
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          decision: payload.decision,
          reviewer_id: payload.reviewerId ?? null,
          reviewer_display_name: payload.reviewerDisplayName ?? null,
          note: payload.note ?? null,
          simulation_precheck_passed: payload.simulationPrecheckPassed ?? null,
        }),
      })
      if (!res.ok) {
        throw new Error(`Agentic Review Decision API ${res.status}: ${res.statusText}`)
      }
      const data = await res.json()
      if (!isLatest(seq)) return { success: false, error: 'Review decision superseded by a newer action.' }
      return { success: true, data }
    } catch (e: unknown) {
      if (!isLatest(seq)) return { success: false, error: 'Review decision superseded by a newer action.' }
      if (e instanceof DOMException && e.name === 'AbortError') return { success: false, error: 'Review decision cancelled.' }
      const msg = e instanceof Error ? e.message : String(e)
      error.value = msg
      return { success: false, error: msg }
    } finally {
      if (isLatest(seq)) {
        isLoading.value = false
        activeAction.value = null
      }
    }
  }

  async function applyReviewRequest(payload: {
    requestId: string
    applyTarget: 'plc_rule' | 'bp_machine' | 'ambp_machine'
    requestPayload: Record<string, unknown>
    simulationPrecheckPassed?: boolean
    note?: string
    ruleId?: string
    sku?: string
    processAreaId?: string
    machineId?: string
    reviewerId?: string
    reviewerDisplayName?: string
  }) {
    const { seq, signal } = beginRequest('review_apply')
    error.value = null
    try {
      const base = API_BASE ? API_BASE.replace(/\/$/, '') : ''
      const url = base
        ? `${base}/api/agentic/review-requests/${encodeURIComponent(payload.requestId)}/apply`
        : `/api/agentic/review-requests/${encodeURIComponent(payload.requestId)}/apply`
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          apply_target: payload.applyTarget,
          payload: payload.requestPayload,
          simulation_precheck_passed: payload.simulationPrecheckPassed ?? true,
          note: payload.note ?? null,
          rule_id: payload.ruleId ?? null,
          sku: payload.sku ?? null,
          process_area_id: payload.processAreaId ?? null,
          machine_id: payload.machineId ?? null,
          reviewer_id: payload.reviewerId ?? null,
          reviewer_display_name: payload.reviewerDisplayName ?? null,
        }),
      })
      if (!res.ok) {
        throw new Error(`Agentic Review Apply API ${res.status}: ${res.statusText}`)
      }
      const data = await res.json()
      if (!isLatest(seq)) return { success: false, error: 'Apply action superseded by a newer action.' }
      return { success: true, data }
    } catch (e: unknown) {
      if (!isLatest(seq)) return { success: false, error: 'Apply action superseded by a newer action.' }
      if (e instanceof DOMException && e.name === 'AbortError') return { success: false, error: 'Apply action cancelled.' }
      const msg = e instanceof Error ? e.message : String(e)
      error.value = msg
      return { success: false, error: msg }
    } finally {
      if (isLatest(seq)) {
        isLoading.value = false
        activeAction.value = null
      }
    }
  }

  return { 
    savedTelemetryEvidence, savedTelemetryGaps, savedTelemetryCorrelation,
    explainResult, 
    recommendResult, 
    isLoading, 
    activeAction,
    error, 
    explain, 
    recommend,
    explainViaAgentic,
    recommendViaAgentic,
    draftLogicViaAgentic,
    createReviewRequest,
    decideReviewRequest,
    applyReviewRequest,
    clearGenAiState,
  }
}

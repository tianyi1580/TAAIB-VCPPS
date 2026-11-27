import type { WorkbenchApiLike } from '../services/api'
import type {
  ActorContext,
  ContextSpine,
  EvidenceEnvelope,
  SourceAvailability,
  SourceCode,
  SourceDecision,
  SourcePolicyProfile,
  SourceTestResponse,
  WorkbenchMode,
  WorkbenchPlanResult,
  WorkbenchResult,
  WorkbenchStatus
} from '../types'

const now = () => new Date().toISOString()
const contextDefaults: ContextSpine = {
  tenant_id: 'GlobalManufacturing',
  site_id: 'Riverside',
  plant_id: 'Plant A – Assembly',
  vcpps_id: 'Line A Digital Twin',
  aas_path: '/AAS/LineA/Station3',
  time_window: { preset: 'Last 24 hours' }
}

const capabilities: Record<SourceCode, string[]> = {
  A: ['resolve_asset', 'resolve_module', 'describe_context'],
  T: ['get_current_state', 'query_time_window', 'get_events', 'get_kpi_window'],
  D: ['describe_behavior', 'diagnose_deviation', 'rank_constraints', 'evaluate_alternatives'],
  R: ['search', 'get_by_asset', 'get_templates', 'get_bp_ambp'],
  E: ['get_order_context', 'get_inventory_context', 'get_financial_context', 'get_quality_context', 'get_maintenance_context']
}

function availability(context: ContextSpine): SourceAvailability[] {
  const common = (source: SourceCode, latency: number, message: string): SourceAvailability => ({
    source,
    available: true,
    eligible: 'eligible',
    configured: true,
    lifecycle_state: 'ready',
    capabilities: capabilities[source],
    health_message: message,
    checked_at: now(),
    latency_ms: latency,
    metadata: { tenant_id: context.tenant_id, vcpps_id: context.vcpps_id }
  })
  return [
    common('A', 42, 'AAS context service healthy'),
    common('T', 68, 'Telemetry source healthy'),
    common('D', 81, 'Analytics / GRASP source healthy'),
    common('R', 55, 'Document evidence source healthy'),
    common('E', 74, 'ERP Source 5 healthy')
  ]
}

function planFor(question: string): SourceDecision[] {
  const q = question.toLowerCase()
  const needsR = /procedure|manual|sop|spec|document|lockout|check/.test(q)
  const needsT = /current|right now|sensor|throughput|condition|alarm|vibration|temperature|energy|downtime/.test(q)
  const needsD = /why|root cause|optimi|recommend|alternative|bottleneck|abnormal|risk/.test(q)
  const needsE = /customer|cost|margin|order|inventory|schedule|commitment|financial|quality hold|work order/.test(q)
  const full = /approve|signoff|full recommendation|business case/.test(q)
  const selected: Record<SourceCode, boolean> = { A: true, T: needsT || full, D: needsD || full, R: needsR || full, E: needsE || full }
  const reason: Record<SourceCode, string> = {
    A: 'ASSET_CONTEXT',
    T: needsT || full ? 'OPERATIONAL_EVIDENCE' : 'NOT_REQUIRED',
    D: needsD || full ? 'ANALYTICS_REQUIRED' : 'NOT_REQUIRED',
    R: needsR || full ? 'GOVERNED_DOCUMENT_EVIDENCE' : 'NOT_REQUIRED',
    E: needsE || full ? 'BUSINESS_IMPACT_REQUIRED' : 'OUT_OF_SCOPE'
  }
  const rationale: Record<SourceCode, string> = {
    A: 'Selected-vCPPS and AAS path anchor every source call and evidence record.',
    T: selected.T ? 'Question requires current or historical Plant Operating Reality.' : 'No live or historical signal evidence is required for this intent.',
    D: selected.D ? 'Question requires descriptive analytics, diagnosis or optimization evidence.' : 'No analytics or optimization evidence is required for this intent.',
    R: selected.R ? 'Question requires governed procedure, manual, specification or policy evidence.' : 'No procedure/manual/specification evidence is required for this request.',
    E: selected.E ? 'Question requires Business Operating Reality such as orders, customer, cost or inventory context.' : 'Business consequence is outside this question scope.'
  }
  return (['A','T','D','R','E'] as SourceCode[]).map(source => ({
    source,
    eligible: 'eligible',
    selected: selected[source],
    reason_code: reason[source],
    rationale: rationale[source],
    policy_result: 'allowed',
    freshness_requirement: source === 'T' ? 'live' : source === 'E' ? 'near_real_time' : source === 'R' ? 'indexed' : 'unknown',
    invocation: selected[source] ? `configured:${capabilities[source][0]}` : undefined,
    capability: selected[source] ? capabilities[source][0] : undefined,
    parameters: {},
    required: full || source === 'A',
    contributed: false,
    state: selected[source] ? 'selected' : 'skipped'
  }))
}

function evidenceFor(context: ContextSpine, correlationId: string, decisions: SourceDecision[]): EvidenceEnvelope[] {
  const rows: Partial<Record<SourceCode, Omit<EvidenceEnvelope, 'source' | 'context' | 'correlation_id'>>> = {
    A: {
      evidence_id: `${correlationId}-A-1`, capability: 'resolve_asset', source_ref: '/AAS/LineA/Station3/Motor', source_record_id: 'MTR-301',
      freshness_class: 'indexed', observed_at: now(), data_age_seconds: 120, eligibility: 'eligible', policy_result: 'allowed',
      summary: 'Conveyor Drive Motor MTR-301 is bound to Station 3 within the selected Line A vCPPS.',
      structured_data: { asset_id: 'MTR-301', type: 'Induction Motor', location: 'Station 3', aas_path: context.aas_path },
      citations: [], confidence: .99, gaps: [], selected: true, invoked: true, returned: true, contributed: true, role_constraints: []
    },
    T: {
      evidence_id: `${correlationId}-T-1`, capability: 'get_current_state', source_ref: 'TAG-PT-3182', freshness_class: 'live', observed_at: now(), data_age_seconds: 12,
      eligibility: 'eligible', policy_result: 'allowed', summary: 'Conveyor motor current increased to 18.4 A above a 15 A operational threshold for 42 seconds.',
      structured_data: { tag: 'TAG-PT-3182', value: 18.4, unit: 'A', threshold: 15, duration_seconds: 42 }, citations: [], confidence: .96,
      gaps: [], selected: true, invoked: true, returned: true, contributed: true, role_constraints: []
    },
    D: {
      evidence_id: `${correlationId}-D-1`, capability: 'diagnose_deviation', source_ref: 'AnomalyDetection_v2', freshness_class: 'near_real_time', observed_at: now(), data_age_seconds: 240,
      eligibility: 'eligible', policy_result: 'allowed', summary: 'Analytics detected an abnormal current pattern with likely mechanical friction or misalignment.',
      structured_data: { model: 'AnomalyDetection_v2', anomaly: true, likely_causes: ['mechanical friction', 'misalignment'] }, citations: [], confidence: .89,
      gaps: [], selected: true, invoked: true, returned: true, contributed: true, role_constraints: []
    },
    R: {
      evidence_id: `${correlationId}-R-1`, capability: 'search', source_ref: 'SOP-MTR-RESET-04', freshness_class: 'indexed', observed_at: now(), data_age_seconds: 3600,
      eligibility: 'eligible', policy_result: 'allowed', approval_status: 'approved', summary: 'Approved maintenance procedure requires isolation and shaft/free-rotation checks before drive reset.',
      structured_data: { document: 'SOP-MTR-RESET-04', page: 6, approval_status: 'approved' }, citations: [{ label: 'Drive reset procedure', source_ref: 'SOP-MTR-RESET-04', page: 6 }], confidence: .98,
      gaps: [], selected: true, invoked: true, returned: true, contributed: true, role_constraints: []
    },
    E: {
      evidence_id: `${correlationId}-E-1`, capability: 'get_order_context', source_ref: 'ERP:ProductionOrder:4500812', freshness_class: 'near_real_time', observed_at: now(), data_age_seconds: 900,
      eligibility: 'eligible', policy_result: 'allowed', summary: 'Production order 4500812 is customer-priority and due within the active scheduling window.',
      structured_data: { production_order: '4500812', service_level: 'priority', due_window: 'active' }, citations: [], confidence: 1,
      gaps: [], selected: true, invoked: true, returned: true, contributed: true, role_constraints: []
    }
  }
  return decisions.filter(x => x.selected).map(decision => ({ ...rows[decision.source]!, source: decision.source, context, correlation_id: correlationId }))
}

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T }

export class DemoWorkbenchApi implements WorkbenchApiLike {
  private replayStore = new Map<string, WorkbenchResult>()
  private policies: SourcePolicyProfile[] = (['A','T','D','R','E'] as SourceCode[]).map(source => ({
    source, enabled: true, allowed_roles: [], allowed_capabilities: capabilities[source], freshness_requirement: source === 'T' ? 'live' : source === 'R' ? 'indexed' : 'unknown',
    max_age_seconds: source === 'T' ? 300 : undefined, redact_fields: source === 'E' ? ['internal_margin_detail'] : [], metadata: { demo: true }
  }))

  async status(): Promise<WorkbenchStatus> {
    return { release_version: 'seed-v1.0.0-demo', service_name: 'TAAIB Five-Source Workbench Demo', adapters_bound: ['A','T','D','R','E'], director_bound: true, buckets_bound: true, booster_bound: true, enforcement_bound: true, answer_composer_bound: true, identity_bound: false, context_authorizer_bound: false, require_host_identity: false, require_context_authorizer: false, audit_store: 'DemoReplayStore' }
  }
  async health(context: ContextSpine): Promise<SourceAvailability[]> { return availability({ ...contextDefaults, ...context }) }
  async plan(question: string, context: ContextSpine, _actor?: ActorContext, _requestedMode?: WorkbenchMode): Promise<WorkbenchPlanResult> {
    const correlation_id = `demo-plan-${Date.now()}`
    const ctx = { ...contextDefaults, ...context }
    return { correlation_id, request_id: `req-${Date.now()}`, context: ctx, availability: availability(ctx), plan: { intent_class: 'industrial_evidence_query', confidence: .94, required_evidence: [], decisions: planFor(question), plan_version: 'demo-v1' } }
  }
  async execute(question: string, context: ContextSpine, _actor?: ActorContext, _requestedMode?: WorkbenchMode): Promise<WorkbenchResult> {
    const correlation_id = `demo-${Date.now()}`
    const request_id = `req-${Date.now()}`
    const ctx = { ...contextDefaults, ...context }
    const decisions = planFor(question)
    const evidence = evidenceFor(ctx, correlation_id, decisions)
    for (const decision of decisions) {
      if (decision.selected) {
        decision.contributed = evidence.some(x => x.source === decision.source)
        decision.state = decision.contributed ? 'used' : 'returned'
      }
    }
    const trace = decisions.filter(x => x.selected).map((decision, index) => ({
      trace_id: `${correlation_id}-${decision.source}`, correlation_id, source: decision.source, capability: decision.capability, action: `Helper: ${decision.source}`,
      endpoint_or_tool: `configured:${decision.capability}`, parameters_hash: `demo-${decision.source}`, status: 'success', latency_ms: 160 + index * 135,
      freshness_seconds: evidence.find(x => x.source === decision.source)?.data_age_seconds, record_count: evidence.filter(x => x.source === decision.source).length,
      started_at: now(), finished_at: now(), safe_message: 'Demo source invocation completed'
    }))
    const result: WorkbenchResult = {
      correlation_id, request_id, context: ctx, availability: availability(ctx),
      plan: { intent_class: 'industrial_evidence_query', confidence: .94, required_evidence: decisions.filter(x => x.required).map(x => x.reason_code), decisions, plan_version: 'demo-v1' },
      trace, evidence, policy_decisions: decisions.filter(x => x.selected).map(x => ({ policy_id: `demo-policy-${x.source}`, source: x.source, result: 'allowed', reason_code: 'DEMO_POLICY_ALLOWED', message: 'Configured demo read policy allowed this source.', redacted_fields: [] })),
      gaps: [], sufficiency: 'sufficient',
      answer: { text: `The selected vCPPS evidence indicates a source-grounded condition for: “${question}”. Review the cited A/T/D/R/E evidence cards and the Director source rationale before operational action.`, cited_evidence_ids: evidence.map(x => x.evidence_id), uncertainty: 'Demo fixture only — bind the UI to the deployed source services for production evidence.', safe_next_step: 'Use the Evidence Inspector and existing TAAIB authority workflow before any physical or business action.' }
    }
    this.replayStore.set(correlation_id, clone(result))
    return result
  }
  async replay(correlationId: string): Promise<WorkbenchResult> {
    const value = this.replayStore.get(correlationId)
    if (!value) throw new Error('Demo replay record not found. Execute a demo transaction first.')
    return clone(value)
  }
  async testSource(source: SourceCode, context: ContextSpine, capability?: string): Promise<SourceTestResponse> {
    const av = availability({ ...contextDefaults, ...context }).find(x => x.source === source)!
    return { source, availability: av, trace: capability ? { trace_id:`test-${source}`, correlation_id:`test-${source}`, source, capability, action:'controlled_source_test', status:'success', latency_ms: av.latency_ms, started_at: now(), finished_at: now() } : undefined, safe_details: { demo: true, capabilityRequested: capability } }
  }
  async listPolicies(): Promise<SourcePolicyProfile[]> { return clone(this.policies) }
  async updatePolicy(profile: SourcePolicyProfile): Promise<SourcePolicyProfile> {
    this.policies = this.policies.map(x => x.source === profile.source ? clone(profile) : x)
    return clone(profile)
  }
  // The development host has no document store: an empty register and no file links.
  async listDocuments(): Promise<[]> { return [] }
  documentFileUrl(): null { return null }
  async setDocumentApproval(): Promise<never> { throw new Error('Document approval needs the platform') }
}

export const DEMO_CONTEXT: ContextSpine = contextDefaults
export const DEMO_ACTOR: ActorContext = { user_id: 'jordan.diaz', display_name: 'Jordan Diaz', roles: ['Process Engineer', 'Workbench Developer'] }

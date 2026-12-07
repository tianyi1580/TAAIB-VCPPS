export type SourceCode = 'A' | 'T' | 'D' | 'R' | 'E'
export type WorkbenchMode = 'operator' | 'developer' | 'admin' | 'evidence'
export type EligibilityState = 'eligible' | 'ineligible' | 'unknown'
export type PolicyResultState = 'allowed' | 'redacted' | 'blocked' | 'not_evaluated'
export type LifecycleState =
  | 'unknown' | 'ready' | 'selected' | 'invoked' | 'returned'
  | 'used' | 'skipped' | 'blocked' | 'unavailable' | 'no_data' | 'partial'

export interface TimeWindow {
  start?: string
  end?: string
  preset?: string
}

export interface ContextSpine {
  tenant_id: string
  site_id?: string
  plant_id?: string
  vcpps_id: string
  run_id?: string
  aas_shell_id?: string
  aas_path?: string
  module_id?: string
  submodule_id?: string
  time_window?: TimeWindow
}

export interface ActorContext {
  user_id?: string
  display_name?: string
  roles: string[]
}

export interface SourceAvailability {
  source: SourceCode
  available: boolean
  eligible: EligibilityState
  configured: boolean
  lifecycle_state: LifecycleState
  capabilities: string[]
  health_message?: string
  checked_at: string
  latency_ms?: number
  metadata: Record<string, unknown>
}

export interface SourceDecision {
  source: SourceCode
  eligible: EligibilityState
  selected: boolean
  reason_code: string
  rationale: string
  policy_result: PolicyResultState
  freshness_requirement: string
  invocation?: string
  capability?: string
  parameters: Record<string, unknown>
  required: boolean
  contributed: boolean
  state: LifecycleState
}

export interface SourcePlan {
  intent_class: string
  confidence?: number
  required_evidence: string[]
  decisions: SourceDecision[]
  plan_version: string
}

export interface EvidenceEnvelope {
  evidence_id: string
  correlation_id: string
  source: SourceCode
  capability: string
  source_ref: string
  source_record_id?: string
  context: ContextSpine
  freshness_class: string
  observed_at?: string
  data_age_seconds?: number
  validity_seconds?: number
  eligibility: EligibilityState
  policy_result: PolicyResultState
  approval_status?: string
  redaction_state?: string
  role_constraints: string[]
  summary: string
  structured_data: Record<string, unknown>
  raw_reference?: string
  citations: Array<{ label: string; source_ref: string; page?: number; bbox?: number[]; uri?: string }>
  confidence?: number
  gaps: string[]
  selected: boolean
  invoked: boolean
  returned: boolean
  contributed: boolean
  rejected_reason?: string
}

export interface SourceTrace {
  trace_id: string
  correlation_id: string
  source: SourceCode
  capability?: string
  action: string
  endpoint_or_tool?: string
  parameters_hash?: string
  status: string
  latency_ms?: number
  freshness_seconds?: number
  record_count?: number
  started_at: string
  finished_at?: string
  error_code?: string
  safe_message?: string
}

export interface PolicyDecision {
  policy_id: string
  source?: SourceCode
  result: PolicyResultState
  reason_code: string
  message: string
  redacted_fields: string[]
}

export interface GapRecord {
  code: string
  message: string
  source?: SourceCode
  required: boolean
  severity: string
}

export interface AnswerRecord {
  outcome?: string
  prompt_version?: string
  text: string
  cited_evidence_ids: string[]
  uncertainty?: string
  safe_next_step?: string
}

export interface WorkbenchPlanResult {
  correlation_id: string
  request_id: string
  context: ContextSpine
  availability: SourceAvailability[]
  plan: SourcePlan
}

export interface WorkbenchResult extends WorkbenchPlanResult {
  trace: SourceTrace[]
  evidence: EvidenceEnvelope[]
  policy_decisions: PolicyDecision[]
  gaps: GapRecord[]
  sufficiency: string
  answer?: AnswerRecord
  // Set on a replayed record: when it stops being replayable.
  expires_at?: string
}

export interface SourcePolicyProfile {
  source: SourceCode
  enabled: boolean
  allowed_roles: string[]
  allowed_capabilities: string[]
  freshness_requirement: string
  max_age_seconds?: number
  redact_fields: string[]
  metadata: Record<string, unknown>
}

export interface WorkbenchStatus {
  execution_bound?: boolean
  release_version: string
  service_name: string
  adapters_bound: SourceCode[]
  director_bound: boolean
  buckets_bound: boolean
  booster_bound: boolean
  enforcement_bound: boolean
  answer_composer_bound: boolean
  identity_bound?: boolean
  context_authorizer_bound?: boolean
  require_host_identity?: boolean
  require_context_authorizer?: boolean
  audit_store: string
}

export interface SourceTestResponse {
  source: SourceCode
  availability: SourceAvailability
  trace?: SourceTrace
  safe_details: Record<string, unknown>
}

/** One record of the document register for the selected vCPPS. */
export interface RagDocumentSummary {
  doc_id: string
  title?: string | null
  filename?: string | null
  doc_type?: string | null
  doc_version?: string | null
  effective_date?: string | null
  mime_type?: string | null
  size_bytes?: number | null
  page_count?: number | null
  chunk_count?: number | null
  status: string
  approval_status?: string | null
  /** Who approved the document for AI use, with their role, the time, and where the approval was recorded. */
  approved_by?: string | null
  approved_by_name?: string | null
  approved_by_role?: string | null
  approved_at?: string | null
  approval_source?: string | null
  /** Where the document was uploaded: `vcpps` (attached to the AAS) or `erp`. */
  source_system?: string | null
  failure_code?: string | null
  /** The text was read from page images by OCR. */
  ocr?: boolean
  searchable: boolean
  registered_at?: string | null
  indexed_at?: string | null
  updated_at?: string | null
}

/** Answer of the approve action: what the platform recorded and whether search follows it yet. */
export interface DocumentApprovalResult {
  doc_id: string
  vcpps_id: string
  correlation_id: string
  approval: { approvedForAi: boolean; approverRole?: string; approverUserId?: string; approverName?: string; approvedAt?: string }
  document: RagDocumentSummary | null
  search_updated: boolean
  index_updated: boolean
}

export type DocumentUrlBuilder = (docId: string, vcppsId: string, page?: number | null) => string | null

export interface ContextOptionSet {
  tenants?: string[]
  sites?: string[]
  plants?: string[]
  vcpps?: string[]
  aasPaths?: string[]
  timePresets?: string[]
}

export interface WorkbenchMetric {
  label: string
  value: string | number
  tone?: 'positive' | 'warning' | 'danger' | 'neutral'
}

export interface WorkbenchRealitySummary {
  plantTitle?: string
  plantSubtitle?: string
  plantMetrics?: WorkbenchMetric[]
  businessTitle?: string
  businessSubtitle?: string
  businessMetrics?: WorkbenchMetric[]
}

export interface WorkbenchUiConfig {
  title?: string
  subtitle?: string
  breadcrumb?: string[]
  showContextRail?: boolean
  contextOptions?: ContextOptionSet
  reality?: WorkbenchRealitySummary
  defaultQuestion?: string
  allowAdminPolicyMutation?: boolean
  showEvidenceExportMode?: boolean
}

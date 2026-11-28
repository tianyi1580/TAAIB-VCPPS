import { computed, reactive, ref, watch } from 'vue'
import type {
  ActorContext,
  ContextSpine,
  RagDocumentSummary,
  SourceAvailability,
  SourceCode,
  SourcePolicyProfile,
  SourceTestResponse,
  WorkbenchMode,
  WorkbenchPlanResult,
  WorkbenchResult,
  WorkbenchStatus
} from '../types'
import { WorkbenchApi, type WorkbenchApiLike } from '../services/api'
import { replayErrorMessage } from '../utils/replay'

export type BusyOperation = 'status' | 'health' | 'plan' | 'execute' | 'replay' | 'policies' | 'policy-save' | 'documents' | 'document-approval' | `test-${SourceCode}`

export interface UseWorkbenchOptions {
  /** Policy writes stay off unless the host has bound admin authorization. */
  allowPolicyMutation?: () => boolean
  /** Reload source readiness (and policies in admin mode) each time a new scope becomes ready. */
  reloadOnScopeChange?: boolean
}

// Status describes the service, not the selected scope, so a scope change does not cancel it.
const scopedOperation = (operation: BusyOperation) => operation !== 'status'

export function useWorkbench(api: WorkbenchApiLike = new WorkbenchApi(), options: UseWorkbenchOptions = {}) {
  const allowPolicyMutation = options.allowPolicyMutation ?? (() => false)
  const contextVersion = ref(0)
  const inflight = new Map<BusyOperation, { version: number }>()
  let selectedContextKey: string | undefined
  const blockedReason = ref<string | null>(null)
  const mode = ref<WorkbenchMode>('operator')
  const context = reactive<ContextSpine>({ tenant_id: '', vcpps_id: '' })
  const actor = reactive<ActorContext>({ roles: [] })
  const question = ref('')
  const availability = ref<SourceAvailability[]>([])
  const planResult = ref<WorkbenchPlanResult | null>(null)
  const result = ref<WorkbenchResult | null>(null)
  const status = ref<WorkbenchStatus | null>(null)
  const policies = ref<SourcePolicyProfile[]>([])
  // null: not loaded for this scope. The register's own error stays with its panel.
  const documents = ref<RagDocumentSummary[] | null>(null)
  const documentsError = ref<string | null>(null)
  const approvalMessage = ref<{ tone: 'positive' | 'warning' | 'danger'; text: string } | null>(null)
  const policiesError = ref<string | null>(null)
  const sourceTests = ref<Partial<Record<SourceCode, SourceTestResponse>>>({})
  const busy = reactive(new Set<BusyOperation>())
  const error = ref<string | null>(null)
  const lastCompletedOperation = ref<BusyOperation | null>(null)

  const loading = computed(() => busy.size > 0)
  const executing = computed(() => busy.has('execute'))
  const replaying = computed(() => busy.has('replay'))
  const contextReady = computed(() => !blockedReason.value && Boolean(context.tenant_id.trim() && context.vcpps_id.trim()))
  const queryReady = computed(() => contextReady.value && !loading.value && Boolean(question.value.trim()))
  const activePlan = computed(() => result.value?.plan ?? planResult.value?.plan ?? null)
  const decisions = computed(() => activePlan.value?.decisions ?? [])
  const selectedCount = computed(() => decisions.value.filter(x => x.selected).length)
  const contributedCount = computed(() => result.value?.plan.decisions.filter(x => x.contributed).length ?? 0)
  const blockingGaps = computed(() => result.value?.gaps.filter(x => x.required && ['error', 'critical'].includes(x.severity.toLowerCase())) ?? [])
  const partialGaps = computed(() => result.value?.gaps.filter(x => !blockingGaps.value.includes(x)) ?? [])

  async function withBusy<T>(operation: BusyOperation, fn: () => Promise<T>): Promise<T | undefined> {
    // One call per operation and scope. A call left over from an earlier scope
    // neither blocks a call for the current scope nor delivers its result.
    if (inflight.has(operation)) return undefined
    const call = { version: contextVersion.value }
    const current = () => !scopedOperation(operation) || call.version === contextVersion.value
    inflight.set(operation, call)
    busy.add(operation)
    error.value = null
    try {
      const value = await fn()
      if (!current()) return undefined
      lastCompletedOperation.value = operation
      return value
    } catch (e) {
      if (current()) error.value = e instanceof Error ? e.message : String(e)
      return undefined
    } finally {
      if (inflight.get(operation) === call) {
        inflight.delete(operation)
        busy.delete(operation)
      }
    }
  }

  function invalidateScope() {
    contextVersion.value += 1
    for (const operation of [...inflight.keys()]) {
      if (!scopedOperation(operation)) continue
      inflight.delete(operation)
      busy.delete(operation)
    }
    clearTransaction()
    availability.value = []
    policies.value = []
    documents.value = null
    documentsError.value = null
    approvalMessage.value = null
    policiesError.value = null
  }

  function setContext(value: ContextSpine, key?: string) {
    if (JSON.stringify(context) === JSON.stringify(value) && selectedContextKey === key) return
    selectedContextKey = key
    for (const field of Object.keys(context)) delete (context as unknown as Record<string, unknown>)[field]
    Object.assign(context, JSON.parse(JSON.stringify(value)))
    invalidateScope()
  }

  function setActor(value: ActorContext) {
    for (const field of Object.keys(actor)) delete (actor as unknown as Record<string, unknown>)[field]
    Object.assign(actor, value)
  }

  function setBlockedReason(value: string | null) {
    if (blockedReason.value === value) return
    blockedReason.value = value
    invalidateScope()
  }

  function requireContext() {
    if (contextReady.value) return true
    error.value = blockedReason.value ?? 'Complete Guided Workflow before using the workbench.'
    return false
  }

  async function refreshStatus() {
    status.value = null
    const value = await withBusy('status', () => api.status())
    if (value) status.value = value
    return value
  }

  async function refreshHealth() {
    if (!contextReady.value) {
      error.value = 'Tenant and selected vCPPS are required before source readiness can be checked.'
      return
    }
    availability.value = []
    const value = await withBusy('health', () => api.health(context))
    if (value) availability.value = value
    return value
  }

  async function previewPlan() {
    if (!queryReady.value) {
      error.value = 'Enter a question and select Tenant + vCPPS context before previewing a source plan.'
      return
    }
    clearTransaction()
    const value = await withBusy('plan', () => api.plan(question.value.trim(), context, actor, mode.value))
    if (value) {
      planResult.value = value
      availability.value = value.availability
    }
    return value
  }

  async function run() {
    if (!queryReady.value) {
      error.value = 'Enter a question and select Tenant + vCPPS context before executing.'
      return
    }
    clearTransaction()
    const value = await withBusy('execute', () => api.execute(question.value.trim(), context, actor, mode.value))
    if (value) {
      result.value = value
      planResult.value = {
        correlation_id: value.correlation_id,
        request_id: value.request_id,
        context: value.context,
        availability: value.availability,
        plan: value.plan
      }
      availability.value = value.availability
    }
    return value
  }

  async function loadReplay(correlationId: string) {
    if (!requireContext() || !correlationId.trim()) return
    clearTransaction()
    const value = await withBusy('replay', () => api.replay(correlationId.trim()).catch((e: unknown) => {
      throw new Error(replayErrorMessage(e instanceof Error ? e.message : String(e)))
    }))
    if (value) {
      result.value = value
      planResult.value = {
        correlation_id: value.correlation_id,
        request_id: value.request_id,
        context: value.context,
        availability: value.availability,
        plan: value.plan
      }
      availability.value = value.availability
    }
    return value
  }

  async function testSource(source: SourceCode, capability?: string, parameters: Record<string, unknown> = {}) {
    if (!contextReady.value) {
      error.value = 'Tenant and selected vCPPS are required before testing a source.'
      return
    }
    const value = await withBusy(`test-${source}`, () => api.testSource(source, context, capability, actor, parameters))
    if (value) {
      sourceTests.value = { ...sourceTests.value, [source]: value }
      const index = availability.value.findIndex(x => x.source === source)
      if (index >= 0) availability.value[index] = value.availability
    }
    return value
  }

  async function loadPolicies() {
    if (!requireContext()) return
    // A failed read stays with the governance panel: policy administration is
    // not bound on every deployment, and that is a state to show, not an error banner.
    const value = await withBusy('policies', async () => {
      try {
        return { items: await api.listPolicies(), message: null as string | null }
      } catch (e) {
        return { items: null, message: e instanceof Error ? e.message : String(e) }
      }
    })
    if (value) {
      if (value.items) policies.value = value.items
      policiesError.value = value.message
    }
    return value?.items ?? undefined
  }

  async function savePolicy(profile: SourcePolicyProfile) {
    if (!requireContext()) return
    if (!allowPolicyMutation()) {
      error.value = 'Policy editing is disabled until platform admin authorization is bound.'
      return
    }
    const value = await withBusy('policy-save', () => api.updatePolicy(profile, actor))
    if (value) {
      const index = policies.value.findIndex(x => x.source === value.source)
      policies.value = index < 0
        ? [...policies.value, value]
        : policies.value.map((x, i) => i === index ? value : x)
    }
    return value
  }

  async function loadDocuments() {
    if (!requireContext()) return
    const value = await withBusy('documents', async () => {
      try {
        return { items: await api.listDocuments(context), message: null as string | null }
      } catch (e) {
        return { items: null, message: e instanceof Error ? e.message : String(e) }
      }
    })
    if (value) {
      documents.value = value.items
      documentsError.value = value.message
    }
    return value?.items ?? undefined
  }

  /** Approve a document for AI use, or withdraw the approval, then reload the register.
   *  The outcome stays in the Documents panel; a refusal does not raise the global banner. */
  async function setDocumentApproval(docId: string, approved: boolean) {
    if (!requireContext()) return undefined
    approvalMessage.value = null
    const value = await withBusy('document-approval', async () => {
      try {
        return { result: await api.setDocumentApproval(docId, context.vcpps_id, approved), failure: null as string | null }
      } catch (e) {
        const text = e instanceof Error ? e.message : String(e)
        // Show the server's sentence, not the JSON envelope around it.
        return { result: null, failure: /"message":"([^"]+)"/.exec(text)?.[1] ?? text }
      }
    })
    if (!value) return undefined
    if (value.result) {
      const done = approved ? 'Approved for AI use' : 'Approval withdrawn'
      approvalMessage.value = { tone: value.result.search_updated ? 'positive' : 'warning', text: value.result.search_updated
        ? `${done} in the vCPPS platform; search follows it now.`
        : `${done} in the vCPPS platform; search follows at the next document sync.` }
      await loadDocuments()
    } else {
      approvalMessage.value = { tone: 'danger', text: `Not changed. ${value.failure}` }
    }
    return value.result ?? undefined
  }

  function clearError() { error.value = null }
  function clearTransaction() {
    planResult.value = null
    result.value = null
    sourceTests.value = {}
    error.value = null
  }

  if (options.reloadOnScopeChange) {
    watch([contextVersion, contextReady], ([, ready]) => {
      if (!ready) return
      void refreshHealth()
      if (mode.value === 'admin') {
        void loadPolicies()
        void loadDocuments()
      }
    })
  }

  return {
    mode, context, actor, question, availability, planResult, result, status, policies, sourceTests,
    documents, documentsError, loadDocuments, setDocumentApproval, approvalMessage, policiesError,
    busy, loading, executing, replaying, error, lastCompletedOperation, contextReady, queryReady,
    activePlan, decisions, selectedCount, contributedCount, blockingGaps, partialGaps,
    blockedReason, setBlockedReason, setContext, setActor, refreshStatus, refreshHealth, previewPlan, run, loadReplay,
    testSource, loadPolicies, savePolicy, clearError, clearTransaction
  }
}

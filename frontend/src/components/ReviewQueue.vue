<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { AgenticReviewRequestItem, ModelingContextContract, ReviewRequestStatus } from '../types'
import { applyReviewRequest, decideReviewRequest, deleteReviewRequest, fetchReviewRequests } from '../api/dashboard'

const props = defineProps<{ context?: ModelingContextContract | null }>()
const emit = defineEmits<{ navigateToGenai: [] }>()

const loading = ref(false)
const error = ref<string | null>(null)
const items = ref<AgenticReviewRequestItem[]>([])
const selectedId = ref<string>('')
const filterStatus = ref<string>('')
const actionLoading = ref(false)
const note = ref('')
const applyTarget = ref<'plc_rule' | 'bp_machine' | 'ambp_machine'>('plc_rule')
const ruleId = ref('')
const sku = ref('')
const processAreaId = ref('')
const machineId = ref('')
const applyPayloadText = ref('{}')
const actionNotice = ref('')

const selectedItem = computed(() => items.value.find((it) => it.request_id === selectedId.value) ?? null)
const selectedStatus = computed(() => String(selectedItem.value?.status ?? '').trim().toLowerCase())

const statusOptions: Array<{ value: string; label: string }> = [
  { value: '', label: 'All statuses' },
  { value: 'pending_review', label: 'Pending review' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'applied', label: 'Applied' },
  { value: 'apply_failed', label: 'Apply failed' },
]

const canApprove = computed(() => selectedStatus.value === 'pending_review' || selectedStatus.value === 'rejected')
const canReject = computed(() => selectedStatus.value === 'pending_review' || selectedStatus.value === 'approved')
const applyAvailable = computed(() => String(selectedItem.value?.source_type ?? '').trim().toLowerCase() === 'draft_logic')
const canApply = computed(() => {
  if (!selectedItem.value || selectedStatus.value !== 'approved') return false
  if (!applyAvailable.value) return false
  if (applyTarget.value === 'plc_rule') return Boolean(ruleId.value.trim())
  return Boolean(sku.value.trim() && processAreaId.value.trim() && machineId.value.trim())
})

const applyHint = computed(() => {
  if (!selectedItem.value) return 'Select a request first.'
  if (selectedStatus.value !== 'approved') return 'Only approved requests can be applied.'
  if (!applyAvailable.value) return 'Only draft no-code logic requests are eligible for apply.'
  if (applyTarget.value === 'plc_rule') return 'Provide a PLC rule ID, then apply through vCPPS.'
  return 'Provide SKU, process area ID, and machine ID, then apply through vCPPS.'
})

function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? {}, null, 2)
  } catch {
    return '{}'
  }
}

const selectedSummary = computed(() => String(selectedItem.value?.summary ?? '').trim())
const selectedRecommendation = computed(() => String(selectedItem.value?.recommendation ?? '').trim())
const selectedPayloadPreview = computed(() => prettyJson((selectedItem.value?.payload as Record<string, unknown> | undefined) ?? {}))
const selectedContextPreview = computed(() => prettyJson((selectedItem.value?.context as Record<string, unknown> | undefined) ?? {}))
const selectedDecisionPreview = computed(() => selectedItem.value?.decision ? prettyJson(selectedItem.value.decision) : '')
const selectedApplyResultPreview = computed(() => selectedItem.value?.apply_result ? prettyJson(selectedItem.value.apply_result) : '')
const selectedEvidenceLabels = computed(() => {
  const refs = selectedItem.value?.evidence_refs ?? []
  return refs
    .map((ref) => String((ref as Record<string, unknown>)?.label ?? '').trim())
    .filter(Boolean)
})

function statusLabel(status: string | undefined): string {
  const normalized = String(status ?? '').trim().toLowerCase()
  if (!normalized) return 'unknown'
  return normalized.replace(/_/g, ' ')
}

function statusChipClass(status: ReviewRequestStatus | undefined): string {
  const normalized = String(status ?? '').trim().toLowerCase()
  if (normalized === 'pending_review') {
    return 'bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-700'
  }
  if (normalized === 'approved') {
    return 'bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-900/30 dark:text-emerald-200 dark:border-emerald-700'
  }
  if (normalized === 'rejected') {
    return 'bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-900/30 dark:text-rose-200 dark:border-rose-700'
  }
  if (normalized === 'applied') {
    return 'bg-sky-100 text-sky-800 border border-sky-300 dark:bg-sky-900/30 dark:text-sky-200 dark:border-sky-700'
  }
  if (normalized === 'apply_failed') {
    return 'bg-red-100 text-red-800 border border-red-300 dark:bg-red-900/30 dark:text-red-200 dark:border-red-700'
  }
  return 'bg-slate-100 text-slate-700 border border-slate-300 dark:bg-slate-800/60 dark:text-slate-200 dark:border-slate-600'
}

function formatWhen(ts?: string | null): string {
  if (!ts) return 'n/a'
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return String(ts)
  return d.toLocaleString()
}

function sourceLabel(source?: string | null): string {
  const normalized = String(source ?? '').trim().toLowerCase()
  if (!normalized) return 'Unknown'
  if (normalized === 'draft_logic') return 'Draft no-code logic'
  if (normalized === 'recommend') return 'Recommendation'
  if (normalized === 'explain') return 'Explanation'
  return normalized.replace(/_/g, ' ')
}

function seedApplyFieldsFromPayload(item: AgenticReviewRequestItem | null): void {
  if (!item) return
  const payload = (item.payload as Record<string, unknown> | undefined) ?? {}
  const output = (payload.output as Record<string, unknown> | undefined) ?? payload
  applyPayloadText.value = prettyJson(output)

  const payloadRuleId = String(
    (output.rule_id ?? output.ruleId ?? (output as { id?: unknown }).id ?? '') as string
  ).trim()
  if (payloadRuleId) ruleId.value = payloadRuleId

  const ctx = (item.context ?? {}) as Record<string, unknown>
  if (!sku.value) sku.value = String((ctx.sku ?? '') as string).trim()
  const ctxArea = String((ctx.process_area ?? '') as string).trim()
  if (!processAreaId.value && ctxArea) processAreaId.value = ctxArea
  const lineId = String((ctx.line_id ?? '') as string).trim()
  if (!machineId.value && lineId && lineId !== 'context_stream') machineId.value = lineId
}

async function load() {
  if (!props.context?.tenantId || !props.context?.vcppsId) {
    items.value = []
    return
  }

  loading.value = true
  error.value = null
  actionNotice.value = ''
  try {
    const response = await fetchReviewRequests({
      tenantId: props.context.tenantId,
      plantId: props.context.vcppsId,
      status: filterStatus.value || undefined,
      limit: 100,
    })

    items.value = response.items
    if (!selectedId.value && items.value.length) {
      selectedId.value = items.value[0].request_id
    }
    if (selectedId.value && !items.value.some((item) => item.request_id === selectedId.value)) {
      selectedId.value = items.value[0]?.request_id ?? ''
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Failed to load review queue.'
  } finally {
    loading.value = false
  }
}

async function runDecision(decision: 'approve' | 'reject') {
  if (!selectedItem.value) return
  actionLoading.value = true
  actionNotice.value = ''
  try {
    await decideReviewRequest(selectedItem.value.request_id, {
      decision,
      reviewer_id: props.context?.userId,
      reviewer_display_name: props.context?.userDisplayName,
      note: note.value || undefined,
      simulation_precheck_passed: decision === 'approve' ? true : undefined,
    })
    actionNotice.value = decision === 'approve' ? 'Request approved and ready for controlled apply.' : 'Request rejected.'
    await load()
  } catch (e) {
    actionNotice.value = e instanceof Error ? e.message : 'Decision failed.'
  } finally {
    actionLoading.value = false
  }
}

async function runApply() {
  if (!selectedItem.value) return

  actionLoading.value = true
  actionNotice.value = ''

  let payload: Record<string, unknown> = {}
  try {
    payload = JSON.parse(applyPayloadText.value || '{}') as Record<string, unknown>
  } catch {
    actionNotice.value = 'Apply payload must be valid JSON.'
    actionLoading.value = false
    return
  }

  try {
    const result = await applyReviewRequest(selectedItem.value.request_id, {
      apply_target: applyTarget.value,
      payload,
      simulation_precheck_passed: true,
      note: note.value || undefined,
      rule_id: ruleId.value || undefined,
      sku: sku.value || undefined,
      process_area_id: processAreaId.value || undefined,
      machine_id: machineId.value || undefined,
      reviewer_id: props.context?.userId,
      reviewer_display_name: props.context?.userDisplayName,
    })
    const status = String(result.status ?? 'unknown')
    const applyResult = (result.apply_result as Record<string, unknown> | undefined) ?? {}
    const platformStatus = String(applyResult.platform_status_code ?? 'n/a')
    actionNotice.value = `Apply completed with queue status: ${status} (platform status: ${platformStatus})`
    await load()
  } catch (e) {
    actionNotice.value = e instanceof Error ? e.message : 'Apply failed.'
  } finally {
    actionLoading.value = false
  }
}

async function runDelete() {
  if (!selectedItem.value) return
  actionLoading.value = true
  actionNotice.value = ''
  try {
    await deleteReviewRequest(selectedItem.value.request_id)
    actionNotice.value = 'Queue item deleted.'
    selectedId.value = ''
    await load()
  } catch (e) {
    actionNotice.value = e instanceof Error ? e.message : 'Delete failed.'
  } finally {
    actionLoading.value = false
  }
}

watch(
  () => [props.context?.tenantId, props.context?.vcppsId, filterStatus.value],
  () => {
    void load()
  },
  { immediate: true }
)

watch(selectedItem, (item) => {
  if (!item) return
  note.value = ''
  applyTarget.value = 'plc_rule'
  ruleId.value = ''
  sku.value = ''
  processAreaId.value = ''
  machineId.value = ''
  seedApplyFieldsFromPayload(item)
})

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="px-4 py-5 md:px-8 md:py-6 text-gray-900 dark:text-slate-100">
    <button
      type="button"
      class="mb-5 inline-flex items-center gap-2 text-sm text-gray-700 dark:text-slate-300 hover:text-[#9d6843] dark:hover:text-[#ecbe41]"
      @click="emit('navigateToGenai')"
    >
      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
      </svg>
      Back to GenAI
    </button>

    <section class="tiemac-panel rounded-xl p-5 md:p-8">
      <div class="rounded-2xl border border-[#e2c9b6] dark:border-[#6f5a49] bg-gradient-to-r from-[#fff7ef] to-[#fff2e2] dark:from-[#2e2722] dark:to-[#231d18] p-5 md:p-6">
        <p class="text-[11px] uppercase tracking-[0.16em] text-[#b36a28] dark:text-[#ecbe41] font-semibold">Human-In-The-Loop</p>
        <h2 class="mt-1 text-2xl md:text-3xl font-semibold text-[#2b1f16] dark:text-[#f6e4cd] leading-tight">Review Queue</h2>
        <p class="mt-2 text-sm md:text-base text-gray-700 dark:text-slate-300">
          Review AI outputs, approve or reject, then apply approved no-code logic through vCPPS controls.
        </p>

        <div class="mt-4 flex flex-wrap items-center gap-3">
          <label class="text-xs text-gray-700 dark:text-slate-300">Status filter</label>
          <select v-model="filterStatus" class="tiemac-input px-2 py-1 text-xs">
            <option v-for="option in statusOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
          <button type="button" class="tiemac-btn-secondary px-3 py-1.5 rounded text-xs font-medium" @click="load">Refresh</button>
        </div>
      </div>

      <div class="mt-6">
        <div v-if="error" class="rounded-lg border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/20 p-3 text-sm text-red-700 dark:text-red-300">{{ error }}</div>
        <div v-else-if="loading" class="text-sm text-gray-600 dark:text-slate-300">Loading review requests...</div>
        <div v-else-if="!props.context?.tenantId || !props.context?.vcppsId" class="rounded-lg border border-dashed border-amber-300 dark:border-amber-700 p-3 text-sm text-gray-700 dark:text-slate-300">
          Select a modeling context first to view review queue items.
        </div>
        <div v-else class="grid grid-cols-1 xl:grid-cols-[340px_minmax(0,1fr)] gap-6 md:gap-8">
          <aside class="rounded-xl border border-[#d7c0ac] dark:border-[#6f5a49] bg-[#fffaf5] dark:bg-[#2a2420] p-4 md:p-5 h-fit">
            <h3 class="text-sm font-semibold text-[#7a4b2a] dark:text-[#ecbe41]">Queued requests</h3>
            <p class="mt-1 text-xs text-gray-600 dark:text-slate-400">Select a request to review details and available actions.</p>

            <div class="mt-3 max-h-[560px] overflow-y-auto space-y-2 pr-1">
              <button
                v-for="item in items"
                :key="item.request_id"
                type="button"
                class="w-full min-h-[66px] rounded-xl border px-3 py-2.5 text-left text-sm transition"
                :class="selectedId === item.request_id
                  ? 'border-[#c66d28] bg-[#ffeddc] text-[#5d3518] shadow-sm dark:border-[#ecbe41] dark:bg-[#3a2f24] dark:text-[#f3deb4]'
                  : 'border-[#d8c3b1] bg-white text-[#4b3728] hover:bg-[#fff2e6] dark:border-[#6f5a49] dark:bg-[#1e1916] dark:text-slate-200 dark:hover:bg-[#312821]'"
                @click="selectedId = item.request_id"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="font-semibold text-xs truncate">{{ item.request_id }}</div>
                  <span class="text-[10px] px-1.5 py-0.5 rounded-full" :class="statusChipClass(item.status)">{{ statusLabel(item.status) }}</span>
                </div>
                <div class="mt-1 text-[11px] opacity-80">{{ formatWhen(item.created_at) }}</div>
                <div class="mt-1 text-[11px] truncate">{{ item.goal || sourceLabel(item.source_type) }}</div>
              </button>
            </div>

            <div v-if="!items.length" class="mt-3 rounded-lg border border-dashed border-amber-300 dark:border-amber-700 p-3 text-xs text-gray-700 dark:text-slate-300">
              No queue items found for this filter.
            </div>
          </aside>

          <main v-if="selectedItem" class="space-y-6 md:space-y-7">
            <section class="rounded-xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-5 md:p-6">
              <h3 class="text-lg md:text-xl font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Review Details</h3>
              <div class="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                <div><span class="font-semibold">Status:</span> {{ statusLabel(selectedItem.status) }}</div>
                <div><span class="font-semibold">Source:</span> {{ sourceLabel(selectedItem.source_type) }}</div>
                <div><span class="font-semibold">Goal:</span> {{ selectedItem.goal || 'n/a' }}</div>
                <div><span class="font-semibold">Updated:</span> {{ formatWhen(selectedItem.updated_at || selectedItem.created_at) }}</div>
              </div>

              <div class="mt-4 space-y-3">
                <article class="rounded-lg border border-slate-200 dark:border-slate-700 bg-[#faf8f5] dark:bg-[#211c19] p-3.5">
                  <h4 class="text-sm font-semibold text-gray-900 dark:text-slate-100">What this review is about</h4>
                  <p class="mt-1 text-sm text-gray-800 dark:text-slate-200 whitespace-pre-wrap">{{ selectedSummary || 'No summary provided.' }}</p>
                </article>

                <article class="rounded-lg border border-slate-200 dark:border-slate-700 bg-[#faf8f5] dark:bg-[#211c19] p-3.5">
                  <h4 class="text-sm font-semibold text-gray-900 dark:text-slate-100">Recommendation</h4>
                  <p class="mt-1 text-sm text-gray-800 dark:text-slate-200 whitespace-pre-wrap">{{ selectedRecommendation || 'No recommendation text provided.' }}</p>
                </article>

                <article class="rounded-lg border border-slate-200 dark:border-slate-700 bg-[#faf8f5] dark:bg-[#211c19] p-3.5">
                  <h4 class="text-sm font-semibold text-gray-900 dark:text-slate-100">Evidence used</h4>
                  <ul v-if="selectedEvidenceLabels.length" class="mt-1 list-disc ml-5 text-sm text-gray-800 dark:text-slate-200 space-y-1">
                    <li v-for="(label, idx) in selectedEvidenceLabels" :key="`${label}-${idx}`">{{ label }}</li>
                  </ul>
                  <p v-else class="mt-1 text-sm text-gray-600 dark:text-slate-400">No evidence labels provided.</p>
                </article>
              </div>
            </section>

            <section class="rounded-xl border border-[#e5d4c6] dark:border-[#5f4b3f] bg-white/85 dark:bg-[#1f1a17] p-5 md:p-6">
              <h3 class="text-lg md:text-xl font-semibold text-[#3b2a1f] dark:text-[#f4ddc2]">Human Actions</h3>
              <p class="mt-1 text-sm text-gray-700 dark:text-slate-300">Approve or reject first. Apply is enabled only for approved draft no-code logic.</p>

              <label class="block mt-3 text-xs text-gray-600 dark:text-slate-400">
                Reviewer note
                <textarea v-model="note" rows="2" class="tiemac-input mt-1 w-full px-2 py-1" placeholder="Optional rationale for audit trail..." />
              </label>

              <div class="mt-3 flex flex-wrap gap-2">
                <button type="button" class="px-3 py-1.5 rounded text-xs font-semibold border border-emerald-500 text-emerald-700 dark:text-emerald-200 disabled:opacity-45" :disabled="actionLoading || !canApprove" @click="runDecision('approve')">Approve</button>
                <button type="button" class="px-3 py-1.5 rounded text-xs font-semibold border border-rose-500 text-rose-700 dark:text-rose-200 disabled:opacity-45" :disabled="actionLoading || !canReject" @click="runDecision('reject')">Reject</button>
                <button type="button" class="tiemac-btn-secondary px-3 py-1.5 rounded text-xs font-semibold disabled:opacity-45" :disabled="actionLoading" @click="runDelete">Delete</button>
              </div>

              <div class="mt-4 rounded-lg border border-[#d7c0ac] dark:border-[#6f5a49] bg-[#fffaf5] dark:bg-[#2a2420] p-3">
                <div class="text-sm font-semibold text-[#7a4b2a] dark:text-[#ecbe41]">Apply to vCPPS</div>
                <p class="mt-1 text-xs text-gray-700 dark:text-slate-300">{{ applyHint }}</p>

                <div v-if="applyAvailable" class="mt-3 space-y-2">
                  <select v-model="applyTarget" class="tiemac-input w-full px-2 py-1 text-xs">
                    <option value="plc_rule">plc_rule</option>
                    <option value="bp_machine">bp_machine</option>
                    <option value="ambp_machine">ambp_machine</option>
                  </select>

                  <input v-if="applyTarget === 'plc_rule'" v-model="ruleId" class="tiemac-input w-full px-2 py-1 text-xs" placeholder="rule_id" />
                  <template v-else>
                    <input v-model="sku" class="tiemac-input w-full px-2 py-1 text-xs" placeholder="sku" />
                    <input v-model="processAreaId" class="tiemac-input w-full px-2 py-1 text-xs" placeholder="process_area_id" />
                    <input v-model="machineId" class="tiemac-input w-full px-2 py-1 text-xs" placeholder="machine_id" />
                  </template>

                  <label class="block text-[11px] text-gray-600 dark:text-slate-400">
                    Apply payload JSON
                    <textarea v-model="applyPayloadText" rows="9" class="tiemac-input mt-1 w-full px-2 py-1 font-mono text-[11px]" />
                  </label>

                  <button type="button" class="tiemac-btn-primary px-3 py-1.5 rounded text-xs font-semibold disabled:opacity-50" :disabled="actionLoading || !canApply" @click="runApply">
                    {{ actionLoading ? 'Working...' : 'Apply' }}
                  </button>
                </div>
              </div>

              <div v-if="actionNotice" class="mt-3 text-xs rounded-lg px-3 py-2 border border-[#dec7b3] dark:border-[#56463a] bg-[#fff8ef] dark:bg-[#322b28]">
                {{ actionNotice }}
              </div>
            </section>

            <details class="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-4 md:p-5">
              <summary class="cursor-pointer text-sm font-semibold text-gray-800 dark:text-slate-200">Technical details</summary>
              <div class="mt-3 space-y-3">
                <div>
                  <p class="text-xs font-semibold text-gray-700 dark:text-slate-300">Context</p>
                  <pre class="mt-1 text-[11px] whitespace-pre-wrap break-words text-gray-700 dark:text-slate-300">{{ selectedContextPreview }}</pre>
                </div>
                <div>
                  <p class="text-xs font-semibold text-gray-700 dark:text-slate-300">Payload</p>
                  <pre class="mt-1 text-[11px] whitespace-pre-wrap break-words text-gray-700 dark:text-slate-300">{{ selectedPayloadPreview }}</pre>
                </div>
                <div v-if="selectedDecisionPreview">
                  <p class="text-xs font-semibold text-gray-700 dark:text-slate-300">Latest decision</p>
                  <pre class="mt-1 text-[11px] whitespace-pre-wrap break-words text-gray-700 dark:text-slate-300">{{ selectedDecisionPreview }}</pre>
                </div>
                <div v-if="selectedApplyResultPreview">
                  <p class="text-xs font-semibold text-gray-700 dark:text-slate-300">Latest apply result</p>
                  <pre class="mt-1 text-[11px] whitespace-pre-wrap break-words text-gray-700 dark:text-slate-300">{{ selectedApplyResultPreview }}</pre>
                </div>
              </div>
            </details>
          </main>

          <main v-else class="rounded-xl border border-dashed border-[#d7c0ac] dark:border-[#6f5a49] bg-[#fffaf5] dark:bg-[#2a2420] p-5 text-sm text-gray-700 dark:text-slate-300">
            Select a queued request from the left to view full details and available actions.
          </main>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import {
  Activity, ArrowRight, Check, CheckCircle2, ChevronDown, CircleAlert,
  Clock3, FileCheck2, FileClock, LockKeyhole, Play, RefreshCw, RotateCcw,
  ShieldAlert, ShieldCheck, ShieldX, SlidersHorizontal, XCircle
} from 'lucide-vue-next'
import type {
  BackupSnapshot, BackupPolicy, BackupCommand, TabId, EditablePolicyFields,
  Permission, PolicyValidationResult
} from '../types/backup'
import { useBackupAdminHost } from '../host/bridge'
import { useBackupCommands } from '../composables/useBackupCommands'
import {
  can, canApproveRestore, createIdempotencyKey, policyFields, reasonError,
  sanitizeReason, validatePolicyLocally, activeCommand
} from '../services/workflow-validation'
import { friendlyCommandError } from '../services/command-errors'
import { formatUtc } from '../services/format'

const props = defineProps<{ tab: TabId; snapshot: BackupSnapshot }>()
const emit = defineEmits<{ changed: [] }>()
const host = useBackupAdminHost()
const { commands, loading: pollLoading, error: pollError, lastChecked, activeCount, refresh } = useBackupCommands()
const saving = ref(false)
const commandError = ref<string | null>(null)
const notice = ref<string | null>(null)
const pendingKeys = new Map<string, string>()
function requestKey(fingerprint: string): string {
  let key = pendingKeys.get(fingerprint)
  if (!key) { key = createIdempotencyKey(); pendingKeys.set(fingerprint, key) }
  return key
}
const requestReason = ref('')
const policyReason = ref('')
const policyStateReason = ref('')
const restoreReason = ref('')
const approvalReason = ref('')
const policyApprovalReason = ref('')
const policyIndependentAcknowledged = ref(false)
const selectedPolicyReviewId = ref('')
const selectedAssetId = ref(props.snapshot.assets.find(a => a.policyId)?.id || '')
const selectedPolicyId = ref(props.snapshot.policies[0]?.id || '')
const selectedRestorePoint = ref(props.snapshot.recoveryPoints.find(p => p.copyNasVerified && p.copyImmutableVerified)?.id || '')
const selectedReviewId = ref('')
const showPolicyEditor = ref(false)
const riskAcknowledged = ref(false)
const isolationAcknowledged = ref(false)
const independentAcknowledged = ref(false)
const expiryHours = ref<24 | 48 | 72>(24)
const filterKind = ref('ALL')
const showCount = ref(8)
const validated = ref<PolicyValidationResult | null>(null)
const policy = computed(() => props.snapshot.policies.find(p => p.id === selectedPolicyId.value))
const asset = computed(() => props.snapshot.assets.find(a => a.id === selectedAssetId.value))
const policyForAsset = computed(() => props.snapshot.policies.find(p => p.id === asset.value?.policyId))
const recoveryPoint = computed(() => props.snapshot.recoveryPoints.find(p => p.id === selectedRestorePoint.value))
const reviewableRequests = computed(() => commands.value.filter(c => c.kind === 'SANDBOX_RESTORE' && c.state === 'WAITING_APPROVAL'))
const reviewablePolicies = computed(() => commands.value.filter(c => ['POLICY_REVISION','POLICY_STATE'].includes(c.kind) && c.state === 'WAITING_APPROVAL'))
const policyReviewTarget = computed(() => reviewablePolicies.value.find(c => c.id === selectedPolicyReviewId.value))
const policyApprovalAllowed = computed(() => !!policyReviewTarget.value && can(host.identity,'backup.policy.approve') && !!host.identity.subjectId && !!policyReviewTarget.value.requestedBySubjectId && policyReviewTarget.value.requestedBySubjectId !== host.identity.subjectId)
const reviewTarget = computed(() => reviewableRequests.value.find(c => c.id === selectedReviewId.value))
const editor = reactive<EditablePolicyFields>(policyFields(props.snapshot.policies[0] ?? {
  scheduleUtc:'01:00', retention: { daily: 14, weekly: 8, monthly: 12 }, maxTransferMiBps: 30
} as BackupPolicy))
const localPolicyErrors = computed(() => validatePolicyLocally(editor))
const permission = (value: Permission) => can(host.identity, value)
const targetPinned = computed(() => {
  const b = props.snapshot.binding
  return b.subscriptionId.toLowerCase() === 'c53ece97-bc2e-4929-93b6-a9a0076e3140' &&
    b.resourceGroup === 'Tiemac_Off_Prem' && b.preferredRegion.toLowerCase() === 'eastus' &&
    (!b.effectiveRegion || b.effectiveRegion.toLowerCase() === 'eastus' || (b.regionExceptionApproved && !!b.exceptionReason))
})
const commandRows = computed(() => commands.value.filter(c => filterKind.value === 'ALL' || c.kind === filterKind.value).slice(0, showCount.value))
const approvalAllowed = computed(() => !!reviewTarget.value && canApproveRestore(host.identity, reviewTarget.value))
watch(selectedPolicyId, () => {
  if (policy.value) Object.assign(editor, policyFields(policy.value))
  validated.value = null; showPolicyEditor.value = false
})
watch(() => policy.value?.revision, () => { if (policy.value) Object.assign(editor, policyFields(policy.value)); validated.value = null })
watch(editor, () => { validated.value = null }, { deep: true })
watch(() => props.tab, () => { commandError.value = null; notice.value = null; showCount.value = 8 })

function begin(): void { commandError.value = null; notice.value = null }
function ok(reason: string): boolean {
  if (!targetPinned.value) { commandError.value = 'Azure binding is unverified.'; return false }
  const issue = reasonError(reason)
  if (issue) { commandError.value = issue; return false }
  return true
}
async function perform(work: () => Promise<BackupCommand>, fingerprint: string): Promise<void> {
  saving.value = true; begin()
  try {
    const result = await work()
    pendingKeys.delete(fingerprint)
    notice.value = `Accepted as ${result.id} (${result.state.toLowerCase().split('_').join(' ')}). This is not yet evidence of execution or recovery.`
    await refresh()
    emit('changed')
  } catch (cause) { commandError.value = friendlyCommandError(cause) }
  finally { saving.value = false }
}
async function requestRun() {
  if (!permission('backup.operate') || !asset.value || !policyForAsset.value || !policyForAsset.value.enabled || !ok(requestReason.value)) return
  const fingerprint = JSON.stringify(['run',asset.value.id,policyForAsset.value.id,sanitizeReason(requestReason.value)])
  await perform(() => host.api.requestBackup({
    assetId: asset.value!.id, policyId: policyForAsset.value!.id,
    reason: sanitizeReason(requestReason.value), idempotencyKey: requestKey(fingerprint)
  }), fingerprint)
  if (!commandError.value) requestReason.value = ''
}
async function validatePolicyOnServer() {
  if (!permission('backup.policy.manage') || !policy.value || localPolicyErrors.value.length || saving.value) return
  begin(); saving.value = true
  try {
    const submittedFields = { ...editor }
    const selectedId = policy.value.id
    const submittedRevision = policy.value.revision
    const result = await host.api.validatePolicy(selectedId, { expectedRevision: submittedRevision, proposed: submittedFields })
    if (selectedId !== policy.value?.id || submittedRevision !== policy.value?.revision || JSON.stringify(submittedFields) !== JSON.stringify(editor)) {
      commandError.value = 'The draft changed during validation. Validate the current values again.'
      return
    }
    validated.value = result
    if (!result.valid) commandError.value = 'The backend rejected this policy draft. Resolve the validation findings.'
    else notice.value = 'Server validation passed. Submit a change request; any required approval is processed separately.'
  } catch (cause) { commandError.value = friendlyCommandError(cause) }
  finally { saving.value = false }
}
async function proposePolicy() {
  if (!permission('backup.policy.manage') || !policy.value || !validated.value?.valid || !validated.value.validationToken || validated.value.validatedRevision !== policy.value.revision || !ok(policyReason.value)) return
  const p = policy.value
  const fingerprint = JSON.stringify(['policy',p.id,p.revision,editor,sanitizeReason(policyReason.value)])
  await perform(() => host.api.proposePolicy(p.id, {
    expectedRevision: p.revision, proposed: { ...editor }, validationToken: validated.value!.validationToken!,
    reason: sanitizeReason(policyReason.value), idempotencyKey: requestKey(fingerprint)
  }), fingerprint)
  if (!commandError.value) { policyReason.value = ''; validated.value = null; showPolicyEditor.value = false }
}
async function requestStateChange() {
  const p = policy.value
  if (!permission('backup.policy.manage') || !p || !riskAcknowledged.value || !ok(policyStateReason.value)) return
  const fingerprint = JSON.stringify(['state',p.id,p.revision,p.enabled,sanitizeReason(policyStateReason.value)])
  await perform(() => host.api.requestPolicyState(p.id, {
    expectedRevision: p.revision, action: p.enabled ? 'REQUEST_PAUSE' : 'REQUEST_RESUME',
    acknowledgeRisk: true, reason: sanitizeReason(policyStateReason.value), idempotencyKey: requestKey(fingerprint)
  }), fingerprint)
  if (!commandError.value) { riskAcknowledged.value = false; policyStateReason.value = '' }
}
async function requestSandbox() {
  const p = recoveryPoint.value
  if (!permission('backup.restore.request') || !p || !p.copyNasVerified || !p.copyImmutableVerified || !isolationAcknowledged.value || !ok(restoreReason.value)) return
  const fingerprint = JSON.stringify(['restore',p.id,expiryHours.value,sanitizeReason(restoreReason.value)])
  await perform(() => host.api.requestSandboxRestore({
    recoveryPointId: p.id, target: 'ISOLATED_SANDBOX', expiryHours: expiryHours.value,
    acknowledgeIsolation: true, reason: sanitizeReason(restoreReason.value), idempotencyKey: requestKey(fingerprint)
  }), fingerprint)
  if (!commandError.value) { restoreReason.value = ''; isolationAcknowledged.value = false }
}
async function decideRestore(decision: 'APPROVE' | 'REJECT') {
  const target = reviewTarget.value
  if (!target || !approvalAllowed.value || !independentAcknowledged.value || !ok(approvalReason.value)) return
  const fingerprint = JSON.stringify(['decision',target.id,decision,sanitizeReason(approvalReason.value)])
  await perform(() => host.api.decideRestore(target.restoreRequestId || target.id, {
    decision, acknowledgeIndependentReview: true,
    reason: sanitizeReason(approvalReason.value), idempotencyKey: requestKey(fingerprint)
  }), fingerprint)
  if (!commandError.value) { approvalReason.value = ''; independentAcknowledged.value = false; selectedReviewId.value = '' }
}
async function decidePolicy(decision: 'APPROVE' | 'REJECT') {
  const target = policyReviewTarget.value
  if (!target || !policyApprovalAllowed.value || !policyIndependentAcknowledged.value || !ok(policyApprovalReason.value)) return
  const fingerprint = JSON.stringify(['policy-decision',target.id,decision,sanitizeReason(policyApprovalReason.value)])
  await perform(() => host.api.decidePolicy(target.id, {
    decision, acknowledgeIndependentReview: true,
    reason: sanitizeReason(policyApprovalReason.value), idempotencyKey: requestKey(fingerprint)
  }), fingerprint)
  if (!commandError.value) { policyApprovalReason.value = ''; policyIndependentAcknowledged.value = false; selectedPolicyReviewId.value = '' }
}
function stateClass(s: string): string { return ['SUCCEEDED'].includes(s) ? 'green' : ['FAILED','REJECTED'].includes(s) ? 'red' : ['WAITING_APPROVAL','VALIDATING'].includes(s) ? 'amber' : 'blue' }
function describeKind(kind: string): string { return kind.split('_').join(' ').toLowerCase() }
</script>

<template>
<div class="cp02-workspace" aria-label="Backup service administration workflows">
  <div class="workflow-intro"><div class="workflow-title"><span class="workflow-title-icon"><component :is="tab === 'policies' ? SlidersHorizontal : tab === 'restore' ? RotateCcw : Play" :size="21"/></span><div><p class="eyebrow">CONTROLLED OPERATIONS / CHECKPOINT 03</p><h2>{{ tab === 'runs' ? 'Start a verified backup' : tab === 'policies' ? 'Policy change desk' : 'Recovery request & approval desk' }}</h2><p>Requests are server-controlled, independently authorized and tracked by correlation ID.</p></div></div><span class="job-badge" :class="host.demo ? 'status-degraded' : 'status-protected'">{{ host.demo ? 'SIMULATED OPERATIONS' : 'BACKEND COMMANDS' }}</span></div>
  <div v-if="!targetPinned" class="workflow-alert error" role="alert"><ShieldX :size="19"/> Azure subscription, resource group or approved region does not match the required deployment. All actions are disabled.</div>
  <div v-if="commandError" class="workflow-alert error" role="alert"><XCircle :size="18"/> {{ commandError }}</div>
  <div v-if="notice" class="workflow-alert success" role="status"><CheckCircle2 :size="18"/> {{ notice }}</div>

  <section v-if="tab === 'runs'" class="workflow-card">
    <div class="workflow-fields">
      <label><span>Protected source</span><select v-model="selectedAssetId"><option v-for="a in snapshot.assets.filter(a => a.policyId)" :key="a.id" :value="a.id">{{ a.displayName }}</option></select></label>
      <div class="workflow-field-static"><span>Policy</span><strong>{{ policyForAsset?.name ?? 'No enrolled policy' }}</strong><small>{{ policyForAsset?.enabled ? 'Enabled · server validation applies' : 'Policy disabled or missing' }}</small></div>
      <label class="workflow-wide"><span>Reason for the backup</span><textarea v-model="requestReason" rows="2" maxlength="500" placeholder="Explain why this backup is required now (minimum 12 characters)."/></label>
    </div>
    <div class="workflow-footer"><p><LockKeyhole :size="14"/> Backend rechecks identity, policy scope, private storage readiness and duplicate requests.</p><button class="button button-primary" type="button" :disabled="saving || !targetPinned || !permission('backup.operate') || !policyForAsset?.enabled || !!reasonError(requestReason)" @click="requestRun"><Play :size="16"/> {{ saving ? 'Submitting…' : 'Queue backup now' }}</button></div>
    <p v-if="!permission('backup.operate')" class="workflow-readonly"><ShieldAlert :size="15"/> Your Super Admin session is read-only for backup execution.</p>
  </section>

  <section v-else-if="tab === 'policies'" class="workflow-card">
    <div class="workflow-policy-top"><label><span>Backup policy</span><select v-model="selectedPolicyId"><option v-for="p in snapshot.policies" :key="p.id" :value="p.id">{{ p.name }} · r{{ p.revision }}</option></select></label><div class="workflow-policy-actions"><span class="job-badge" :class="policy?.enabled?'status-protected':'status-degraded'">{{ policy?.enabled ? 'ACTIVE' : 'PAUSED' }}</span><button type="button" class="button button-secondary" :disabled="!permission('backup.policy.manage')" @click="showPolicyEditor = !showPolicyEditor"><SlidersHorizontal :size="15"/> {{ showPolicyEditor ? 'Close draft' : 'Edit proposed policy' }}</button></div></div>
    <div v-if="showPolicyEditor && policy" class="workflow-editor">
      <div class="workflow-note"><CircleAlert :size="16"/> Immutable secondary copies cannot be disabled. Retention reductions may require separate compliance approval; server policy is authoritative.</div>
      <div class="workflow-fields four"><label><span>Daily backup time (UTC)</span><input v-model="editor.scheduleHourUtc" type="time"/></label><label><span>Daily retention</span><input v-model.number="editor.daily" type="number" min="7" max="90"/></label><label><span>Weekly retention</span><input v-model.number="editor.weekly" type="number" min="4" max="52"/></label><label><span>Monthly retention</span><input v-model.number="editor.monthly" type="number" min="1" max="36"/></label><label><span>Max transfer (MiB/s)</span><input v-model.number="editor.maxTransferMiBps" type="number" min="1" max="500"/></label><div class="workflow-field-static"><span>Immutable copy</span><strong><ShieldCheck :size="16"/> Required and locked</strong></div></div>
      <ul v-if="localPolicyErrors.length" class="workflow-errors"><li v-for="(e,i) in localPolicyErrors" :key="i">{{ e }}</li></ul>
      <div class="workflow-footer"><p><FileCheck2 :size="15"/> Validate before submitting revision {{ policy.revision + 1 }} for governance review.</p><button type="button" class="button button-secondary" :disabled="saving || !targetPinned || !permission('backup.policy.manage') || !!localPolicyErrors.length" @click="validatePolicyOnServer"><Check :size="15"/> Validate draft</button></div>
      <div v-if="validated" class="workflow-validation"><strong>{{ validated.valid ? 'Validation passed' : 'Validation failed' }}</strong><div v-for="(e,i) in validated.errors" :key="i">{{ e.field }}: {{ e.message }}</div><div v-for="(w,i) in validated.warnings" :key="i">{{ w }}</div></div>
      <template v-if="validated?.valid"><label class="workflow-single-field"><span>Change justification</span><textarea v-model="policyReason" rows="2" maxlength="500" placeholder="Include the operational need, review/impact and expected outcome."/></label><div class="workflow-footer"><p>Submitting does not automatically activate a change that requires approval.</p><button type="button" class="button button-primary" :disabled="saving || !targetPinned || !permission('backup.policy.manage') || !!reasonError(policyReason)" @click="proposePolicy"><ArrowRight :size="16"/> Request policy revision</button></div></template>
    </div>
    <div v-if="policy" class="policy-state-desk"><div><h3>{{ policy.enabled ? 'Request policy pause' : 'Request policy resumption' }}</h3><p>This is a governed request, not an immediate switch. A backup pause may affect RPO and recovery compliance.</p></div><label class="workflow-single-field"><span>Operational justification</span><textarea v-model="policyStateReason" rows="2" maxlength="500"/></label><label class="workflow-checkbox"><input v-model="riskAcknowledged" type="checkbox"/> I understand the risk to backup coverage and confirm that a separate backend approval is required.</label><div class="workflow-footer"><p>Current policy revision: {{ policy.revision }}</p><button type="button" class="button button-secondary" :disabled="saving || !targetPinned || !permission('backup.policy.manage') || !riskAcknowledged || !!reasonError(policyStateReason)" @click="requestStateChange"><Clock3 :size="16"/> Request {{ policy.enabled ? 'pause' : 'resume' }}</button></div></div>
    <div class="policy-review-desk" aria-label="Independent policy approval">
      <div class="workflow-section-head"><ShieldCheck :size="20"/><div><h3>Independent policy approval inbox</h3><p>Effective policy and retention stay unchanged until a separate reviewer approves and a verified backend executor applies the change.</p></div></div>
      <div class="workflow-fields"><label><span>Awaiting policy review</span><select v-model="selectedPolicyReviewId"><option value="">Select pending policy request</option><option v-for="item in reviewablePolicies" :key="item.id" :value="item.id">{{ item.id }} · {{ item.resourceId }} · {{ item.requestedBy }}</option></select></label>
        <div class="workflow-field-static"><span>Separation of duties</span><strong>{{ policyReviewTarget ? policyApprovalAllowed ? 'Independent reviewer' : 'Reviewer not authorized / same requester' : 'Select a request' }}</strong></div>
        <label class="workflow-wide"><span>Review justification</span><textarea v-model="policyApprovalReason" rows="2" maxlength="500" placeholder="State impact, retention review and decision."/></label></div>
      <label class="workflow-checkbox"><input v-model="policyIndependentAcknowledged" type="checkbox"/> I independently reviewed the policy's effect on backup coverage and regulatory retention.</label>
      <div class="workflow-footer"><p><LockKeyhole :size="15"/> Server enforces two-person review and revision checks.</p><div class="workflow-button-group"><button type="button" class="button button-secondary" :disabled="saving || !targetPinned || !policyApprovalAllowed || !policyIndependentAcknowledged || !!reasonError(policyApprovalReason)" @click="decidePolicy('REJECT')"><XCircle :size="15"/> Reject</button><button type="button" class="button button-primary" :disabled="saving || !targetPinned || !policyApprovalAllowed || !policyIndependentAcknowledged || !!reasonError(policyApprovalReason)" @click="decidePolicy('APPROVE')"><ShieldCheck :size="15"/> Approve</button></div></div>
    </div>
  </section>

  <template v-else-if="tab === 'restore'"><section class="workflow-card"><div class="workflow-section-head"><RotateCcw :size="19"/><div><h3>Request an isolated restore verification</h3><p>Sandbox-only with restricted routing, ephemeral expiry and separately approved execution.</p></div></div><div class="workflow-fields"><label><span>Verified recovery point</span><select v-model="selectedRestorePoint"><option v-for="p in snapshot.recoveryPoints" :key="p.id" :value="p.id">{{ p.id }} · {{ snapshot.assets.find(a => a.id === p.assetId)?.displayName }}</option></select></label><label><span>Sandbox auto-expiry</span><select v-model.number="expiryHours"><option :value="24">24 hours</option><option :value="48">48 hours</option><option :value="72">72 hours</option></select></label><div class="workflow-field-static"><span>Verification</span><strong>{{ recoveryPoint?.copyNasVerified && recoveryPoint?.copyImmutableVerified ? 'Both copies verified' : 'Not eligible' }}</strong><small>Production overwrite is not available.</small></div><label class="workflow-wide"><span>Restore test purpose</span><textarea v-model="restoreReason" rows="2" maxlength="500" placeholder="Document verification objectives and the reason for the test."/></label></div><label class="workflow-checkbox"><input v-model="isolationAcknowledged" type="checkbox"/> Restore only into an isolated, time-limited sandbox; no production or plant-control connectivity.</label><div class="workflow-footer"><p><ShieldCheck :size="15"/> Independent approval required before any backend worker begins.</p><button type="button" class="button button-primary" :disabled="saving || !targetPinned || !permission('backup.restore.request') || !isolationAcknowledged || !recoveryPoint?.copyNasVerified || !recoveryPoint?.copyImmutableVerified || !!reasonError(restoreReason)" @click="requestSandbox"><RotateCcw :size="16"/> Request sandbox restore</button></div></section>
    <section class="workflow-card"><div class="workflow-section-head"><ShieldCheck :size="20"/><div><h3>Independent approval inbox</h3><p>Only a separate authorized Super Admin can approve or reject a restore request.</p></div></div><div class="workflow-fields"><label><span>Awaiting independent review</span><select v-model="selectedReviewId"><option value="">Select pending request</option><option v-for="c in reviewableRequests" :key="c.id" :value="c.id">{{ c.id }} · {{ c.requestedBy }}</option></select></label><div class="workflow-field-static"><span>Requester separation</span><strong>{{ reviewTarget ? !host.identity.subjectId || !reviewTarget.requestedBySubjectId ? 'Principal IDs required' : reviewTarget.requestedBySubjectId === host.identity.subjectId ? 'Cannot self-approve' : 'Distinct reviewer' : 'No request selected' }}</strong></div><label class="workflow-wide"><span>Decision justification</span><textarea v-model="approvalReason" rows="2" maxlength="500" placeholder="State your independent review basis, safeguards and decision."/></label></div><label class="workflow-checkbox"><input v-model="independentAcknowledged" type="checkbox"/> I am an independent reviewer and have verified the requested recovery point and isolation conditions.</label><div class="workflow-footer"><p>Approval changes request status, never grants the browser direct Azure or restore rights.</p><div class="workflow-button-group"><button type="button" class="button button-secondary" :disabled="saving || !targetPinned || !approvalAllowed || !independentAcknowledged || !!reasonError(approvalReason)" @click="decideRestore('REJECT')"><XCircle :size="15"/> Reject</button><button type="button" class="button button-primary" :disabled="saving || !targetPinned || !approvalAllowed || !independentAcknowledged || !!reasonError(approvalReason)" @click="decideRestore('APPROVE')"><ShieldCheck :size="15"/> Approve</button></div></div><p v-if="reviewTarget && !approvalAllowed" class="workflow-readonly"><ShieldAlert :size="15"/> Authorization or separation-of-duties prevents approval. This will also be checked server-side.</p></section>
  </template>

  <section class="workflow-card command-feed"><div class="workflow-section-head"><Activity :size="20"/><div><h3>Command & approval ledger</h3><p>Authoritative server history; refreshed {{ lastChecked ? formatUtc(lastChecked) : 'when available' }} · {{ activeCount }} nonterminal commands.</p></div><button class="button button-secondary" type="button" :disabled="pollLoading" @click="refresh"><RefreshCw :size="15" :class="{ spin: pollLoading }"/> Refresh</button></div><div v-if="pollError" class="workflow-alert error" role="alert"><CircleAlert :size="17"/> {{ pollError }}</div><div class="workflow-filter"><label><span>Command type</span><select v-model="filterKind"><option value="ALL">All workflows</option><option value="BACKUP_NOW">Backup now</option><option value="POLICY_REVISION">Policy revision</option><option value="POLICY_STATE">Pause / resume</option><option value="SANDBOX_RESTORE">Sandbox restore</option><option value="RESTORE_DECISION">Restore decision</option><option value="POLICY_DECISION">Policy decision</option></select></label></div><div class="command-rows"><div v-for="item in commandRows" :key="item.id" class="command-row"><span class="command-state-indicator" :class="stateClass(item.state)"><component :is="item.state==='SUCCEEDED'?CheckCircle2:['FAILED','REJECTED'].includes(item.state)?XCircle:activeCommand(item)?FileClock:FileCheck2" :size="18"/></span><div class="command-detail"><strong>{{ describeKind(item.kind) }} <span class="mono">{{ item.id }}</span></strong><small>{{ item.message }}</small><div class="command-meta"><span>{{ formatUtc(item.updatedAtUtc) }}</span><span>By {{ item.requestedBy }}</span><span class="mono">{{ item.correlationId }}</span><span v-if="item.restorePointId" class="mono">{{ item.restorePointId }}</span></div></div><span class="workflow-state" :class="stateClass(item.state)">{{ item.state.split('_').join(' ') }}</span></div><p v-if="!commandRows.length" class="workflow-empty">No command history returned for this filter.</p></div><button v-if="commands.length>showCount" type="button" class="button button-secondary workflow-load-more" @click="showCount += 8">Show more commands <ChevronDown :size="15"/></button><div class="workflow-footnote"><LockKeyhole :size="14"/> Live command history and persisted states must come from Marek's backend. Local demo actions are never Azure recovery evidence.</div></section>
</div>
</template>

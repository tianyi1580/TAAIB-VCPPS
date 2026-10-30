import type {
  BackupApi, BackupSnapshot, BackupCommand, BackupNowRequest, PolicyValidationRequest,
  PolicyRevisionRequest, PolicyStateRequest, SandboxRestoreRequest, RestoreDecisionRequest,
  EditablePolicyFields, BackupRun
} from '../types/backup'
import { demoSnapshot } from '../fixtures/demo-snapshot'
import { assertPinnedAzureBinding } from './api'
import { BackupApiError } from './errors'
import { reasonError, validIdempotencyKey, validatePolicyLocally, validOpaqueId } from './workflow-validation'
/**
 * IN-MEMORY SIMULATION ONLY. Every operation ends in a simulated status,
 * never calls Azure or changes a TAAIB resource. Never construct this API in production.
 */
export function createDemoBackupApi(actor = 'Demo Super Admin', actorSubjectId = 'demo-admin-sub-01'): BackupApi {
  const snapshot: BackupSnapshot = structuredClone(demoSnapshot)
  assertPinnedAzureBinding(snapshot)
  let sequence = 100
  const commands: BackupCommand[] = [{
    id: 'cmd-existing-restore-01', kind: 'SANDBOX_RESTORE', state: 'WAITING_APPROVAL',
    requestedBy: 'Demo Operations Engineer', requestedBySubjectId: 'demo-ops-sub-01', requestedAtUtc: '2026-10-22T10:40:00Z', updatedAtUtc: '2026-10-22T10:40:00Z',
    correlationId: 'demo-sandbox-preexisting', resourceId: 'rp-ts-221018', restorePointId: 'rp-ts-221018',
    restoreRequestId: 'cmd-existing-restore-01', reason: 'Verify test isolation and database recoverability.',
    approvalRequired: true, message: 'Independent Super Admin approval required (simulation).'
  }]
  const idempotency = new Map<string, BackupCommand>()
  const idempotencyPayloads = new Map<string,string>()
  const pendingPolicy = new Map<string, { fields: EditablePolicyFields; revision: number }>()
  const pendingState = new Map<string, { action: string; revision: number }>()
  const approvedPolicies = new Set<string>()
  const validationTokens = new Map<string, { policyId: string; revision: number; payload: string }>()
  const steps = new Map<string, number>()
  function copy<T>(value: T): T { return structuredClone(value) }
  function checkAbort(signal?: AbortSignal) { if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError') }
  function now() { return new Date().toISOString() }
  function base(kind: BackupCommand['kind'], resourceId: string, reason: string, _key: string): BackupCommand {
    sequence += 1
    return {

      id: `demo-cmd-${sequence}`, kind, state: 'QUEUED', requestedBy: actor, requestedBySubjectId: actorSubjectId,
      requestedAtUtc: now(), updatedAtUtc: now(), correlationId: `demo-correlation-${sequence}`,
      resourceId, reason, message: 'Queued by simulated backup administration service.'
    }
  }
  function admit(req: { reason: string; idempotencyKey: string }, kind: BackupCommand['kind'], resource: string, build?: (c: BackupCommand) => void): BackupCommand {
    if (reasonError(req.reason) || !validIdempotencyKey(req.idempotencyKey)) throw new BackupApiError('Invalid reason or idempotency key.', 'INVALID_REQUEST', 400)
    const fingerprint = JSON.stringify({kind,resource,req})
    const existing = idempotency.get(req.idempotencyKey)
    if (existing) {
      if (idempotencyPayloads.get(req.idempotencyKey) !== fingerprint) throw new BackupApiError('An idempotency key was reused for another request.', 'CONFLICT', 409)
      return copy(existing)
    }
    const item = base(kind, resource, req.reason, req.idempotencyKey)
    build?.(item)
    commands.unshift(item)
    idempotency.set(req.idempotencyKey, item)
    idempotencyPayloads.set(req.idempotencyKey, fingerprint)
    steps.set(item.id, 0)
    snapshot.audit.unshift({
      id: `demo-audit-${item.id}`, atUtc: now(), category: kind.includes('RESTORE') ? 'RESTORE' : kind.startsWith('POLICY') ? 'POLICY' : 'BACKUP',
      severity: 'INFO', actorLabel: actor, message: `SIMULATION: ${kind.split('_').join(' ')} requested`, correlationId: item.correlationId
    })
    return copy(item)
  }
  function tick() {
    for (const item of commands) {
      if (item.state === 'QUEUED' || item.state === 'RUNNING') {
        const count = (steps.get(item.id) ?? 0) + 1
        steps.set(item.id, count)
        // Policy changes are never applied without governance approval.
        if ((item.kind === 'POLICY_REVISION' || item.kind === 'POLICY_STATE') && !approvedPolicies.has(item.id)) {
          item.state = 'WAITING_APPROVAL'
          item.message = 'Awaiting platform governance approval; no policy settings have changed.'
        } else if (count <= 1) {
          item.state = 'RUNNING'
          item.message = 'Simulated worker is processing the command.'
        } else {
          item.state = 'SUCCEEDED'
          item.message = 'Simulated operation completed. Not evidence of a live backup or restore.'
          if (item.kind === 'BACKUP_NOW') {
            const run = snapshot.runs.find(r => r.id === item.linkedRunId)
            if (run) {
              run.status = 'PROTECTED'; run.primaryVerified = true; run.immutableCopyVerified = true
              run.updatedAtUtc = now(); run.timeline.push({ state: 'PROTECTED', atUtc: run.updatedAtUtc, detail: 'SIMULATED copy and checksum verification' })
            }
          }
          if (item.kind === 'POLICY_REVISION' || item.kind === 'POLICY_STATE') {
            const p = snapshot.policies.find(x => x.id === item.resourceId)
            const revision = pendingPolicy.get(item.id)?.revision ?? pendingState.get(item.id)?.revision
            if (p && revision === p.revision) {
              if (item.kind === 'POLICY_REVISION') {
                const f = pendingPolicy.get(item.id)!.fields
                p.scheduleUtc = `${f.scheduleHourUtc} UTC · daily`
                p.retention = { daily: f.daily, weekly: f.weekly, monthly: f.monthly }
                p.maxTransferMiBps = f.maxTransferMiBps
              } else p.enabled = pendingState.get(item.id)?.action === 'REQUEST_RESUME'
              p.revision += 1
            } else {
              item.state='FAILED'; item.errorCode='REVISION_CONFLICT'
              item.message='Simulated policy was changed before apply.'
            }
          }
          if (item.kind === 'SANDBOX_RESTORE') {
            const point = snapshot.recoveryPoints.find(p => p.id === item.restorePointId)
            if (point) { point.restoreOutcome = 'PASSED'; point.lastTestedAtUtc = now() }
          }
        }
        item.updatedAtUtc = now()
      }
    }
  }
  function getPolicy(id: string) {
    const p = snapshot.policies.find(p => p.id === id)
    if (!p) throw new BackupApiError('Policy not found.', 'INVALID_REQUEST', 404)
    return p
  }
  function checkRev(id: string, revision: number) {
    const p = getPolicy(id)
    if (p.revision !== revision) throw new BackupApiError('Policy revision changed.', 'CONFLICT', 409)
    return p
  }
  return {
    async getAzureOperations(signal) {
      checkAbort(signal)
      return {mode:'SIMULATION' as const, observedAtUtc:now(),
        binding:{subscriptionId:'c53ece97-bc2e-4929-93b6-a9a0076e3140',resourceGroup:'Tiemac_Off_Prem',preferredRegion:'eastus',effectiveRegion:'eastus',regionExceptionApproved:false,exceptionReason:''},
        arm:{state:'UNKNOWN' as const,reason:'No ARM request in demo mode'},
        agent:{state:'UNKNOWN' as const,reason:'No private-worker signed report in demo mode'},
        resources:[],metrics:[],health:[],issues:['DEMONSTRATION ONLY: all real infrastructure measurements are unavailable.']}
    },

    async getSnapshot(signal) { checkAbort(signal); return copy(snapshot) },
    async listCommands(signal) { checkAbort(signal); tick(); return copy(commands.slice(0, 50)) },
    async getCommand(commandId, signal) {
      checkAbort(signal); tick()
      const found = commands.find(c => c.id === commandId)
      if (!found) throw new BackupApiError('Unknown command ID.', 'INVALID_REQUEST', 404)
      return copy(found)
    },
    async requestBackup(req: BackupNowRequest, signal) {
      checkAbort(signal)
      const asset = snapshot.assets.find(a => a.id === req.assetId)
      const policy = snapshot.policies.find(p => p.id === req.policyId)
      if (!asset || !policy || policy.assetId !== asset.id || !policy.enabled) throw new BackupApiError('Invalid or disabled asset policy.', 'INVALID_REQUEST', 400)
      return admit(req, 'BACKUP_NOW', asset.id, c => {
        c.linkedRunId = `demo-run-${sequence}`
        const run: BackupRun = {
          id: c.linkedRunId!, assetId: asset.id, policyId: policy.id, policyRevision: policy.revision,
          status: 'PLANNED', startedAtUtc: now(), updatedAtUtc: now(), correlationId: c.correlationId,
          primaryVerified: false, immutableCopyVerified: false, completedBytes: 0, totalBytes: null,
          timeline: [{ state: 'PLANNED', atUtc: now(), detail: 'SIMULATED request admitted' }]
        }
        snapshot.runs.unshift(run)
      })
    },
    async validatePolicy(id: string, req: PolicyValidationRequest, signal) {
      checkAbort(signal); const policy = checkRev(id, req.expectedRevision)
      const errors = validatePolicyLocally(req.proposed).map(message => ({ field: 'policy', message }))
      if (req.proposed.daily < policy.retention.daily || req.proposed.weekly < policy.retention.weekly || req.proposed.monthly < policy.retention.monthly) {
        errors.push({ field: 'retention', message: 'Simulation blocks reducing any established retention floor.' })
      }
      const token = errors.length === 0 ? `demo-validation-${++sequence}` : null
      if (token) validationTokens.set(token, { policyId: id, revision: policy.revision, payload: JSON.stringify(req.proposed) })
      return { valid: errors.length === 0, errors, warnings: ['Simulation only: final retention, legal hold, cost and policy approvals require Marek’s backend.'], validationToken: token, validatedRevision: policy.revision }
    },
    async proposePolicy(id: string, req: PolicyRevisionRequest, signal) {
      checkAbort(signal); checkRev(id, req.expectedRevision)
      const known = validationTokens.get(req.validationToken)
      if (!known || known.policyId !== id || known.revision !== req.expectedRevision || known.payload !== JSON.stringify(req.proposed))
        throw new BackupApiError('Server validation is missing or expired.', 'INVALID_REQUEST', 422)
      if (validatePolicyLocally(req.proposed).length) throw new BackupApiError('Invalid policy values.', 'INVALID_REQUEST', 422)
      const result = admit(req, 'POLICY_REVISION', id, c => { c.approvalRequired = true; pendingPolicy.set(c.id, { fields: copy(req.proposed), revision: req.expectedRevision }) })
      return result
    },
    async requestPolicyState(id: string, req: PolicyStateRequest, signal) {
      checkAbort(signal); checkRev(id, req.expectedRevision)
      if (!req.acknowledgeRisk || !['REQUEST_PAUSE', 'REQUEST_RESUME'].includes(req.action)) throw new BackupApiError('Risk acknowledgement required.', 'INVALID_REQUEST', 400)
      return admit(req, 'POLICY_STATE', id, c => { c.approvalRequired = true; c.message = `Requested ${req.action}; no state changed.`; pendingState.set(c.id, { action: req.action, revision: req.expectedRevision }) })
    },
    async requestSandboxRestore(req: SandboxRestoreRequest, signal) {
      checkAbort(signal)
      const point = snapshot.recoveryPoints.find(p => p.id === req.recoveryPointId)
      if (!point || !point.copyNasVerified || !point.copyImmutableVerified || req.target !== 'ISOLATED_SANDBOX' || !req.acknowledgeIsolation || ![24,48,72].includes(req.expiryHours))
        throw new BackupApiError('Only verified points are eligible for isolated restore.', 'INVALID_REQUEST', 400)
      return admit(req, 'SANDBOX_RESTORE', req.recoveryPointId, c => {
        c.state = 'WAITING_APPROVAL'; c.restoreRequestId = c.id; c.restorePointId = req.recoveryPointId
        c.approvalRequired = true; c.message = 'Awaiting independent reviewer (simulation); no restore has started.'
      })
    },
    async decidePolicy(id: string, req: RestoreDecisionRequest, signal) {
      checkAbort(signal)
      if (!validOpaqueId(id) || !req.acknowledgeIndependentReview) throw new BackupApiError('Independent policy review is required.', 'INVALID_REQUEST', 400)
      const original = commands.find(c => c.id === id && (c.kind === 'POLICY_REVISION' || c.kind === 'POLICY_STATE'))
      if (!original || original.state !== 'WAITING_APPROVAL') throw new BackupApiError('Policy request is not awaiting approval.', 'CONFLICT', 409)
      if (!original.requestedBySubjectId || original.requestedBySubjectId === actorSubjectId) throw new BackupApiError('Requester cannot approve own change.', 'UNAUTHORIZED', 403)
      const result=admit(req, 'POLICY_DECISION', id, c => {
        c.state='SUCCEEDED'; c.message=`Simulated independent ${req.decision.toLowerCase()} review recorded.`
        original.approvedBy=actor;original.updatedAtUtc=now()
        if (req.decision==='REJECT') {
          original.state='REJECTED'; original.message='Rejected in local simulation.'
        } else {
          original.state='QUEUED';original.message='Approved for simulated worker verification.'
          approvedPolicies.add(original.id);steps.set(original.id,0)
        }
      })
      return result
    },
    async decideRestore(id: string, req: RestoreDecisionRequest, signal) {
      checkAbort(signal)
      if (!validOpaqueId(id) || !req.acknowledgeIndependentReview) throw new BackupApiError('Invalid reviewer acknowledgement.', 'INVALID_REQUEST', 400)
      if (idempotency.has(req.idempotencyKey)) return admit(req, 'RESTORE_DECISION', id)
      const original = commands.find(c => c.id === id && c.kind === 'SANDBOX_RESTORE')
      if (!original || original.state !== 'WAITING_APPROVAL') throw new BackupApiError('Restore request is not awaiting approval.', 'CONFLICT', 409)
      if (!original.requestedBySubjectId || original.requestedBySubjectId === actorSubjectId) throw new BackupApiError('Requestor may not approve their own request.', 'UNAUTHORIZED', 403)
      return admit(req, 'RESTORE_DECISION', id, c => {
        c.state = 'SUCCEEDED'; c.message = `Simulated independent ${req.decision.toLowerCase()} decision recorded.`
        original.approvedBy = actor
        original.updatedAtUtc = now()
        if (req.decision === 'APPROVE') {
          original.state = 'QUEUED'; original.message = 'Approved; isolated sandbox test queued (simulation).'
          steps.set(original.id, 0)
        } else {
          original.state = 'REJECTED'; original.message = 'Rejected by independent reviewer (simulation).'
        }
      })
    }
  }
}

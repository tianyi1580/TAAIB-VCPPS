import type {
  BackupApi, BackupSnapshot, AzureOperationsReport, BackupCommand,
  PolicyValidationResult, PolicyDecisionRequest, RequestEnvelope
} from '../types/backup'
import { AZURE_BACKUP_TARGET } from '../types/backup'
import { BackupApiError } from './errors'
import { reasonError, validIdempotencyKey, validOpaqueId, validatePolicyLocally } from './workflow-validation'

/** Same-origin authenticated API. Azure credentials and service principal access never enter the browser. */
export interface LiveApiOptions {
  baseUrl?: string
  getAccessToken?: () => Promise<string | null> | string | null
  /** When the existing host uses cookie authentication, return its current anti-CSRF value. */
  getCsrfToken?: () => Promise<string | null> | string | null
  fetchImpl?: typeof fetch
  timeoutMs?: number
}
const DEFAULT_PATH = '/api/admin/backup/v1'
function normalizeRoot(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('?') || path.includes('#') || path.includes('\\') || path.includes('..'))
    throw new Error('API base must be a safe same-origin absolute path')
  return path.replace(/\/$/, '')
}
export function assertPinnedAzureBinding(snapshot: BackupSnapshot): void {
  const b = snapshot.binding
  if (b.subscriptionId.toLowerCase() !== AZURE_BACKUP_TARGET.subscriptionId || b.resourceGroup !== AZURE_BACKUP_TARGET.resourceGroup || b.preferredRegion.toLowerCase() !== 'eastus')
    throw new BackupApiError('The backup service reported an unexpected Azure deployment target. Administration is blocked.', 'AZURE_TARGET_MISMATCH')
  if (b.effectiveRegion && b.effectiveRegion.toLowerCase() !== 'eastus' && (!b.regionExceptionApproved || !b.exceptionReason))
    throw new BackupApiError('Azure region exception is missing documented approval. Administration is blocked.', 'REGION_NOT_APPROVED')
}
function isObject(data: unknown): data is Record<string, unknown> { return data !== null && typeof data === 'object' && !Array.isArray(data) }
function isSnapshot(value: unknown): value is BackupSnapshot {
  if (!isObject(value)) return false
  return isObject(value.binding) && isObject(value.overview) && ['repositories','assets','policies','runs','recoveryPoints','audit'].every(k => Array.isArray(value[k]))
}
function isCommand(value: unknown): value is BackupCommand {
  if (!isObject(value)) return false
  return ['id','kind','state','requestedBy','requestedAtUtc','updatedAtUtc','correlationId','resourceId','reason','message'].every(k => typeof value[k] === 'string')
    && ['BACKUP_NOW','POLICY_REVISION','POLICY_STATE','SANDBOX_RESTORE','RESTORE_DECISION','POLICY_DECISION'].includes(value.kind as string)
    && ['QUEUED','VALIDATING','WAITING_APPROVAL','RUNNING','SUCCEEDED','FAILED','REJECTED','CANCELLED'].includes(value.state as string)
}
function isAzureOps(data: unknown): data is AzureOperationsReport {
  if (!isObject(data) || !isObject(data.binding) || !isObject(data.arm) || !isObject(data.agent)
    || !['LIVE','SIMULATION'].includes(data.mode as string) || typeof data.observedAtUtc !== 'string'
    || !Array.isArray(data.resources) || !Array.isArray(data.metrics) || !Array.isArray(data.health)
    || !Array.isArray(data.issues) || data.resources.length > 60 || data.metrics.length > 30 || data.health.length > 20) return false
  const states=['HEALTHY','DEGRADED','DOWN','UNKNOWN']
  const b=data.binding
  if (!['subscriptionId','resourceGroup','preferredRegion','effectiveRegion'].every(k => typeof b[k]==='string')
    || ![data.arm,data.agent].every(p => typeof p.reason==='string' && states.includes(p.state as string))) return false
  if (!data.resources.every((r:unknown) => isObject(r) && ['id','name','kind','label','region','state'].every(k=>typeof r[k]==='string'))) return false
  if (!data.metrics.every((m:unknown) => isObject(m) && ['key','label','unit','source','observedAtUtc'].every(k=>typeof m[k]==='string')
    && m.source==='SIGNED_PRIVATE_AGENT' && typeof m.value==='number' && Number.isFinite(m.value) && m.value>=0)) return false
  if (!data.health.every((h:unknown) => isObject(h) && ['id','label','source','observedAtUtc'].every(k=>typeof h[k]==='string')
    && h.source==='SIGNED_PRIVATE_AGENT' && states.includes(h.state as string))) return false
  return data.issues.every((issue:unknown)=>typeof issue==='string' && issue.length<=500)
}
function isValidation(value: unknown): value is PolicyValidationResult {
  return isObject(value) && typeof value.valid === 'boolean' && Array.isArray(value.errors)
    && Array.isArray(value.warnings) && (value.validationToken === null || typeof value.validationToken === 'string')
    && typeof value.validatedRevision === 'number'
}
function checkEnvelope(req: RequestEnvelope): void {
  const error = reasonError(req.reason)
  if (error) throw new BackupApiError(error, 'INVALID_REQUEST')
  if (!validIdempotencyKey(req.idempotencyKey)) throw new BackupApiError('A secure UUID v4 idempotency key is required.', 'INVALID_REQUEST')
}
function checkId(id: string): string {
  if (!validOpaqueId(id)) throw new BackupApiError('Unexpected identifier format; operation blocked.', 'INVALID_REQUEST')
  return encodeURIComponent(id)
}

export function createLiveBackupApi(options: LiveApiOptions = {}): BackupApi {
  const base = normalizeRoot(options.baseUrl || DEFAULT_PATH)
  const callFetch = options.fetchImpl ?? fetch
  async function request(path: string, method: 'GET' | 'POST', body?: unknown, signal?: AbortSignal,
    expectedStatus = 200, extraHeaders?: Record<string, string>): Promise<unknown> {
    const controller = new AbortController()
    const abort = () => controller.abort()
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) controller.abort()
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000)
    try {
      const token = await options.getAccessToken?.()
      const csrf = method === 'POST' ? await options.getCsrfToken?.() : undefined
      const headers: Record<string, string> = { Accept: 'application/json', ...extraHeaders }
      if (body !== undefined) headers['Content-Type'] = 'application/json'
      if (token) headers.Authorization = `Bearer ${token}`
      if (csrf) headers['X-CSRF-Token'] = csrf
      const response = await callFetch(`${base}${path}`, {
        method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers,
        body: body !== undefined ? JSON.stringify(body) : undefined, signal: controller.signal
      })
      const correlationId = response.headers.get('x-correlation-id') || undefined
      if (!response.ok) {
        const code = response.status === 401 || response.status === 403 ? 'UNAUTHORIZED'
          : response.status === 409 || response.status === 412 ? 'CONFLICT'
            : response.status === 400 || response.status === 422 ? 'INVALID_REQUEST' : 'HTTP_ERROR'
        throw new BackupApiError(`Backup API returned HTTP ${response.status}.`, code, response.status, correlationId)
      }
      if (response.status !== expectedStatus) throw new BackupApiError(`Unexpected HTTP ${response.status}; expected ${expectedStatus}.`, 'CONTRACT_MISMATCH', response.status, correlationId)
      if (!response.headers.get('content-type')?.toLowerCase().includes('application/json'))
        throw new BackupApiError('Backup API must return JSON.', 'CONTRACT_MISMATCH', response.status, correlationId)
      return await response.json()
    } catch (error) {
      if (error instanceof BackupApiError) throw error
      if (controller.signal.aborted && !signal?.aborted)
        throw new BackupApiError('Backup API acknowledgement timed out.', 'TIMEOUT')
      throw error
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
  }
  async function posted(path: string, req: RequestEnvelope, signal?: AbortSignal, headers?: Record<string, string>): Promise<BackupCommand> {
    checkEnvelope(req)
    const data = await request(path, 'POST', req, signal, 202, { 'X-Idempotency-Key': req.idempotencyKey, ...headers })
    if (!isCommand(data)) throw new BackupApiError('Command acknowledgement did not match the contract.', 'CONTRACT_MISMATCH')
    return data
  }
  return {
    async getAzureOperations(signal) {
      const data = await request('/azure/operations', 'GET', undefined, signal)
      if (!isAzureOps(data))
        throw new BackupApiError('Azure operations report failed schema validation.', 'CONTRACT_MISMATCH')
      const azure = data
      if (azure.binding.subscriptionId.toLowerCase() !== AZURE_BACKUP_TARGET.subscriptionId || azure.binding.resourceGroup !== AZURE_BACKUP_TARGET.resourceGroup
        || azure.binding.preferredRegion.toLowerCase() !== 'eastus' ||
        !azure.binding.effectiveRegion || (azure.binding.effectiveRegion.toLowerCase() !== 'eastus'
          && (!azure.binding.regionExceptionApproved || !azure.binding.exceptionReason)))
        throw new BackupApiError('Azure operational binding is not the pinned subscription and resource group.', 'AZURE_TARGET_MISMATCH')
      return azure
    },
    async getSnapshot(signal) {
      const data = await request('/snapshot', 'GET', undefined, signal)
      if (!isSnapshot(data)) throw new BackupApiError('Backup API returned incompatible snapshot data.', 'CONTRACT_MISMATCH')
      assertPinnedAzureBinding(data)
      return data
    },
    async listCommands(signal) {
      const data = await request('/commands?limit=50', 'GET', undefined, signal)
      if (!isObject(data) || !Array.isArray(data.items) || !data.items.every(isCommand))
        throw new BackupApiError('Command history payload is incompatible.', 'CONTRACT_MISMATCH')
      return data.items
    },
    async getCommand(id, signal) {
      const data = await request(`/commands/${checkId(id)}`, 'GET', undefined, signal)
      if (!isCommand(data)) throw new BackupApiError('Command status response is incompatible.', 'CONTRACT_MISMATCH')
      return data
    },
    requestBackup(req, signal) {
      checkId(req.assetId); checkId(req.policyId)
      return posted('/runs', req, signal)
    },
    async validatePolicy(id, req, signal) {
      checkId(id)
      if (!Number.isSafeInteger(req.expectedRevision) || req.expectedRevision < 1 || validatePolicyLocally(req.proposed).length)
        throw new BackupApiError('Invalid policy revision or fields.', 'INVALID_REQUEST')
      const data = await request(`/policies/${encodeURIComponent(id)}/validate`, 'POST', req, signal)
      if (!isValidation(data)) throw new BackupApiError('Policy validation response is incompatible.', 'CONTRACT_MISMATCH')
      return data
    },
    proposePolicy(id, req, signal) {
      checkId(id)
      if (!req.validationToken || !Number.isSafeInteger(req.expectedRevision) || validatePolicyLocally(req.proposed).length)
        throw new BackupApiError('Policy must pass validation before requesting an update.', 'INVALID_REQUEST')
      return posted(`/policies/${encodeURIComponent(id)}/revisions`, req, signal, { 'If-Match': `"r${req.expectedRevision}"` })
    },
    requestPolicyState(id, req, signal) {
      checkId(id)
      if (!req.acknowledgeRisk || !['REQUEST_PAUSE', 'REQUEST_RESUME'].includes(req.action) || !Number.isSafeInteger(req.expectedRevision))
        throw new BackupApiError('Explicit risk acknowledgement and a revision are required.', 'INVALID_REQUEST')
      return posted(`/policies/${encodeURIComponent(id)}/state-requests`, req, signal, { 'If-Match': `"r${req.expectedRevision}"` })
    },
    requestSandboxRestore(req, signal) {
      checkId(req.recoveryPointId)
      if (req.target !== 'ISOLATED_SANDBOX' || !req.acknowledgeIsolation || !([24,48,72] as number[]).includes(req.expiryHours))
        throw new BackupApiError('Only an acknowledged isolated sandbox restore is permitted.', 'INVALID_REQUEST')
      return posted('/restore-requests', req, signal)
    },
    decideRestore(id, req, signal) {
      checkId(id)
      if (!req.acknowledgeIndependentReview || !['APPROVE','REJECT'].includes(req.decision))
        throw new BackupApiError('Independent approval acknowledgement is required.', 'INVALID_REQUEST')
      return posted(`/restore-requests/${encodeURIComponent(id)}/decisions`, req, signal)
    },
    decidePolicy(id, req: PolicyDecisionRequest, signal) {
      checkId(id)
      if (!req.acknowledgeIndependentReview || !['APPROVE','REJECT'].includes(req.decision))
        throw new BackupApiError('Independent policy review acknowledgement is required.', 'INVALID_REQUEST')
      return posted(`/policy-requests/${encodeURIComponent(id)}/decisions`, req, signal)
    }
  }
}

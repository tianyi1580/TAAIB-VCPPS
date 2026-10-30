import type { BackupPolicy, EditablePolicyFields, Permission, BackupIdentity, BackupCommand } from '../types/backup'

export const CONTROL_LIMITS = Object.freeze({ minDaily: 7, maxDaily: 90, minWeekly: 4, maxWeekly: 52, minMonthly: 1, maxMonthly: 36, minBandwidth: 1, maxBandwidth: 500 })
const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export function validOpaqueId(value: string): boolean { return SAFE_ID.test(value) }
export function validIdempotencyKey(value: string): boolean { return UUID_V4.test(value) }
/** A recognized subset of UUID generation: server still verifies dedupe, identity, and scope. */
export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Never silently supply a weak, predictable idempotency key for production commands.
  throw new Error('Secure UUID generation is not available; operation is blocked.')
}
export function sanitizeReason(reason: string): string {
  return reason.replace(/\s+/g, ' ').trim()
}
export function reasonError(reason: string): string | null {
  const r = sanitizeReason(reason)
  if (r.length < 12) return 'Enter an operational justification of at least 12 characters.'
  if (r.length > 500) return 'Justification must be at most 500 characters.'
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(r)) return 'Justification contains invalid control characters.'
  return null
}
export function can(identity: BackupIdentity, permission: Permission): boolean {
  return identity.isTiemacSuperAdmin && identity.permissions.includes('backup.view') && identity.permissions.includes(permission)
}
export function policyFields(policy: BackupPolicy): EditablePolicyFields {
  return {
    scheduleHourUtc: policy.scheduleUtc.match(/\b\d{2}:\d{2}\b/)?.[0] ?? '01:00',
    daily: policy.retention.daily, weekly: policy.retention.weekly, monthly: policy.retention.monthly,
    maxTransferMiBps: policy.maxTransferMiBps, requiredImmutableCopy: true
  }
}
export function validatePolicyLocally(v: EditablePolicyFields): string[] {
  const errors: string[] = []
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v.scheduleHourUtc)) errors.push('Schedule must use UTC 24-hour HH:mm.')
  for (const [key, min, max] of [['daily', 7, 90], ['weekly', 4, 52], ['monthly', 1, 36], ['maxTransferMiBps', 1, 500]] as const) {
    if (!Number.isInteger(v[key]) || v[key] < min || v[key] > max) errors.push(`${key} must be an integer between ${min} and ${max}.`)
  }
  if (v.requiredImmutableCopy !== true) errors.push('A protected immutable copy is mandatory.')
  return errors
}
export const activeCommand = (command: BackupCommand): boolean =>
  ['QUEUED', 'VALIDATING', 'WAITING_APPROVAL', 'RUNNING'].includes(command.state)
export const terminalCommand = (command: BackupCommand): boolean => !activeCommand(command)
/** Deny an actor reviewing their own recovery request; server repeats this check. */
export function canApproveRestore(identity: BackupIdentity, command: BackupCommand): boolean {
  return can(identity, 'backup.restore.approve') && command.kind === 'SANDBOX_RESTORE' &&
    command.state === 'WAITING_APPROVAL' && !!identity.subjectId && !!command.requestedBySubjectId &&
    command.requestedBySubjectId !== identity.subjectId
}

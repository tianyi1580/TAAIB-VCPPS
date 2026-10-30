/** CP05 evidence-based readiness: conservative, read-only, never a substitute for restore proof.
 * A network or ARM discovery check cannot attest to a recoverable database.
 */
import type { BackupSnapshot, AzureOperationsReport } from '../types/backup'
import { AZURE_BACKUP_TARGET } from '../types/backup'

export type GateState = 'PASS' | 'FAIL' | 'UNVERIFIED'
export interface ReadinessGate {
  id: string
  label: string
  state: GateState
  detail: string
  evidence: string
}
export interface ReadinessResult {
  state: GateState
  passed: number
  total: number
  gates: ReadinessGate[]
}
const HOUR = 3600_000
function ageHours(value: string | null | undefined, nowMs: number): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms) || ms > nowMs + 2 * 60_000) return null
  return Math.max(0, (nowMs - ms) / HOUR)
}
function gate(id: string, label: string, state: GateState, detail: string, evidence: string): ReadinessGate {
  return { id, label, state, detail, evidence }
}
export function assessBackupReadiness(snapshot: BackupSnapshot | null, operations: AzureOperationsReport | null, nowMs = Date.now()): ReadinessResult {
  const g: ReadinessGate[] = []
  const b = snapshot?.binding
  const ob = operations?.binding
  const targetValid = !!b && b.subscriptionId.toLowerCase() === AZURE_BACKUP_TARGET.subscriptionId && b.resourceGroup === AZURE_BACKUP_TARGET.resourceGroup && b.preferredRegion.toLowerCase() === 'eastus' &&
    (!b.effectiveRegion || b.effectiveRegion.toLowerCase() === 'eastus' || (b.regionExceptionApproved && !!b.exceptionReason))
  const operationTarget = !!ob && ob.subscriptionId.toLowerCase() === AZURE_BACKUP_TARGET.subscriptionId && ob.resourceGroup === AZURE_BACKUP_TARGET.resourceGroup && ob.preferredRegion.toLowerCase() === 'eastus' &&
    (ob.effectiveRegion.toLowerCase() === 'eastus' || (ob.regionExceptionApproved && !!ob.exceptionReason))
  g.push(gate('target', 'Azure target and approved region', !snapshot || !operations ? 'UNVERIFIED' : targetValid && operationTarget && !!b?.effectiveRegion && b.effectiveRegion.toLowerCase() === ob?.effectiveRegion.toLowerCase() ? 'PASS' : 'FAIL',
    !snapshot || !operations ? 'Snapshot and independent Azure report are both required.' : targetValid && operationTarget && !!b?.effectiveRegion && b.effectiveRegion.toLowerCase() === ob?.effectiveRegion.toLowerCase() ? 'Pinned subscription, resource group and effective region agree in both reports.' : 'Subscription, resource group or region approval mismatch.', 'Snapshot binding + Azure operations binding'))

  const live = operations?.mode === 'LIVE'
  const snapAge = ageHours(snapshot?.overview.observedAtUtc, nowMs)
  g.push(gate('snapshot', 'Current platform backup catalog', !snapshot || !live ? 'UNVERIFIED' : snapAge !== null && snapAge <= 0.25 ? 'PASS' : 'UNVERIFIED',
    snapAge === null ? 'No valid snapshot timestamp.' : `${Math.round(snapAge * 60)} minutes since authoritative catalog observation; require at most 15 minutes.`, 'Backup scheduler and recovery catalog'))
  const fresh = ageHours(operations?.observedAtUtc, nowMs)
  const signedMetricsFresh = !!operations?.metrics.some(m => m.source === 'SIGNED_PRIVATE_AGENT' && (ageHours(m.observedAtUtc, nowMs) ?? Infinity) <= (5 / 60))
  g.push(gate('arm', 'Azure resource discovery', !operations ? 'UNVERIFIED' : !live ? 'UNVERIFIED' : operations.arm.state === 'HEALTHY' && operations.resources.length ? 'PASS' : 'UNVERIFIED',
    !live ? 'Demonstration data is not infrastructure evidence.' : operations?.resources.length ? `${operations.resources.length} allowlisted resource(s) discovered; presence does not establish service health.` : 'No verified allowlisted infrastructure is currently reported.', 'Read-only ARM inventory'))
  g.push(gate('agent', 'Fresh private-worker measurements', !operations || !live ? 'UNVERIFIED' : fresh !== null && fresh <= (5 / 60) && operations.agent.state === 'HEALTHY' && signedMetricsFresh ? 'PASS' : 'UNVERIFIED',
    fresh === null ? 'No valid observation time.' : `${Math.round(fresh * 60)} minute(s) since report; a signed current report with measured metrics is required.`, 'Signed on-prem agent report'))

  const realRecovery = (snapshot?.recoveryPoints || []).filter(p => p.copyNasVerified && p.copyImmutableVerified && /^sha256:[a-f0-9]{64}$/.test(p.manifestHash) && (!p.expiryAtUtc || (Number.isFinite(Date.parse(p.expiryAtUtc)) && Date.parse(p.expiryAtUtc) > nowMs)))
  g.push(gate('copies', 'NAS and locked immutable-copy evidence', !snapshot || !live ? 'UNVERIFIED' : realRecovery.length ? 'PASS' : 'UNVERIFIED',
    realRecovery.length ? `${realRecovery.length} recovery point(s) report both copies verified. Confirm worker receipts independently.` : 'No recovery point with independently reported NAS and immutable-copy proof.', 'Recovery catalog + protected worker receipts'))
  const restored = realRecovery.filter(p => p.restoreOutcome === 'PASSED' && p.lastTestedAtUtc && (ageHours(p.lastTestedAtUtc, nowMs) ?? Infinity) <= 31 * 24)
  g.push(gate('restore', 'Recent isolated restore test', !snapshot || !live ? 'UNVERIFIED' : restored.length ? 'PASS' : 'UNVERIFIED',
    restored.length ? `${restored.length} verified recovery point(s) report a passing restore in the last 31 days.` : 'No independently verified recent sandbox restoration.', 'Isolated restore report + recovery-point lineage'))
  const enrolled = snapshot?.overview.enrolledAssets ?? 0
  g.push(gate('coverage', 'Enrolled source coverage', !snapshot || !live ? 'UNVERIFIED' : enrolled > 0 && snapshot?.overview.protectedAssets === enrolled && snapshot?.overview.staleAssets === 0 ? 'PASS' : 'UNVERIFIED',
    enrolled ? `${snapshot?.overview.protectedAssets ?? 0}/${enrolled} protected; ${snapshot?.overview.staleAssets ?? 0} stale.` : 'No enrolled production assets reported.', 'Source inventory and authoritative scheduler'))
  const h = snapshot?.overview.health
  const keyHealth = h && [h.vpn, h.dns, h.nas, h.blob, h.worker]
  g.push(gate('health', 'Private backup service probes', !snapshot || !live ? 'UNVERIFIED' : keyHealth?.every(s => s === 'HEALTHY') ? 'PASS' : keyHealth?.some(s => s === 'DOWN') ? 'FAIL' : 'UNVERIFIED',
    !h ? 'Private service status is missing.' : `VPN ${h.vpn} · DNS ${h.dns} · NAS ${h.nas} · Blob ${h.blob} · worker ${h.worker}.`, 'Independently measured service health'))
  const state: GateState = g.some(x => x.state === 'FAIL') ? 'FAIL' : g.every(x => x.state === 'PASS') ? 'PASS' : 'UNVERIFIED'
  return { state, passed: g.filter(x => x.state === 'PASS').length, total: g.length, gates: g }
}

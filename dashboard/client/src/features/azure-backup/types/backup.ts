/** API names, permission semantics and pinned Azure context correspond to the 114-slide guide.
 * DTOs are proposed contracts, not a claim that a production API already exists. */
export const AZURE_BACKUP_TARGET = Object.freeze({
  subscriptionId: 'c53ece97-bc2e-4929-93b6-a9a0076e3140',
  resourceGroup: 'Tiemac_Off_Prem',
  preferredRegion: 'eastus',
  preferredRegionDisplay: 'East US'
})
export type BackupStatus = 'PLANNED' | 'EXPORTING' | 'TRANSFERRING' | 'VERIFYING' | 'PROTECTED' | 'DEGRADED' | 'FAILED' | 'CANCELLED' | 'TESTED'
export type HealthState = 'HEALTHY' | 'DEGRADED' | 'DOWN' | 'UNKNOWN'
export type Permission = 'backup.view' | 'backup.operate' | 'backup.policy.manage' | 'backup.restore.request' | 'backup.audit.view' | 'backup.infrastructure.request' | 'backup.restore.approve' | 'backup.policy.approve'
export type SourceEngine = 'TIMESCALEDB' | 'MONGODB' | 'AAS_DOCUMENTS' | 'QDRANT' | 'CONFIGURATION' | 'INFLUXDB_LEGACY'
export type TabId = 'overview' | 'setup' | 'storage' | 'policies' | 'runs' | 'restore' | 'audit'
export interface BackupIdentity { displayName: string; /** Stable authenticated Keycloak sub or host principal ID, required for restore approval. */ subjectId?: string; permissions: readonly Permission[]; isTiemacSuperAdmin: boolean }
export interface BackupOverview {
  observedAtUtc: string; release: string; protectedAssets: number; enrolledAssets: number; staleAssets: number;
  lastProtectedAtUtc: string | null; lastRestorePassedAtUtc: string | null;
  jobSuccess7d: number; jobDegraded7d: number; jobFailed7d: number;
  health: { vpn: HealthState; dns: HealthState; nas: HealthState; blob: HealthState; worker: HealthState };
  transferMiBps: number | null; walLagMinutes: number | null; monthlyCostUsd: number | null;
  costBudgetUsd: number | null; coverageTrend: Array<{ day: string; covered: number }>;
}
export interface AzureBinding {
  subscriptionId: string; resourceGroup: string; preferredRegion: string;
  effectiveRegion: string | null; regionExceptionApproved: boolean; exceptionReason?: string;
  observedAtUtc: string; environment: string; deploymentCommit: string | null;
  gates: Array<{ id: string; label: string; state: HealthState; details: string }>;
}
export interface Repository {
  id: string; label: string; kind: 'NAS_MANAGED_DISKS' | 'IMMUTABLE_BLOB';
  health: HealthState; capacityBytes: number | null; usedBytes: number | null;
  privateEndpoint: boolean; immutable: boolean; lastVerifiedAtUtc: string | null;
  displayDetails: string;
}
export interface ProtectedAsset {
  id: string; displayName: string; sourceEngine: SourceEngine; scope: 'SYSTEM' | 'TENANT';
  tenantLabel?: string; policyId?: string; lastProtectedAtUtc: string | null;
  risk: 'COVERED' | 'STALE' | 'UNENROLLED';
}
export interface BackupPolicy {
  id: string; name: string; revision: number; assetId: string; scope: 'SYSTEM' | 'TENANT';
  scheduleUtc: string; timezone: string; requiredImmutableCopy: boolean;
  retention: { daily: number; weekly: number; monthly: number };
  enabled: boolean; maxTransferMiBps: number; requiresApproval: boolean;
}
export interface BackupRun {
  id: string; policyId: string; policyRevision: number; assetId: string;
  status: BackupStatus; startedAtUtc: string; updatedAtUtc: string;
  correlationId: string; primaryVerified: boolean; immutableCopyVerified: boolean;
  totalBytes: number | null; completedBytes: number | null;
  timeline: Array<{ state: BackupStatus; atUtc: string; detail: string }>;
  errorCode?: string;
}
export interface RecoveryPoint {
  id: string; assetId: string; createdAtUtc: string; engine: SourceEngine;
  copyNasVerified: boolean; copyImmutableVerified: boolean; manifestHash: string;
  restoreOutcome: 'PASSED' | 'FAILED' | 'PENDING' | 'NEVER_TESTED';
  lastTestedAtUtc: string | null; expiryAtUtc: string | null;
}
export interface AuditEvent {
  id: string; atUtc: string; category: 'BACKUP' | 'RESTORE' | 'POLICY' | 'SECURITY' | 'INFRASTRUCTURE';
  severity: 'INFO' | 'WARN' | 'CRITICAL'; actorLabel: string; message: string; correlationId: string;
}
export interface BackupSnapshot {
  overview: BackupOverview; binding: AzureBinding;
  repositories: Repository[]; assets: ProtectedAsset[]; policies: BackupPolicy[];
  runs: BackupRun[]; recoveryPoints: RecoveryPoint[]; audit: AuditEvent[];
}
/** CP04: separate read-only, time-bounded Azure probe plus signed private-agent metrics. */
export interface AzureOperationsReport {
  mode: 'LIVE' | 'SIMULATION'
  observedAtUtc: string
  binding: { subscriptionId: string; resourceGroup: string; preferredRegion: string; effectiveRegion: string; regionExceptionApproved?: boolean; exceptionReason?: string }
  arm: { state: HealthState; reason: string }
  agent: { state: HealthState; reason: string }
  resources: Array<{ id: string; name: string; kind: string; label: string; region: string; state: 'DISCOVERED_NOT_HEALTH_VERIFIED' }>
  metrics: Array<{ key: string; label: string; value: number; unit: string; source: 'SIGNED_PRIVATE_AGENT'; observedAtUtc: string }>
  health: Array<{ id: string; label: string; state: HealthState; source: 'SIGNED_PRIVATE_AGENT'; observedAtUtc: string }>
  issues: string[]
}
export interface BackupApi {
  /** Optional for older host adapters; when absent UI shows an explicit integration error. */
  getAzureOperations?(signal?: AbortSignal): Promise<AzureOperationsReport>
  getSnapshot(signal?: AbortSignal): Promise<BackupSnapshot>
  /** Server-maintained history and statuses, never browser-derived authority. */
  listCommands(signal?: AbortSignal): Promise<BackupCommand[]>
  getCommand(commandId: string, signal?: AbortSignal): Promise<BackupCommand>
  requestBackup(request: BackupNowRequest, signal?: AbortSignal): Promise<BackupCommand>
  validatePolicy(policyId: string, request: PolicyValidationRequest, signal?: AbortSignal): Promise<PolicyValidationResult>
  proposePolicy(policyId: string, request: PolicyRevisionRequest, signal?: AbortSignal): Promise<BackupCommand>
  requestPolicyState(policyId: string, request: PolicyStateRequest, signal?: AbortSignal): Promise<BackupCommand>
  requestSandboxRestore(request: SandboxRestoreRequest, signal?: AbortSignal): Promise<BackupCommand>
  decideRestore(requestId: string, request: RestoreDecisionRequest, signal?: AbortSignal): Promise<BackupCommand>
  decidePolicy(requestId: string, request: PolicyDecisionRequest, signal?: AbortSignal): Promise<BackupCommand>
}

/** All identifiers are opaque IDs, never filesystem paths, commands or Azure resource IDs. */
export type CommandKind = 'BACKUP_NOW' | 'POLICY_REVISION' | 'POLICY_STATE' | 'SANDBOX_RESTORE' | 'RESTORE_DECISION' | 'POLICY_DECISION'
export type CommandState = 'QUEUED' | 'VALIDATING' | 'WAITING_APPROVAL' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'REJECTED' | 'CANCELLED'
export interface BackupCommand {
  id: string; kind: CommandKind; state: CommandState; requestedBy: string; requestedBySubjectId?: string;
  requestedAtUtc: string; updatedAtUtc: string; correlationId: string;
  resourceId: string; reason: string; linkedRunId?: string;
  restoreRequestId?: string; restorePointId?: string;
  approvalRequired?: boolean; approvedBy?: string; errorCode?: string;
  message: string;
}
export interface RequestEnvelope { reason: string; idempotencyKey: string }
export interface BackupNowRequest extends RequestEnvelope { assetId: string; policyId: string }
export interface EditablePolicyFields {
  scheduleHourUtc: string; daily: number; weekly: number; monthly: number;
  maxTransferMiBps: number; requiredImmutableCopy: true;
}
export interface PolicyValidationRequest { expectedRevision: number; proposed: EditablePolicyFields }
export interface PolicyValidationResult {
  valid: boolean; errors: Array<{ field: string; message: string }>;
  warnings: string[]; validationToken: string | null;
  validatedRevision: number;
}
export interface PolicyRevisionRequest extends RequestEnvelope {
  expectedRevision: number; proposed: EditablePolicyFields; validationToken: string
}
export interface PolicyStateRequest extends RequestEnvelope {
  expectedRevision: number; action: 'REQUEST_PAUSE' | 'REQUEST_RESUME'; acknowledgeRisk: boolean
}
/** Never expose production destination, host name or path as browser input. */
export interface SandboxRestoreRequest extends RequestEnvelope {
  recoveryPointId: string; target: 'ISOLATED_SANDBOX';
  expiryHours: 24 | 48 | 72; acknowledgeIsolation: true
}
export interface RestoreDecisionRequest extends RequestEnvelope {
  decision: 'APPROVE' | 'REJECT'; acknowledgeIndependentReview: true
}
export type PolicyDecisionRequest = RestoreDecisionRequest


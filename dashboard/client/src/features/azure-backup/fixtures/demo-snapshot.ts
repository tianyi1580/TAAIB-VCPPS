import type { BackupSnapshot } from '../types/backup'
import { AZURE_BACKUP_TARGET } from '../types/backup'
/** SIMULATED FIXTURES ONLY. Never represent these as the state of the user's Azure subscription. */
export const demoSnapshot: BackupSnapshot = {
  overview: {
    observedAtUtc: '2026-10-22T11:00:00Z', release: 'seed-cp05-demo', protectedAssets: 4, enrolledAssets: 5, staleAssets: 1,
    lastProtectedAtUtc: '2026-10-22T09:19:00Z', lastRestorePassedAtUtc: '2026-10-17T15:12:00Z',
    jobSuccess7d: 31, jobDegraded7d: 2, jobFailed7d: 1,
    health: { vpn: 'HEALTHY', dns: 'HEALTHY', nas: 'HEALTHY', blob: 'DEGRADED', worker: 'HEALTHY' },
    transferMiBps: 32.6, walLagMinutes: 4.2, monthlyCostUsd: 382.40, costBudgetUsd: 650,
    coverageTrend: [ { day: '16 Oct', covered: 4 }, { day: '17 Oct', covered: 4 }, { day: '18 Oct', covered: 5 }, { day: '19 Oct', covered: 5 }, { day: '20 Oct', covered: 4 }, { day: '21 Oct', covered: 4 }, { day: '22 Oct', covered: 4 } ]
  },
  binding: {
    ...AZURE_BACKUP_TARGET, effectiveRegion: 'eastus', regionExceptionApproved: false,
    observedAtUtc: '2026-10-22T10:59:00Z', environment: 'DEMO / NOT PROVISIONED', deploymentCommit: 'DEMO-ONLY',
    gates: [
      { id: 'identity', label: 'Subscription identity', state: 'HEALTHY', details: 'Pinned subscription / RG validated against fixture' },
      { id: 'vpn', label: 'Private VPN', state: 'HEALTHY', details: 'Simulated tunnel connected' },
      { id: 'dns', label: 'Private DNS', state: 'HEALTHY', details: 'Simulated private endpoint resolution' },
      { id: 'storage', label: 'Storage capability', state: 'HEALTHY', details: 'Fixture-only; Azure SKU availability not verified' },
      { id: 'worm', label: 'Immutable copy', state: 'DEGRADED', details: 'One backup awaiting sealed secondary copy' }
    ]
  },
  repositories: [
    { id: 'rep-nas-eastus', label: 'Primary backup NAS', kind: 'NAS_MANAGED_DISKS', health: 'HEALTHY', capacityBytes: 10995116277760, usedBytes: 4727899999999, privateEndpoint: true, immutable: false, lastVerifiedAtUtc: '2026-10-22T09:20:00Z', displayDetails: 'Simulated Linux NAS + managed disks · NFS over private VPN' },
    { id: 'rep-blob-worm', label: 'Immutable archive copy', kind: 'IMMUTABLE_BLOB', health: 'DEGRADED', capacityBytes: null, usedBytes: 2083923000000, privateEndpoint: true, immutable: true, lastVerifiedAtUtc: '2026-10-22T09:21:00Z', displayDetails: 'Simulated Blob WORM · one copy replication pending' }
  ],
  assets: [
    { id: 'asset-timescale', displayName: 'TimescaleDB · plant telemetry', sourceEngine: 'TIMESCALEDB', scope: 'SYSTEM', policyId: 'pol-timescale', lastProtectedAtUtc: '2026-10-22T09:19:00Z', risk: 'COVERED' },
    { id: 'asset-mongo', displayName: 'MongoDB · operational records', sourceEngine: 'MONGODB', scope: 'SYSTEM', policyId: 'pol-mongo', lastProtectedAtUtc: '2026-10-22T08:55:00Z', risk: 'STALE' },
    { id: 'asset-aas', displayName: 'BaSyx / AAS document registry', sourceEngine: 'AAS_DOCUMENTS', scope: 'SYSTEM', policyId: 'pol-aas', lastProtectedAtUtc: '2026-10-22T07:45:00Z', risk: 'COVERED' },
    { id: 'asset-qdrant', displayName: 'Qdrant · governed knowledge indexes', sourceEngine: 'QDRANT', scope: 'SYSTEM', policyId: 'pol-qdrant', lastProtectedAtUtc: '2026-10-22T06:30:00Z', risk: 'COVERED' },
    { id: 'asset-config', displayName: 'Application configuration exports', sourceEngine: 'CONFIGURATION', scope: 'SYSTEM', policyId: 'pol-config', lastProtectedAtUtc: '2026-10-22T05:30:00Z', risk: 'COVERED' },
    { id: 'asset-legacy', displayName: 'InfluxDB · legacy inventory', sourceEngine: 'INFLUXDB_LEGACY', scope: 'SYSTEM', lastProtectedAtUtc: null, risk: 'UNENROLLED' }
  ],
  policies: [
    { id: 'pol-timescale', name: 'TimescaleDB · base + WAL', assetId: 'asset-timescale', revision: 4, scope: 'SYSTEM', scheduleUtc: '01:00 UTC · daily + continuous WAL', timezone: 'UTC', requiredImmutableCopy: true, retention: { daily: 14, weekly: 8, monthly: 12 }, enabled: true, maxTransferMiBps: 50, requiresApproval: true },
    { id: 'pol-mongo', name: 'MongoDB · consistent export', assetId: 'asset-mongo', revision: 3, scope: 'SYSTEM', scheduleUtc: '02:00 UTC · daily', timezone: 'UTC', requiredImmutableCopy: true, retention: { daily: 14, weekly: 8, monthly: 12 }, enabled: true, maxTransferMiBps: 50, requiresApproval: true },
    { id: 'pol-aas', name: 'AAS documents · registry', assetId: 'asset-aas', revision: 2, scope: 'SYSTEM', scheduleUtc: '03:00 UTC · daily', timezone: 'UTC', requiredImmutableCopy: true, retention: { daily: 14, weekly: 8, monthly: 6 }, enabled: true, maxTransferMiBps: 30, requiresApproval: true },
    { id: 'pol-qdrant', name: 'RAG index snapshots', assetId: 'asset-qdrant', revision: 2, scope: 'SYSTEM', scheduleUtc: '04:00 UTC · daily', timezone: 'UTC', requiredImmutableCopy: true, retention: { daily: 7, weekly: 4, monthly: 3 }, enabled: true, maxTransferMiBps: 20, requiresApproval: true },
    { id: 'pol-config', name: 'Configuration capture', assetId: 'asset-config', revision: 1, scope: 'SYSTEM', scheduleUtc: '04:30 UTC · daily', timezone: 'UTC', requiredImmutableCopy: true, retention: { daily: 14, weekly: 8, monthly: 12 }, enabled: true, maxTransferMiBps: 10, requiresApproval: true }
  ],
  runs: [
    { id: 'bk-20261022-001', policyId: 'pol-timescale', policyRevision: 4, assetId: 'asset-timescale', status: 'PROTECTED', startedAtUtc: '2026-10-22T09:00:00Z', updatedAtUtc: '2026-10-22T09:19:00Z', correlationId: 'demo-req-ts-001', primaryVerified: true, immutableCopyVerified: true, totalBytes: 115964116992, completedBytes: 115964116992, timeline: [ { state: 'PLANNED', atUtc: '2026-10-22T09:00:00Z', detail: 'Job admitted' }, { state: 'EXPORTING', atUtc: '2026-10-22T09:01:00Z', detail: 'Base backup and WAL window captured' }, { state: 'TRANSFERRING', atUtc: '2026-10-22T09:09:00Z', detail: 'Primary + secondary transfer' }, { state: 'VERIFYING', atUtc: '2026-10-22T09:17:00Z', detail: 'Checksums / manifest checked' }, { state: 'PROTECTED', atUtc: '2026-10-22T09:19:00Z', detail: 'Both copies verified' } ] },
    { id: 'bk-20261022-002', policyId: 'pol-mongo', policyRevision: 3, assetId: 'asset-mongo', status: 'DEGRADED', startedAtUtc: '2026-10-22T08:30:00Z', updatedAtUtc: '2026-10-22T08:55:00Z', correlationId: 'demo-req-mg-002', primaryVerified: true, immutableCopyVerified: false, totalBytes: 34359738368, completedBytes: 34359738368, errorCode: 'SECONDARY_COPY_PENDING', timeline: [ { state: 'PLANNED', atUtc: '2026-10-22T08:30:00Z', detail: 'Job admitted' }, { state: 'EXPORTING', atUtc: '2026-10-22T08:33:00Z', detail: 'Consistent dump' }, { state: 'TRANSFERRING', atUtc: '2026-10-22T08:45:00Z', detail: 'Primary repository upload' }, { state: 'DEGRADED', atUtc: '2026-10-22T08:55:00Z', detail: 'Immutable Blob copy incomplete' } ] },
    { id: 'bk-20261022-003', policyId: 'pol-aas', policyRevision: 2, assetId: 'asset-aas', status: 'PROTECTED', startedAtUtc: '2026-10-22T07:20:00Z', updatedAtUtc: '2026-10-22T07:45:00Z', correlationId: 'demo-req-aas-003', primaryVerified: true, immutableCopyVerified: true, totalBytes: 5368709120, completedBytes: 5368709120, timeline: [ { state: 'PLANNED', atUtc: '2026-10-22T07:20:00Z', detail: 'Job admitted' }, { state: 'PROTECTED', atUtc: '2026-10-22T07:45:00Z', detail: 'Both copies verified' } ] },
    { id: 'bk-20261021-040', policyId: 'pol-qdrant', policyRevision: 2, assetId: 'asset-qdrant', status: 'FAILED', startedAtUtc: '2026-10-21T05:00:00Z', updatedAtUtc: '2026-10-21T05:03:00Z', correlationId: 'demo-req-qr-040', primaryVerified: false, immutableCopyVerified: false, totalBytes: 8589934592, completedBytes: 0, errorCode: 'EXPORT_TIMEOUT', timeline: [ { state: 'PLANNED', atUtc: '2026-10-21T05:00:00Z', detail: 'Job admitted' }, { state: 'FAILED', atUtc: '2026-10-21T05:03:00Z', detail: 'Export timed out' } ] }
  ],
  recoveryPoints: [
    { id: 'rp-ts-221018', assetId: 'asset-timescale', engine: 'TIMESCALEDB', createdAtUtc: '2026-10-22T09:18:00Z', copyNasVerified: true, copyImmutableVerified: true, manifestHash: 'sha256:demo-timescale-example-not-real', restoreOutcome: 'PASSED', lastTestedAtUtc: '2026-10-17T15:12:00Z', expiryAtUtc: '2026-11-22T09:18:00Z' },
    { id: 'rp-mg-220855', assetId: 'asset-mongo', engine: 'MONGODB', createdAtUtc: '2026-10-22T08:55:00Z', copyNasVerified: true, copyImmutableVerified: false, manifestHash: 'sha256:demo-mongo-example-not-real', restoreOutcome: 'PENDING', lastTestedAtUtc: null, expiryAtUtc: '2026-11-22T08:55:00Z' },
    { id: 'rp-aas-220745', assetId: 'asset-aas', engine: 'AAS_DOCUMENTS', createdAtUtc: '2026-10-22T07:45:00Z', copyNasVerified: true, copyImmutableVerified: true, manifestHash: 'sha256:demo-aas-example-not-real', restoreOutcome: 'NEVER_TESTED', lastTestedAtUtc: null, expiryAtUtc: '2026-11-22T07:45:00Z' }
  ],
  audit: [
    { id: 'au-1', atUtc: '2026-10-22T09:19:00Z', category: 'BACKUP', severity: 'INFO', actorLabel: 'backup-runner', message: 'TimescaleDB verified on primary and immutable copy', correlationId: 'demo-req-ts-001' },
    { id: 'au-2', atUtc: '2026-10-22T08:55:00Z', category: 'BACKUP', severity: 'WARN', actorLabel: 'backup-runner', message: 'MongoDB immutable copy pending', correlationId: 'demo-req-mg-002' },
    { id: 'au-3', atUtc: '2026-10-21T05:03:00Z', category: 'BACKUP', severity: 'CRITICAL', actorLabel: 'backup-runner', message: 'Qdrant backup export timed out', correlationId: 'demo-req-qr-040' },
    { id: 'au-4', atUtc: '2026-10-17T15:12:00Z', category: 'RESTORE', severity: 'INFO', actorLabel: 'restore-validator', message: 'Isolated TimescaleDB restore verification passed', correlationId: 'demo-restore-17' }
  ]
}

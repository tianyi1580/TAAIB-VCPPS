/** CP05 production host factory. No login, tenant, router, cookie, or Azure SDK is created here. */
import type { BackupAdminHost } from './bridge'
import type { BackupIdentity } from '../types/backup'
import { createLiveBackupApi, type LiveApiOptions } from '../services/api'

export interface TiemacBackupProductionBridge {
  /** Snapshot derived from the existing, server-validated host identity. Never user-entered. */
  identity: BackupIdentity
  /** Existing Keycloak/session token supplier, called afresh on every request. */
  getAccessToken: NonNullable<LiveApiOptions['getAccessToken']>
  /** Use the host's existing CSRF mechanism if applicable; not an alternative auth provider. */
  getCsrfToken?: LiveApiOptions['getCsrfToken']
  baseUrl?: string
  navigateToHost?: BackupAdminHost['navigateToHost']
}

export function createTiemacProductionBackupHost(config: TiemacBackupProductionBridge): BackupAdminHost {
  const id = config.identity
  if (!id || !id.isTiemacSuperAdmin || !id.permissions?.includes('backup.view') || !id.subjectId || !id.subjectId.trim()) {
    throw new Error('An authenticated, server-authorized Tiemac Super Admin with a stable principal ID is required.')
  }
  if (typeof config.getAccessToken !== 'function') {
    throw new Error('Existing host Keycloak bearer-token supplier is required.')
  }
  // Immutable snapshot: remount with a new :key on host session/role/tenant changes.
  const identity: BackupIdentity = Object.freeze({
    displayName: id.displayName,
    subjectId: id.subjectId,
    isTiemacSuperAdmin: true,
    permissions: Object.freeze([...id.permissions])
  })
  return {
    demo: false,
    identity,
    api: createLiveBackupApi({
      baseUrl: config.baseUrl ?? '/api/admin/backup/v1',
      getAccessToken: config.getAccessToken,
      getCsrfToken: config.getCsrfToken
    }),
    navigateToHost: config.navigateToHost
  }
}

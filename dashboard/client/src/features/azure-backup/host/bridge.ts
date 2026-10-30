import { inject, provide, type InjectionKey } from 'vue'
import type { BackupApi, BackupIdentity } from '../types/backup'
export interface BackupAdminHost {
  api: BackupApi
  identity: BackupIdentity
  demo: boolean
  /** Optional host navigation callback, avoids replacing host's current router. */
  navigateToHost?: (target: string) => void
}
export const backupAdminHostKey: InjectionKey<BackupAdminHost> = Symbol('taaib-azure-backup-admin')
export function provideBackupAdminHost(host: BackupAdminHost): void { provide(backupAdminHostKey, host) }
export function useBackupAdminHost(): BackupAdminHost {
  const host = inject(backupAdminHostKey)
  if (!host) throw new Error('Azure Backup Admin host configuration is missing (fail-closed).')
  return host
}

<script setup lang="ts">
/**
 * Host embedding for CP05 Azure Backup Super Admin seed.
 * Does not alter Keycloak, router, tenancy, or packaging — mounts BackupAdminHost only.
 */
import { computed, ref, watch } from 'vue'
import keycloak from '../../auth/keycloak'
import { isFullPlatformAdmin, isPlatformAdmin } from '../../config/subscriptionFeature'
import BackupAdminHost from './BackupAdminHost.vue'
import { createTiemacProductionBackupHost } from './host/production'
import type { BackupIdentity, Permission } from './types/backup'
import './styles/backup.css'

const sessionRevision = ref(0)

function tokenName(): string {
  const parsed = keycloak.tokenParsed as Record<string, unknown> | undefined
  const name = parsed?.name || parsed?.preferred_username || parsed?.email
  return typeof name === 'string' && name.trim() ? name.trim() : 'Platform Admin'
}

function tokenSubject(): string {
  const sub = (keycloak.tokenParsed as Record<string, unknown> | undefined)?.sub
  return typeof sub === 'string' ? sub : ''
}

function backupPermissions(): Permission[] {
  if (!isPlatformAdmin()) return []
  const view: Permission[] = ['backup.view', 'backup.audit.view']
  if (isFullPlatformAdmin()) {
    return [
      ...view,
      'backup.operate',
      'backup.policy.manage',
      'backup.restore.request',
      'backup.restore.approve',
      'backup.policy.approve',
      'backup.infrastructure.request',
    ]
  }
  return [...view, 'backup.operate', 'backup.restore.request']
}

const identity = computed<BackupIdentity>(() => ({
  displayName: tokenName(),
  subjectId: tokenSubject(),
  isTiemacSuperAdmin: isPlatformAdmin(),
  permissions: backupPermissions(),
}))

const canOpen = computed(
  () =>
    identity.value.isTiemacSuperAdmin
    && !!identity.value.subjectId
    && identity.value.permissions.includes('backup.view'),
)

async function getAccessToken(): Promise<string | null> {
  await keycloak.updateToken(30).catch(() => undefined)
  return keycloak.token || null
}

const productionHost = computed(() => {
  if (!canOpen.value) return null
  try {
    return createTiemacProductionBackupHost({
      identity: identity.value,
      getAccessToken,
      baseUrl: '/api/admin/backup/v1',
    })
  } catch {
    return null
  }
})

const mountKey = computed(
  () => `${identity.value.subjectId || 'anonymous'}:${sessionRevision.value}`,
)

watch(
  () => [tokenSubject(), isPlatformAdmin(), keycloak.token] as const,
  () => {
    sessionRevision.value += 1
  },
)
</script>

<template>
  <div class="azure-backup-admin-tab min-w-0 py-1">
    <BackupAdminHost
      v-if="canOpen && productionHost"
      :key="mountKey"
      :host="productionHost"
    />
    <section v-else class="rounded-xl border border-amber-700/50 bg-amber-900/20 p-5 text-amber-200" role="alert">
      <h2 class="font-semibold text-[#ECBE41]">Azure Backup access restricted</h2>
      <p class="mt-1 text-sm text-gray-300">
        Requires an authenticated Platform Admin session with backup view permission.
        Backend must still authorize every operation independently.
      </p>
    </section>
    <p class="mt-4 text-xs text-gray-500">
      API: <code class="text-gray-400">/api/admin/backup/v1</code>
      (same-origin). Until Marek’s backup API is proxied, overview calls will fail closed — not demo data.
    </p>
  </div>
</template>

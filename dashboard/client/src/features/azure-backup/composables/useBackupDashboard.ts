import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { useBackupAdminHost } from '../host/bridge'
import type { BackupSnapshot } from '../types/backup'
import { toUserMessage } from '../services/errors'
export function useBackupDashboard() {
  const { api, identity } = useBackupAdminHost()
  const snapshot = shallowRef<BackupSnapshot | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const lastUpdated = ref<string | null>(null)
  let abortController: AbortController | null = null
  const allowed = computed(() => identity.isTiemacSuperAdmin && identity.permissions.includes('backup.view'))
  async function refresh() {
    if (!allowed.value) { error.value = 'Tiemac Super Admin backup viewing rights are required.'; return }
    abortController?.abort()
    const controller = new AbortController(); abortController = controller
    loading.value = true; error.value = null
    try {
      const result = await api.getSnapshot(controller.signal)
      if (!controller.signal.aborted) { snapshot.value = result; lastUpdated.value = new Date().toISOString() }
    } catch (cause) {
      if (!controller.signal.aborted) { error.value = toUserMessage(cause); snapshot.value = null }
    } finally { if (abortController === controller) { loading.value = false; abortController = null } }
  }
  onMounted(() => { if (allowed.value) void refresh() })
  onUnmounted(() => abortController?.abort())
  return { snapshot, loading, error, allowed, lastUpdated, refresh }
}

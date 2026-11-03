import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useBackupAdminHost } from '../host/bridge'
import type { BackupCommand } from '../types/backup'
import { friendlyCommandError } from '../services/command-errors'
import { activeCommand } from '../services/workflow-validation'

/** Polling is advisory UI state; server remains authoritative and durable across browser sessions. */
export function useBackupCommands() {
  const host = useBackupAdminHost()
  const commands = ref<BackupCommand[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  const lastChecked = ref<string | null>(null)
  const activeCount = computed(() => commands.value.filter(activeCommand).length)
  let closed = false
  let inflight: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  async function refresh() {
    if (closed || !host.identity.isTiemacSuperAdmin || !host.identity.permissions.includes('backup.view') || inflight) return
    const controller = new AbortController(); inflight = controller
    loading.value = true
    try {
      const result = await host.api.listCommands(controller.signal)
      if (!closed && !controller.signal.aborted) {
        commands.value = result
        lastChecked.value = new Date().toISOString()
        error.value = null
      }
    } catch (cause) {
      if (!closed && !controller.signal.aborted) error.value = friendlyCommandError(cause)
    } finally {
      if (inflight === controller) inflight = null
      loading.value = false
    }
  }
  async function poll() {
    if (closed) return
    await refresh()
    if (!closed) timer = setTimeout(() => void poll(), host.demo ? 2500 : activeCount.value ? 5000 : 15000)
  }
  onMounted(() => { void poll() })
  onUnmounted(() => { closed = true; inflight?.abort(); if (timer) clearTimeout(timer) })
  return { commands, loading, error, lastChecked, activeCount, refresh }
}

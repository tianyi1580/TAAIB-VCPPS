import { readonly, ref } from 'vue'

export interface PlatformSession {
  authenticated?: boolean
  tenantId?: string | null
  tenantSource?: string
  /** "Admin" for a Tenant Admin, as the platform reports it; null otherwise. */
  role?: string | null
  userId?: string | null
  userName?: string | null
  userUsername?: string | null
  email?: string | null
  companyId?: string | null
  companyName?: string | null
  tenantName?: string | null
  logoDataUrl?: string | null
}

// Shared host session reader for the workflow and workbench. No token or browser tenant store.
const session = ref<PlatformSession | null>(null)
const error = ref<string | null>(null)
let pending: Promise<PlatformSession> | null = null

async function refreshSession(): Promise<PlatformSession> {
  if (pending) return pending
  session.value = null
  error.value = null
  pending = (async () => {
    try {
      const response = await fetch('/intelligence/api/session', { credentials: 'include', cache: 'no-store' })
      if (!response.ok) throw new Error(`Platform session ${response.status}`)
      const value: PlatformSession = await response.json()
      session.value = value
      return value
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : 'Platform session unavailable'
      throw cause
    } finally {
      pending = null
    }
  })()
  return pending
}

export function usePlatformSession() {
  return { session: readonly(session), error: readonly(error), refreshSession }
}

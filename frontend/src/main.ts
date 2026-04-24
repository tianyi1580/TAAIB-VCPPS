import { createApp } from 'vue'
import App from './App.vue'
import './styles/index.css'

async function bootstrapGatewaySession() {
  const apiBase = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')
  const sessionPath = apiBase ? `${apiBase}/api/session` : '/api/session'
  try {
    const response = await fetch(sessionPath, { credentials: 'include' })
    if (!response.ok) return
    const payload = await response.json() as { tenantId?: string }
    const runtime = window as Window & {
      __TAAIB_SESSION__?: { tenantId?: string }
      __TAAIB_TENANT_ID__?: string
    }
    runtime.__TAAIB_SESSION__ = payload
    if (payload?.tenantId) {
      runtime.__TAAIB_TENANT_ID__ = payload.tenantId
    }
  } catch {
    // Session bootstrap is best-effort to avoid blocking UI startup.
  }
}

bootstrapGatewaySession()
  .catch(() => {
    // Ignore bootstrap failures and continue startup.
  })
  .finally(() => {
    createApp(App).mount('#app')
  })

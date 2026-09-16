<template>
  <div class="min-h-screen" :class="{ 'bg-black': showLayout }">
    <Layout v-if="showLayout && routerReady">
      <router-view />
    </Layout>
    <router-view v-else-if="routerReady" />

    <SessionTimeoutModal
        :mode="sessionModalMode"
        :seconds-left="sessionSecondsLeft"
        :reason="sessionEndReason"
        :extending="sessionExtending"
        @stay="keepSessionAlive"
        @signin="signInAgain"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import Layout from './components/layout/Layout.vue'
import SessionTimeoutModal from './components/SessionTimeoutModal.vue'
import keycloak from './auth/keycloak'
import {
  startSessionKeepAlive,
  SESSION_ENDING_EVENT,
  type SessionEndReason,
  type SessionKeepAliveController,
} from './auth/sessionKeepAlive'
import { isPublicNoLayoutPath } from './config/publicPaths'
import { isPlatformAdmin } from './config/subscriptionFeature'
import { tenantApi } from './api/subscriptionApi'

const router = useRouter()
const route = useRoute()
const routerReady = ref(false)

const sessionModalMode = ref<'hidden' | 'warning' | 'ended'>('hidden')
const sessionSecondsLeft = ref(0)
const sessionEndReason = ref<SessionEndReason | null>(null)
const sessionExtending = ref(false)
let sessionKeepAlive: SessionKeepAliveController | null = null

const keepSessionAlive = async () => {
  if (!sessionKeepAlive || sessionExtending.value) return
  sessionExtending.value = true
  try {
    const ok = await sessionKeepAlive.extend()
    if (ok) sessionModalMode.value = 'hidden'
  } finally {
    sessionExtending.value = false
  }
}

const signInAgain = () => {
  // Return to the exact page (and draft) the user was on so work can be restored.
  keycloak.login({ redirectUri: window.location.href })
}

// Use URL path synchronously so the dashboard shell never flashes on public pages.
const showLayout = computed(() => {
  const path = route.path || window.location.pathname
  return !isPublicNoLayoutPath(path)
})

onMounted(async () => {
  await router.isReady()
  routerReady.value = true
  document.documentElement.classList.add('vue-ready')

  if (keycloak?.authenticated) {
    sessionKeepAlive = startSessionKeepAlive({
      onWarn: (secondsLeft) => {
        sessionSecondsLeft.value = secondsLeft
        sessionModalMode.value = 'warning'
      },
      onTick: (secondsLeft) => {
        sessionSecondsLeft.value = secondsLeft
      },
      onDismiss: () => {
        sessionModalMode.value = 'hidden'
      },
      onEnd: (reason) => {
        // Let open screens flush a local backup before we tell the user to sign in.
        window.dispatchEvent(new CustomEvent(SESSION_ENDING_EVENT))
        // Drop credentials without navigating, so unsaved work stays on screen.
        keycloak.clearToken()
        sessionEndReason.value = reason
        sessionModalMode.value = 'ended'
      },
    })
  }

  const currentPath = window.location.pathname
  const alreadyOnSubscriptionPath = currentPath.startsWith('/subscription/')

  // Pending subscription lifecycle (e.g. ApprovedPendingPayment) → tenant dashboard
  const postLogin = sessionStorage.getItem('postLoginRedirect')
  if (postLogin && !alreadyOnSubscriptionPath) {
    sessionStorage.removeItem('postLoginRedirect')
    router.push(postLogin)
    return
  }

  // First-time Keycloak users (no Mongo / subscription record) go to org registration.
  // Level 0/1 tenants land on Industry Explorer. Other plans keep the existing tenant dashboard.
  const flag = localStorage.getItem('firstLogin')
  if (flag === 'true' && !alreadyOnSubscriptionPath) {
    if (isPlatformAdmin()) {
      localStorage.setItem('firstLogin', 'false')
      return
    }
    const companyId = localStorage.getItem('companyID')
    if (!companyId) {
      router.push('/subscription/register')
      return
    }
    try {
      const r = await tenantApi.getContext(companyId)
      const planCode = String(r.context?.plan?.planCode || '')
      const isTier1 = planCode === 'level0' || planCode === 'level1'
      router.push(isTier1 ? '/industry-explorer' : '/subscription/dashboard')
    } catch {
      router.push('/industry-explorer')
    }
  }
})

onBeforeUnmount(() => {
  sessionKeepAlive?.stop()
  sessionKeepAlive = null
})
</script>

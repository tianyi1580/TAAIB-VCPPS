<template>
  <div class="min-h-screen" :class="{ 'bg-black': showLayout }">
    <Layout v-if="showLayout && routerReady">
      <router-view />
    </Layout>
    <router-view v-else-if="routerReady" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import Layout from './components/layout/Layout.vue'
import { isPublicNoLayoutPath } from './config/publicPaths'

const router = useRouter()
const route = useRoute()
const routerReady = ref(false)

// Use URL path synchronously so the dashboard shell never flashes on public pages.
const showLayout = computed(() => {
  const path = route.path || window.location.pathname
  return !isPublicNoLayoutPath(path)
})

onMounted(async () => {
  await router.isReady()
  routerReady.value = true
  document.documentElement.classList.add('vue-ready')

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
  // Users who already have a companyID must not be forced through register again.
  const flag = localStorage.getItem('firstLogin')
  if (flag === 'true' && !alreadyOnSubscriptionPath) {
    const companyId = localStorage.getItem('companyID')
    router.push(companyId ? '/subscription/dashboard' : '/subscription/register')
  }
})
</script>

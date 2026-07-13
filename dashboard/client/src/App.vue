<template>
  <div class="min-h-screen" :class="{ 'bg-black': showLayout }">
    <Layout v-if="showLayout">
      <router-view />
    </Layout>
    <router-view v-else />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import Layout from './components/layout/Layout.vue'

const router = useRouter()
const route = useRoute()

// Routes that are designed as standalone full-page views — no sidebar needed.
const NO_LAYOUT_PATHS = [
  '/subscription/register',
  '/subscription/signup',
  '/subscription/verify-email',
  '/subscription/accept-invitation',
  '/logged-out',
]

const showLayout = computed(() =>
  !NO_LAYOUT_PATHS.some((p) => route.path === p || route.path.startsWith(`${p}/`))
)

onMounted(() => {
  // If this is a first-time Keycloak user (not yet in MongoDB Users collection),
  // direct them to subscription registration instead of the legacy form.
  // Skip if already on a subscription path (registration, verify, etc.)
  const flag = localStorage.getItem('firstLogin')
  const currentPath = window.location.pathname
  const alreadyOnSubscriptionPath = currentPath.startsWith('/subscription/')
  if (flag === 'true' && !alreadyOnSubscriptionPath) {
    router.push('/subscription/register')
  }
})
</script>

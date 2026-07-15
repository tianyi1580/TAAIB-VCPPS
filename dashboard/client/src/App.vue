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

  // If this is a first-time Keycloak user (not yet in MongoDB Users collection),
  // direct them to subscription registration instead of the legacy form.
  const flag = localStorage.getItem('firstLogin')
  const currentPath = window.location.pathname
  const alreadyOnSubscriptionPath = currentPath.startsWith('/subscription/')
  if (flag === 'true' && !alreadyOnSubscriptionPath) {
    router.push('/subscription/register')
  }
})
</script>

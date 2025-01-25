<template>
  <div class="min-h-screen bg-black">
    <Layout  v-if="state.isAuthenticated">
      <router-view />
    </Layout>
    <div v-else class="flex items-center justify-center h-screen">
      <button  @click="handleLogin" class="bg-orange text-white px-6 py-3 rounded-lg shadow-lg">
       Login
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Layout from './components/layout/Layout.vue'

import { onMounted } from 'vue'
import { msalService } from './config/useAuth'
import { msalInstance, state } from './config/msalConfig'
const { login, handleRedirect, registerAuthorizationHeaderInterceptor } = msalService()

const handleLogin = async () => {
  await login()
}

/*const handleLogout = () => {
  logout()
}*/

const initialize = async () => {
  try {
    await msalInstance.initialize()
    registerAuthorizationHeaderInterceptor() // Call the initialize function
  } catch (error) {
    console.log('Initialization error', error)
  }
}
onMounted(async () => {
  await initialize()
  await handleRedirect()
})
</script>


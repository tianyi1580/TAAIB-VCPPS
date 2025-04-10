<template>
  <div class="min-h-screen bg-black">
    <FirstLoginPage v-if="firstLogin" />
    <Layout v-else>
      <router-view />
    </Layout>
<!--    <div v-else class="flex items-center justify-center h-screen">
      <button  @click="handleLogin" class="bg-orange text-white px-6 py-3 rounded-lg shadow-lg">
       Login
      </button>
    </div>-->
  </div>
</template>
<script setup lang="ts">
import { ref, onMounted } from 'vue'
import FirstLoginPage from './views/FirstLoginPage.vue'
import Layout from './components/layout/Layout.vue'

const firstLogin = ref(false)

onMounted(() => {
  const flag = localStorage.getItem('firstLogin')
  firstLogin.value = flag === 'true'
})
</script>



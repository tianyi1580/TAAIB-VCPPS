<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import axios from 'axios';

const route = useRoute();
const router = useRouter();
const status = ref<'loading' | 'ok' | 'error'>('loading');
const message = ref('');

const baseURL = import.meta.env.VITE_SUBSCRIPTION_API_URL || '/api/subscription';

onMounted(async () => {
  const token = route.query.token as string;
  if (!token) {
    status.value = 'error';
    message.value = 'Missing verification token.';
    return;
  }
  try {
    const { data } = await axios.get(`${baseURL}/public/verify-email`, { params: { token } });
    status.value = 'ok';
    message.value = `Email verified. Status: ${data.lifecycleStatus}. Your organization is now under review.`;
    setTimeout(() => router.push('/subscription/tenant'), 3000);
  } catch (e: unknown) {
    status.value = 'error';
    message.value = e instanceof Error ? e.message : 'Verification failed or link expired.';
  }
});
</script>

<template>
  <div class="p-6 max-w-md mx-auto text-gray-100 text-center">
    <h1 class="text-xl font-bold text-[#ECBE41] mb-4">Email verification</h1>
    <p v-if="status === 'loading'" class="text-gray-400">Verifying…</p>
    <p v-else-if="status === 'ok'" class="text-green-400">{{ message }}</p>
    <p v-else class="text-red-400">{{ message }}</p>
    <router-link to="/subscription/tenant" class="inline-block mt-4 text-[#ECBE41] text-sm">Go to subscription</router-link>
  </div>
</template>

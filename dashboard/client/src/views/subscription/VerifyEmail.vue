<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { publicApi } from '../../api/subscriptionApi';

const route = useRoute();
const router = useRouter();
const status = ref<'loading' | 'ok' | 'error'>('loading');
const message = ref('');

onMounted(async () => {
  // Try URL param first, then sessionStorage fallback
  // (Keycloak responseMode:"query" can strip custom query params during session handling)
  let token = route.query.token as string;

  if (!token) {
    token = sessionStorage.getItem('pendingVerificationToken') || '';
  }

  if (!token) {
    // Check if KC state params replaced our token — look in the full URL before router parses
    try {
      const raw = new URL(window.location.href);
      token = raw.searchParams.get('token') || '';
    } catch { /* ignore */ }
  }

  if (!token) {
    status.value = 'error';
    message.value = 'Missing verification token. Please click the link in your email again, or register again to receive a new link.';
    return;
  }

  try {
    const data = await publicApi.verifyEmail(token);
    sessionStorage.removeItem('pendingVerificationToken');
    status.value = 'ok';
    message.value = `Email verified. Your application is now under review. Status: ${data.lifecycleStatus}`;
    setTimeout(() => router.push('/subscription/dashboard'), 3000);
  } catch (e: unknown) {
    status.value = 'error';
    message.value = e instanceof Error ? e.message : 'Verification failed or link expired.';
  }
});
</script>

<template>
  <div class="min-h-screen bg-gray-900 flex items-center justify-center">
    <div class="bg-gray-800 rounded-xl p-10 max-w-md w-full text-center text-gray-100">
      <p v-if="status === 'loading'" class="text-gray-400">Verifying…</p>
      <div v-else-if="status === 'ok'">
        <div class="text-5xl mb-4 text-green-400">✓</div>
        <h2 class="text-xl font-bold text-[#ECBE41] mb-3">Email Verified</h2>
        <p class="text-gray-300">{{ message }}</p>
        <p class="text-sm text-gray-500 mt-4">Redirecting you to your subscription dashboard…</p>
      </div>
      <div v-else>
        <div class="text-5xl mb-4 text-red-400">✗</div>
        <h2 class="text-xl font-bold mb-3">Verification Failed</h2>
        <p class="text-red-400">{{ message }}</p>
        <router-link to="/subscription/register" class="inline-block mt-4 text-[#ECBE41] underline text-sm">Register again</router-link>
      </div>
    </div>
  </div>
</template>

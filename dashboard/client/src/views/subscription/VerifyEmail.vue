<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { publicApi } from '../../api/subscriptionApi';
import keycloak from '../../auth/keycloak';
import { startLogin } from '../../auth/logoutChain';

const route = useRoute();
const router = useRouter();
const status = ref<'loading' | 'ok' | 'error'>('loading');
const message = ref('');
const isAuthenticated = ref(false);

function goToLogin() {
  startLogin(keycloak, window.location.origin + '/');
}

onMounted(async () => {
  isAuthenticated.value = !!keycloak.authenticated;

  let token = route.query.token as string;

  if (!token) {
    token = sessionStorage.getItem('pendingVerificationToken') || '';
  }

  if (!token) {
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
    message.value = `Email verified successfully. Your sign-up request is now under review. Status: ${data.lifecycleStatus}. We will email you when an administrator makes a decision.`;

    if (isAuthenticated.value) {
      setTimeout(() => router.push('/subscription/dashboard'), 4000);
    }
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
        <p v-if="isAuthenticated" class="text-sm text-gray-500 mt-4">Redirecting you to your subscription dashboard…</p>
        <div v-else class="mt-6 flex flex-col gap-3">
          <button type="button" class="px-4 py-2 bg-[#ECBE41] text-black rounded font-medium" @click="goToLogin">Sign In</button>
          <router-link to="/subscription/signup" class="text-[#ECBE41] underline text-sm">Submit another sign-up request</router-link>
        </div>
      </div>
      <div v-else>
        <div class="text-5xl mb-4 text-red-400">✗</div>
        <h2 class="text-xl font-bold mb-3">Verification Failed</h2>
        <p class="text-red-400">{{ message }}</p>
        <router-link to="/subscription/signup" class="inline-block mt-4 text-[#ECBE41] underline text-sm">Sign up again</router-link>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import axios from 'axios';
import keycloak from '../../auth/keycloak';

const route = useRoute();
const router = useRouter();
const token = route.query.token as string;
const BASE = '/api/subscription';

const status = ref<'loading' | 'preview' | 'accepting' | 'done' | 'error'>('loading');
const invitation = ref<{ invitedEmail: string; invitedRole: string; invitedBy: string; expiresAt: string; tenant?: { displayName: string; country: string } } | null>(null);
const error = ref('');

onMounted(async () => {
  if (!token) { status.value = 'error'; error.value = 'Missing invitation token.'; return; }
  try {
    const { data } = await axios.get(`${BASE}/public/invitation`, { params: { token } });
    invitation.value = data.invitation;
    status.value = 'preview';
  } catch (e: unknown) {
    status.value = 'error';
    error.value = e instanceof Error ? e.message : 'Invalid or expired invitation.';
  }
});

async function accept() {
  status.value = 'accepting';
  try {
    await axios.post(
      `${BASE}/public/accept-invitation`,
      { token },
      { headers: { Authorization: `Bearer ${keycloak.token}` } }
    );
    status.value = 'done';
    setTimeout(() => router.push('/subscription/tenant'), 2000);
  } catch (e: unknown) {
    status.value = 'error';
    error.value = e instanceof Error ? e.message : 'Failed to accept invitation.';
  }
}
</script>

<template>
  <div class="min-h-screen bg-gray-900 flex items-center justify-center p-4">
    <div class="bg-gray-800 rounded-xl p-10 max-w-md w-full text-gray-100 text-center">
      <p v-if="status === 'loading'" class="text-gray-400">Loading invitation…</p>

      <div v-else-if="status === 'preview' && invitation">
        <div class="text-4xl mb-4">📨</div>
        <h2 class="text-xl font-bold text-[#ECBE41] mb-2">You've been invited!</h2>
        <p class="text-gray-300 mb-1">
          Join <strong>{{ invitation.tenant?.displayName || 'the organization' }}</strong> as
          <strong class="text-[#ECBE41]">{{ invitation.invitedRole?.replace(/_/g, ' ') }}</strong>
        </p>
        <p class="text-sm text-gray-400 mb-1">Invited by: {{ invitation.invitedBy }}</p>
        <p class="text-sm text-gray-500 mb-6">Expires: {{ new Date(invitation.expiresAt).toLocaleDateString() }}</p>
        <button
          class="w-full py-2 bg-[#ECBE41] text-black rounded font-medium hover:bg-yellow-400"
          @click="accept"
        >
          Accept Invitation
        </button>
        <p class="text-xs text-gray-500 mt-3">Accepting requires you to be logged in with Keycloak.</p>
      </div>

      <div v-else-if="status === 'accepting'">
        <p class="text-gray-400">Accepting invitation…</p>
      </div>

      <div v-else-if="status === 'done'">
        <div class="text-4xl mb-4 text-green-400">✓</div>
        <h2 class="text-xl font-bold text-[#ECBE41] mb-2">Welcome!</h2>
        <p class="text-gray-300">You have joined the organization. Redirecting to your subscription dashboard…</p>
      </div>

      <div v-else-if="status === 'error'">
        <div class="text-4xl mb-4 text-red-400">✗</div>
        <h2 class="text-xl font-bold mb-2">Invitation Error</h2>
        <p class="text-red-400 mb-4">{{ error }}</p>
        <router-link to="/" class="text-[#ECBE41] underline text-sm">Go home</router-link>
      </div>
    </div>
  </div>
</template>

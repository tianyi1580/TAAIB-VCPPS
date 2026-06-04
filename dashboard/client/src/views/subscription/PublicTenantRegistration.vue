<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { subscriptionApi } from '../../api/subscriptionApi';
import keycloak from '../../auth/keycloak';

const router = useRouter();
const companyName = ref('');
const primaryContactEmail = ref(keycloak.tokenParsed?.email || '');
const message = ref('');
const verifyLink = ref('');
const error = ref('');

async function submit() {
  error.value = '';
  verifyLink.value = '';
  try {
    const res = await subscriptionApi.registerTenant({
      companyName: companyName.value,
      primaryContactEmail: primaryContactEmail.value,
      keycloakUserId: keycloak.tokenParsed?.sub,
    });
    message.value = res.emailSent
      ? 'Registration submitted. Check your email for the verification link.'
      : 'Registration submitted. Use the verification link below (email not configured on server).';
    if (res.verificationLink) verifyLink.value = res.verificationLink;
    setTimeout(() => router.push('/subscription/tenant'), 5000);
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Registration failed';
  }
}
</script>

<template>
  <div class="p-6 max-w-md mx-auto text-gray-100">
    <h1 class="text-xl font-bold text-[#ECBE41] mb-4">Register your organization</h1>
    <input v-model="companyName" placeholder="Company name" class="w-full mb-3 p-2 bg-gray-800 rounded" />
    <input v-model="primaryContactEmail" type="email" placeholder="Contact email" class="w-full mb-3 p-2 bg-gray-800 rounded" />
    <button class="w-full py-2 bg-[#ECBE41] text-black rounded" @click="submit">Submit for review</button>
    <p v-if="message" class="mt-3 text-green-400 text-sm">{{ message }}</p>
    <p v-if="verifyLink" class="mt-2 text-xs text-gray-400 break-all">
      Verification link:
      <a :href="verifyLink" class="text-[#ECBE41] underline">{{ verifyLink }}</a>
    </p>
    <p v-if="error" class="mt-3 text-red-400 text-sm">{{ error }}</p>
  </div>
</template>

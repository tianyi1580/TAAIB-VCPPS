<template>
  <div class="logged-out">
    <h1>You have been logged out</h1>
    <p>Thank you for visiting.</p>

    <p class="hint">If Node-RED or another tool still opens without login, use the link below.</p>
    <p style="margin-top: 12px;">
      <a :href="noderedLogoutUrl">Clear Node-RED session</a>
    </p>

    <div style="margin-top: 20px;">
      <a :href="clientHomeUrl">🏠 Go to Home</a> |
      <a href="#" @click.prevent="login">🔐 Log in again</a> |
      <a href="/subscription/signup">📝 Sign up as a tenant</a>
    </div>
  </div>
</template>

<script setup lang="ts">
import keycloak from '@/auth/keycloak';
import { CLIENT_HOME_URL, noderedSignOutUrl, startLogin } from '@/auth/logoutChain';

const clientHomeUrl = CLIENT_HOME_URL;
const noderedLogoutUrl = noderedSignOutUrl();

const login = () => {
  startLogin(keycloak, CLIENT_HOME_URL);
};
</script>

<style scoped>
.logged-out {
  text-align: center;
  padding: 50px;
}

.hint {
  font-size: 0.9em;
  color: #666;
  margin-top: 16px;
}
</style>

<template>
  <div class="logged-out">
    <h1>You have been logged out</h1>
    <p>Thank you for visiting.</p>

    <div style="margin-top: 20px;">
      <a :href="clientHomeUrl">🏠 Go to Home</a> |
      <a href="#" @click.prevent="login">🔐 Log in again</a>
    </div>
  </div>
</template>

<script setup lang="ts">
import keycloak from '@/auth/keycloak';
import { CLIENT_HOME_URL, startLogin } from '@/auth/logoutChain';

const clientHomeUrl = CLIENT_HOME_URL;

const login = () => {
  startLogin(keycloak, CLIENT_HOME_URL);
};
</script>

<style scoped>
.logged-out {
  text-align: center;
  padding: 50px;
}
</style>

<template>
  <div class="logged-out">
    <h1>You have been logged out</h1>
    <p>Thank you for visiting.</p>

    <div style="margin-top: 20px;">
      <router-link to="/">🏠 Go to Home</router-link> |
      <a href="#" @click.prevent="login">🔐 Log in again</a>
    </div>
  </div>
</template>

<script setup lang="ts">
import keycloak from '@/auth/keycloak'; // adjust path if needed

const login = () => {
  keycloak.login();
};
</script>

<style scoped>
.logged-out {
  text-align: center;
  padding: 50px;
}
</style>

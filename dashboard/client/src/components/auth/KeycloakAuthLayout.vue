<script setup lang="ts">
import keycloakLogo from '../../assets/keycloak-logo-text.svg';

withDefaults(
  defineProps<{
    title: string;
    centered?: boolean;
  }>(),
  {
    centered: false,
  },
);
</script>

<template>
  <div class="login-pf kc-auth-page">
    <div class="pf-v5-c-login">
      <div class="pf-v5-c-login__container">
        <header class="pf-v5-c-login__header">
          <div id="kc-header-wrapper">
            <img :src="keycloakLogo" alt="Keycloak" class="kc-logo-text" />
          </div>
        </header>

        <main class="pf-v5-c-login__main">
          <header class="pf-v5-c-login__main-header">
            <h1 class="pf-v5-c-title pf-m-3xl">{{ title }}</h1>
          </header>

          <div
            class="pf-v5-c-login__main-body"
            :class="{ 'pf-v5-c-login__main-body--center': centered }"
          >
            <slot />
          </div>

          <footer v-if="$slots.footer" class="pf-v5-c-login__main-footer">
            <div class="pf-v5-c-login__main-footer-band">
              <slot name="footer" />
            </div>
          </footer>
        </main>
      </div>
    </div>
  </div>
</template>

<style src="../../styles/keycloak-auth.css"></style>

<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';

withDefaults(
  defineProps<{
    title: string;
    welcomeLabel?: string;
    platformTitle?: string;
    centered?: boolean;
  }>(),
  {
    welcomeLabel: 'Welcome to:',
    platformTitle: 'TAAIB – vCPPS Platform',
    centered: false,
  },
);

onMounted(() => {
  document.documentElement.classList.add('login-pf', 'pf-v5-theme-dark');
  document.body.id = 'keycloak-bg';
});

onUnmounted(() => {
  document.documentElement.classList.remove('login-pf', 'pf-v5-theme-dark');
  if (document.body.id === 'keycloak-bg') {
    document.body.removeAttribute('id');
  }
});
</script>

<template>
  <div class="pf-v5-c-login">
    <div class="pf-v5-c-login__container">
      <header id="kc-header" class="pf-v5-c-login__header">
        <div id="kc-header-wrapper" class="pf-v5-c-brand kc-header-brand">
          <span class="kc-welcome">{{ welcomeLabel }}</span>
          <span class="kc-platform-title">{{ platformTitle }}</span>
        </div>
      </header>

      <main class="pf-v5-c-login__main">
        <div class="pf-v5-c-login__main-header">
          <h1 id="kc-page-title" class="pf-v5-c-title pf-m-3xl">{{ title }}</h1>
        </div>

        <div
          class="pf-v5-c-login__main-body"
          :class="{ 'kc-auth-main-body--center': centered }"
        >
          <slot />

          <div v-if="$slots.footer" class="pf-v5-c-login__main-footer">
            <div id="kc-info" class="pf-v5-c-login__main-footer-band pf-v5-c-form pf-v5-u-w-100">
              <div id="kc-info-wrapper" class="pf-v5-c-login__main-footer-band-item">
                <slot name="footer" />
              </div>
            </div>
          </div>
        </div>

        <div class="pf-v5-c-login__main-footer" />
      </main>
    </div>
  </div>
</template>

<style src="../../styles/keycloak-auth.css"></style>

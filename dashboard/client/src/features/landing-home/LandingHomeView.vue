<script setup lang="ts">
import { onMounted } from 'vue';
import { storeToRefs } from 'pinia';
import { useLandingStore } from './stores/landingStore';
import LandingRenderer from './components/LandingRenderer.vue';

const store = useLandingStore();
const { page, loading, error } = storeToRefs(store);
onMounted(() => store.load());
</script>

<template>
  <main class="taaib-landing-host" aria-label="TAAIB - vCPPS Platform home content">
    <div v-if="loading" class="taaib-loading">Loading platform home…</div>
    <div v-else-if="error" class="taaib-error">
      <strong>Home content is unavailable.</strong>
      <span>{{ error }}</span>
      <button type="button" @click="store.load()">Retry</button>
    </div>
    <LandingRenderer v-else-if="page" :page="page" />
  </main>
</template>

<template>
  <div class="cms-page-wrapper">
    <div v-if="loading" class="cms-state-panel">Loading governed content…</div>
    <div v-else-if="error" class="cms-state-panel cms-state-error">
      <strong>Unable to load this page.</strong>
      <span>{{ error }}</span>
      <button type="button" @click="reload">Retry</button>
    </div>
    <ContentLandingPage v-else-if="page && brand" :page="page" :brand="brand" />
  </div>
</template>

<script setup>
import { toRef } from 'vue';
import ContentLandingPage from '../components/ContentLandingPage.vue';
import { usePageContent } from '../composables/usePageContent.js';

const props = defineProps({
  slug: { type: String, required: true }
});

const { loading, error, page, brand, reload } = usePageContent(toRef(props, 'slug'));
</script>

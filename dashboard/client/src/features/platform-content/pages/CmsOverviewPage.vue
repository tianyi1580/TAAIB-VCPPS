<template>
  <div>
    <div v-if="loading" class="card cards text-gray-300">Loading governed content…</div>
    <div v-else-if="error" class="card cards border border-red-800 bg-red-900/20 text-red-200 space-y-3">
      <strong>Unable to load this page.</strong>
      <span class="block text-sm">{{ error }}</span>
      <button type="button" class="px-3 py-1 bg-gray-700 rounded text-sm hover:bg-gray-600" @click="reload">
        Retry
      </button>
    </div>
    <ContentLandingPage v-else-if="page && brand" :page="page" :brand="brand" />
  </div>
</template>

<script setup>
import { toRef } from 'vue';
import ContentLandingPage from '../components/ContentLandingPage.vue';
import { usePageContent } from '../composables/usePageContent.js';

const props = defineProps({
  slug: { type: String, required: true },
});

const { loading, error, page, brand, reload } = usePageContent(toRef(props, 'slug'));
</script>

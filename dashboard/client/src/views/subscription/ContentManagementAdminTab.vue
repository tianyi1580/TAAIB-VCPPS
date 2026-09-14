<script setup lang="ts">
import AdminContentManagerPage from '../../features/platform-content/pages/admin/AdminContentManagerPage.vue';

defineProps<{
  canWrite: boolean;
}>();
</script>

<template>
  <section>
    <p v-if="!canWrite" class="text-sm text-amber-300 mb-4">
      You have read-only access. A write administrator can edit, publish, and reset platform content drafts.
    </p>
    <AdminContentManagerPage />
  </section>
</template>

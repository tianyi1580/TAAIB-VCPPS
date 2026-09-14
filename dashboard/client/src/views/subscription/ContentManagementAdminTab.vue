<script setup lang="ts">
import { ref } from 'vue';
import AdminContentManagerPage from '../../features/platform-content/pages/admin/AdminContentManagerPage.vue';

defineProps<{
  canWrite: boolean;
}>();

const emit = defineEmits<{
  flash: [payload: { message: string; type?: 'ok' | 'err' }];
}>();

const contentManager = ref<{ load: () => Promise<void> } | null>(null);

defineExpose({ load: () => contentManager.value?.load() });
</script>

<template>
  <section class="min-w-0">
    <h2 class="font-semibold mb-2 text-[#ECBE41]">Content Management</h2>
    <p class="text-sm text-gray-400 mb-4">
      Edit Business Operating Layer, Smart Manufacturing, navigation labels, and Industry Explorer global copy.
      Draft changes stay private until you publish.
    </p>
    <p v-if="!canWrite" class="text-sm text-amber-300 mb-4">
      You have read-only access. A write administrator can edit, publish, and reset platform content drafts.
    </p>
    <AdminContentManagerPage
      ref="contentManager"
      :can-write="canWrite"
      @flash="(e) => emit('flash', e)"
    />
  </section>
</template>

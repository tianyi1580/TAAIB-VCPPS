<script setup lang="ts">
import { ref } from 'vue';
import AdminContentManagerPage from '../../features/platform-content/pages/admin/AdminContentManagerPage.vue';
import LandingAdminView from '../../features/landing-home/admin/LandingAdminView.vue';
import '../../features/landing-home/styles/admin.css';

defineProps<{
  canWrite: boolean;
}>();

const emit = defineEmits<{
  flash: [payload: { message: string; type?: 'ok' | 'err' }];
}>();

const mode = ref<'platform' | 'home'>('platform');
const contentManager = ref<{ load: () => Promise<void> } | null>(null);
const homeLandingAdmin = ref<{ load: () => Promise<void> } | null>(null);

async function load() {
  if (mode.value === 'platform') {
    await contentManager.value?.load();
  } else {
    await homeLandingAdmin.value?.load();
  }
}

defineExpose({ load });
</script>

<template>
  <section class="min-w-0">
    <h2 class="font-semibold mb-2 text-[#ECBE41]">Content Management</h2>
    <p class="text-sm text-gray-400 mb-4">
      Edit the Home landing page, Business Operating Layer, Smart Manufacturing, navigation labels, and Industry Explorer copy.
      Draft changes stay private until you publish.
    </p>
    <p v-if="!canWrite" class="text-sm text-amber-300 mb-4">
      You have read-only access. A write administrator can edit, publish, and reset content drafts.
    </p>

    <div class="flex flex-wrap gap-1 border-b border-gray-700 pb-3 mb-4">
      <button
        type="button"
        class="px-4 py-1.5 rounded text-sm font-medium"
        :class="mode === 'home' ? 'bg-[#ECBE41] text-black' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'"
        @click="mode = 'home'"
      >
        Home Landing
      </button>
      <button
        type="button"
        class="px-4 py-1.5 rounded text-sm font-medium"
        :class="mode === 'platform' ? 'bg-[#ECBE41] text-black' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'"
        @click="mode = 'platform'"
      >
        Platform Content
      </button>
    </div>

    <LandingAdminView
      v-if="mode === 'home'"
      ref="homeLandingAdmin"
      :can-write="canWrite"
      @flash="(event) => emit('flash', event)"
    />
    <AdminContentManagerPage
      v-else
      ref="contentManager"
      :can-write="canWrite"
      @flash="(event) => emit('flash', event)"
    />
  </section>
</template>

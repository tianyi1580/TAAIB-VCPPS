<template>
  <div
      v-if="mode !== 'hidden'"
      class="fixed inset-0 z-[200] flex items-center justify-center bg-black bg-opacity-70"
  >
    <div class="card-dark rounded-lg shadow-xl w-full max-w-md p-6 mx-4">
      <template v-if="mode === 'warning'">
        <h2 class="text-lg font-bold text-gray-100 mb-2">Are you still there?</h2>
        <p class="text-sm text-gray-300 mb-2">
          You have been inactive for a while. For security you will be signed out in
          <span class="font-semibold text-white">{{ countdownLabel }}</span>.
        </p>
        <p class="text-xs text-gray-400 mb-6">
          Nothing on this page will be lost — click below to carry on where you left off.
        </p>
        <div class="flex justify-end gap-3">
          <button
              type="button"
              class="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium disabled:opacity-60"
              :disabled="extending"
              @click="$emit('stay')"
          >
            {{ extending ? 'Keeping you signed in…' : 'Stay signed in' }}
          </button>
        </div>
      </template>

      <template v-else>
        <h2 class="text-lg font-bold text-gray-100 mb-2">Your session has ended</h2>
        <p class="text-sm text-gray-300 mb-2">
          {{ endedReasonText }}
        </p>
        <p class="text-xs text-gray-400 mb-6">
          Your work has been kept. Sign in again and you will come straight back to this page and
          continue from your last saved point.
        </p>
        <div class="flex justify-end gap-3">
          <button
              type="button"
              class="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium"
              @click="$emit('signin')"
          >
            Sign in again
          </button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { SessionEndReason } from '../auth/sessionKeepAlive';

const props = defineProps<{
  mode: 'hidden' | 'warning' | 'ended';
  secondsLeft: number;
  reason: SessionEndReason | null;
  extending: boolean;
}>();

defineEmits<{ (e: 'stay'): void; (e: 'signin'): void }>();

const countdownLabel = computed(() => {
  const total = Math.max(0, props.secondsLeft);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes <= 0) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  return `${minutes}:${String(seconds).padStart(2, '0')} minutes`;
});

const endedReasonText = computed(() =>
    props.reason === 'inactivity'
        ? 'You were signed out because the page was inactive for too long.'
        : 'We could not renew your login session.',
);
</script>

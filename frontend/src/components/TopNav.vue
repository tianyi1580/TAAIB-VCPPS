<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  activePage: string
  theme?: 'light' | 'dark'
  showGenAI?: boolean
  showRootCause?: boolean
  showReviewQueue?: boolean
  pendingReviewCount?: number
}>()

const emit = defineEmits<{
  'update:activePage': [page: string]
  openSettings: []
}>()

const tabs = computed(() => [
  'Overview',
  'Plant Hierarchy',
  'Five-Source Workbench',
  ...(props.showGenAI === false ? [] : ['GenAI Assistant']),
  ...(props.showReviewQueue === false ? [] : ['Review Queue']),
  ...(props.showRootCause === false ? [] : ['Root Cause Analysis']),
  'Optimization Studio',
])

function tabLabel(tab: string): string {
  if (tab === 'Review Queue' && (props.pendingReviewCount ?? 0) > 0) {
    return `Review Queue (${props.pendingReviewCount})`
  }
  return tab
}
</script>

<template>
  <div :class="[
    'px-5 md:px-7 py-2.5 border-b backdrop-blur supports-[backdrop-filter]:backdrop-blur',
    props.theme === 'dark'
      ? 'border-[#4a3d33] bg-[#2a2625]/94 supports-[backdrop-filter]:bg-[#2a2625]/90'
      : 'border-[#d7dee7] bg-white/90 supports-[backdrop-filter]:bg-white/86',
  ]">
    <div class="flex items-center justify-between gap-3">
      <div class="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          v-for="tab in tabs"
          :key="tab"
          type="button"
          :class="[
            'shrink-0 text-[13px] md:text-[14px] py-2 px-3.5 rounded-xl border transition-colors',
            activePage === tab
              ? (props.theme === 'dark'
                ? 'text-[#2a2625] font-semibold border-[#ff720d] bg-[#ff720d] shadow-[0_8px_18px_-12px_rgba(255,114,13,0.72)]'
                : 'text-[#2f251e] font-semibold border-[#ffb780] bg-[#fff4ea]')
              : (props.theme === 'dark'
                ? 'text-[#f1e5db] border-[#5b4d42] bg-[#302b29]/40 hover:text-[#fff3ea] hover:border-[#8f725e] hover:bg-[#3a3330]'
                : 'text-gray-600 border-[#d7dee7] bg-[#f8fafc] hover:text-[#2f251e] hover:border-[#c8d0d8] hover:bg-white'),
          ]"
          @click="emit('update:activePage', tab)"
        >
          {{ tabLabel(tab) }}
        </button>
      </div>
      <button
        type="button"
        :class="[
          'shrink-0 text-[13px] md:text-[14px] py-2 px-3.5 rounded-xl border transition-colors',
          activePage === 'Settings'
            ? (props.theme === 'dark'
              ? 'text-[#2a2625] font-semibold border-[#ff720d] bg-[#ff720d] shadow-[0_8px_18px_-12px_rgba(255,114,13,0.72)]'
              : 'text-[#2f251e] font-semibold border-[#ffb780] bg-[#fff4ea]')
            : (props.theme === 'dark'
              ? 'text-[#f1e5db] border-[#5b4d42] bg-[#302b29]/40 hover:text-[#fff3ea] hover:border-[#8f725e] hover:bg-[#3a3330]'
              : 'text-gray-600 border-[#d7dee7] bg-[#f8fafc] hover:text-[#2f251e] hover:border-[#c8d0d8] hover:bg-white'),
        ]"
        @click="emit('openSettings')"
      >
        Settings
      </button>
    </div>
  </div>
</template>

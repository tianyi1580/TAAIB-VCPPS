<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  subtitle?: string
  compact?: boolean
}>(), {
  subtitle: '',
  compact: false,
})

const imageClass = computed(() => (
  props.compact
    ? 'h-10 w-10 rounded-[0.72rem]'
    : 'h-12 w-12 rounded-[0.82rem]'
))

const titleClass = computed(() => (
  props.compact
    ? 'text-[14px] md:text-[15px] leading-tight'
    : 'text-[16px] md:text-[17px] leading-tight'
))
</script>

<template>
  <div class="flex items-center gap-3.5 min-w-0">
    <div class="shrink-0 overflow-hidden ring-1 ring-black/12 dark:ring-white/10 bg-[#f4f0eb] dark:bg-[#3a332f] shadow-[0_8px_20px_-14px_rgba(0,0,0,0.55)]" :class="imageClass">
      <img src="/logo.png" alt="Tiemac logo" class="h-full w-full object-contain scale-[1.12]" loading="eager">
    </div>
    <div class="min-w-0">
      <div class="font-semibold tracking-[0.02em] text-amber-50 truncate" :class="titleClass">TAAIB - vCPPS Platform Intelligence Hub</div>
      <div v-if="subtitle" class="text-[11px] md:text-[12px] text-amber-100/76 mt-0.5 truncate">{{ subtitle }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
const props = withDefaults(defineProps<{ values: number[]; label: string; height?: number }>(), { height: 96 })
const points = computed(() => {
  const vals = props.values; if (!vals.length) return ''
  const lo = Math.min(...vals) - 1, hi = Math.max(...vals) + 1, denom = Math.max(1, hi - lo)
  return vals.map((v, i) => `${14 + (i * 492) / Math.max(1, vals.length - 1)},${props.height - 14 - ((v - lo) / denom) * (props.height - 28)}`).join(' ')
})
</script>
<template>
  <svg class="sparkline" viewBox="0 0 520 96" preserveAspectRatio="none" role="img" :aria-label="label">
    <line x1="0" y1="24" x2="520" y2="24" class="spark-grid"/>
    <line x1="0" y1="72" x2="520" y2="72" class="spark-grid"/>
    <polyline v-if="points" :points="points" class="spark-path"/>
  </svg>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  label: string
  tone?: 'positive' | 'info' | 'warning' | 'danger' | 'muted'
  dot?: boolean
}>(), { tone: 'muted', dot: false })
</script>

<template>
  <span class="status-pill" :class="`tone-${tone}`">
    <span v-if="dot" class="status-pill__dot" />
    {{ label }}
  </span>
</template>

<style scoped>
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 22px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid currentColor;
  font: 800 10px/1 var(--wb-font, Inter, system-ui, sans-serif);
  letter-spacing: .045em;
  white-space: nowrap;
}
.status-pill__dot { width: 6px; height: 6px; border-radius: 999px; background: currentColor; box-shadow: 0 0 8px currentColor; }
.tone-positive { color: #4cf0a5; background: rgba(76,240,165,.09); }
.tone-info { color: #4fd5ff; background: rgba(79,213,255,.09); }
.tone-warning { color: #ffd260; background: rgba(255,210,96,.09); }
.tone-danger { color: #ff7585; background: rgba(255,117,133,.09); }
.tone-muted { color: #9ab0c5; background: rgba(154,176,197,.06); }
</style>

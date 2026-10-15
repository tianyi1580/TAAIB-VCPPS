<script setup lang="ts">
import type { WorkbenchMode } from '../types'

const model = defineModel<WorkbenchMode>({ required: true })
const tabs: Array<{ value: WorkbenchMode; label: string; description: string }> = [
  { value: 'operator', label: 'Operator Transparency', description: 'Why these sources?' },
  { value: 'developer', label: 'Developer Trace', description: 'Calls, payloads and gaps' },
  { value: 'admin', label: 'Admin Governance', description: 'Readiness and policy' },
  { value: 'evidence', label: 'Evidence Export', description: 'Replayable audit record' }
]
</script>

<template>
  <nav class="mode-tabs" aria-label="Workbench view mode">
    <button
      v-for="tab in tabs"
      :key="tab.value"
      type="button"
      class="mode-tab"
      :class="{ 'mode-tab--active': model === tab.value }"
      :aria-pressed="model === tab.value"
      :title="tab.description"
      @click="model = tab.value"
    >
      <span class="mode-tab__indicator" />
      <span>{{ tab.label }}</span>
    </button>
  </nav>
</template>

<style scoped>
.mode-tabs { display: inline-flex; align-items: center; gap: 6px; padding: 4px; border: 1px solid var(--wb-border); border-radius: 12px; background: rgba(3, 16, 28, .66); }
.mode-tab { display: inline-flex; align-items: center; gap: 7px; border: 0; border-radius: 8px; padding: 8px 11px; background: transparent; color: var(--wb-text-muted); font: 700 10px/1 var(--wb-font); cursor: pointer; transition: .15s ease; }
.mode-tab:hover { color: var(--wb-text); background: rgba(81, 198, 238, .06); }
.mode-tab--active { color: #e8faff; background: rgba(31, 177, 230, .14); box-shadow: inset 0 0 0 1px rgba(66, 213, 255, .35); }
.mode-tab__indicator { width: 6px; height: 6px; border-radius: 50%; background: #607a8e; }
.mode-tab--active .mode-tab__indicator { background: var(--wb-cyan); box-shadow: 0 0 10px var(--wb-cyan); }
@media (max-width: 980px) { .mode-tabs { width: 100%; overflow-x: auto; } .mode-tab { flex: 0 0 auto; } }
</style>

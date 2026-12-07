<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ContextSpine, SourceAvailability, SourceCode, SourceTestResponse } from '../types'
import { SOURCE_ORDER, SOURCE_PRESENTATION } from '../utils/sourcePresentation'
import { formatDuration } from '../utils/format'
import PanelShell from './PanelShell.vue'
import SourceGlyph from './SourceGlyph.vue'
import StatusPill from './StatusPill.vue'

const props = defineProps<{ availability: SourceAvailability[]; context: ContextSpine; disabled?: boolean }>()
const emit = defineEmits<{ (e: 'test', payload: { source: SourceCode; capability?: string }): void }>()
const selectedCapability = ref<Record<SourceCode, string>>({ A:'', T:'', D:'', R:'', E:'' })
const results = defineModel<Partial<Record<SourceCode, SourceTestResponse>>>('results', { default: () => ({}) })

function forSource(source: SourceCode) { return props.availability.find(x => x.source === source) }
const readyCount = computed(() => props.availability.filter(x => x.available && x.configured).length)
</script>

<template>
  <PanelShell title="Source Readiness" subtitle="Controlled read-only readiness tests within the selected vCPPS context.">
    <template #actions><StatusPill :label="`${readyCount}/5 READY`" :tone="readyCount === 5 ? 'positive' : readyCount ? 'warning' : 'danger'" /></template>
    <div class="readiness-list">
      <article v-for="source in SOURCE_ORDER" :key="source" class="readiness-row" :style="{ '--accent': SOURCE_PRESENTATION[source].accent }">
        <SourceGlyph :source="source" :size="32" />
        <div class="identity"><strong>{{ SOURCE_PRESENTATION[source].name }}</strong><span>{{ forSource(source)?.health_message ?? 'Not checked' }}</span></div>
        <StatusPill :label="forSource(source)?.available ? 'AVAILABLE' : 'UNAVAILABLE'" :tone="forSource(source)?.available ? 'positive' : 'danger'" />
        <select v-model="selectedCapability[source]" :disabled="disabled || !(forSource(source)?.capabilities.length)">
          <option value="">Readiness only</option>
          <option v-for="cap in forSource(source)?.capabilities ?? []" :key="cap" :value="cap">{{ cap }}</option>
        </select>
        <button type="button" :disabled="disabled || !context.tenant_id || !context.vcpps_id" @click="emit('test', { source, capability: selectedCapability[source] || undefined })">Test</button>
        <div v-if="results[source]" class="test-result">
          <span>{{ results[source]?.trace?.status ?? 'readiness' }}</span>
          <span>{{ formatDuration(results[source]?.trace?.latency_ms ?? results[source]?.availability.latency_ms) }}</span>
        </div>
      </article>
    </div>
  </PanelShell>
</template>

<style scoped>
.readiness-list { display:grid; gap:7px; }
.readiness-row { display:grid; grid-template-columns:auto minmax(120px,1.2fr) auto minmax(145px,1fr) auto minmax(80px,.6fr); gap:8px; align-items:center; padding:8px 9px; border:1px solid color-mix(in srgb,var(--accent) 17%,rgba(111,154,187,.12)); border-radius:9px; background:color-mix(in srgb,var(--accent) 2%,rgba(3,17,29,.42)); }
.identity { min-width:0; display:grid; gap:2px; }
.identity strong { color:#d7e5ed; font-size:9px; }
.identity span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#6e8799; font-size:7px; }
select { height:29px; min-width:0; border:1px solid rgba(111,154,187,.2); border-radius:7px; padding:0 7px; background:#071d2f; color:#9cb0bd; font:650 8px/1 var(--wb-font); }
button { height:29px; border:1px solid color-mix(in srgb,var(--accent) 36%,transparent); border-radius:7px; padding:0 10px; background:color-mix(in srgb,var(--accent) 8%,transparent); color:var(--accent); font:800 8px/1 var(--wb-font); cursor:pointer; }
button:disabled { opacity:.36; cursor:not-allowed; }
.test-result { display:flex; justify-content:space-between; gap:5px; color:#718da1; font-size:7px; }
@media(max-width:860px){ .readiness-row{grid-template-columns:auto 1fr auto}.readiness-row select,.readiness-row button,.test-result{grid-column:2 / -1} }
</style>

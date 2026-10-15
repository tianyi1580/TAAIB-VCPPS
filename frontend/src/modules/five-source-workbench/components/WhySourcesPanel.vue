<script setup lang="ts">
import { computed } from 'vue'
import type { SourceDecision } from '../types'
import { SOURCE_PRESENTATION } from '../utils/sourcePresentation'
import PanelShell from './PanelShell.vue'
import StatusPill from './StatusPill.vue'

const props = defineProps<{ decisions: SourceDecision[] }>()
const selected = computed(() => props.decisions.filter(x => x.selected))
const skipped = computed(() => props.decisions.filter(x => !x.selected))
</script>

<template>
  <PanelShell title="Why these sources?" subtitle="Structured Director rationale — never hidden chain-of-thought.">
    <div v-if="!decisions.length" class="empty-copy">Preview or execute a question to populate the Director's source decision record.</div>
    <template v-else>
      <div class="group-heading group-heading--used"><span>✓</span> Selected / Used ({{ selected.length }})</div>
      <div class="rationale-list">
        <article v-for="item in selected" :key="item.source" class="rationale-item" :style="{ '--accent': SOURCE_PRESENTATION[item.source].accent }">
          <span class="source-dot">{{ item.source }}</span>
          <div><strong>{{ SOURCE_PRESENTATION[item.source].name }}</strong><p>{{ item.rationale }}</p><code>{{ item.reason_code }}</code></div>
          <StatusPill :label="item.contributed ? 'USED' : item.state.toUpperCase()" :tone="item.contributed ? 'positive' : 'info'" />
        </article>
      </div>
      <div class="group-heading group-heading--skipped"><span>○</span> Skipped / Not used ({{ skipped.length }})</div>
      <div class="rationale-list">
        <article v-for="item in skipped" :key="item.source" class="rationale-item rationale-item--skipped" :style="{ '--accent': SOURCE_PRESENTATION[item.source].accent }">
          <span class="source-dot">{{ item.source }}</span>
          <div><strong>{{ SOURCE_PRESENTATION[item.source].name }}</strong><p>{{ item.rationale }}</p><code>{{ item.reason_code }}</code></div>
          <StatusPill label="SKIPPED" tone="muted" />
        </article>
      </div>
    </template>
  </PanelShell>
</template>

<style scoped>
.empty-copy { padding:14px 4px; color:#718a9d; font-size:10px; line-height:1.5; }
.group-heading { display:flex; align-items:center; gap:7px; padding:7px 9px; border-radius:7px; font-size:9px; font-weight:850; letter-spacing:.03em; }
.group-heading--used { color:#7ff1bd; background:rgba(55,211,153,.09); }
.group-heading--skipped { margin-top:12px; color:#b2c0cc; background:rgba(133,154,171,.07); }
.rationale-list { display:grid; gap:5px; margin-top:7px; }
.rationale-item { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:8px; align-items:start; padding:7px 4px; border-bottom:1px solid rgba(111,154,187,.09); }
.rationale-item:last-child { border-bottom:0; }
.source-dot { display:grid; place-items:center; width:20px; height:20px; border-radius:6px; background:color-mix(in srgb,var(--accent) 14%,transparent); border:1px solid color-mix(in srgb,var(--accent) 35%,transparent); color:var(--accent); font-size:8px; font-weight:900; }
strong { display:block; color:#d7e6ef; font-size:9px; }
p { margin:2px 0; color:#859bad; font-size:8px; line-height:1.35; }
code { color:#5f8198; font:650 7px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace; }
.rationale-item--skipped { opacity:.77; }
</style>

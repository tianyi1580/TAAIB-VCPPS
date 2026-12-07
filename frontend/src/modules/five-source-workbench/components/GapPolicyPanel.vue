<script setup lang="ts">
import type { GapRecord, PolicyDecision } from '../types'
import { SOURCE_PRESENTATION } from '../utils/sourcePresentation'
import PanelShell from './PanelShell.vue'
import StatusPill from './StatusPill.vue'

defineProps<{ gaps: GapRecord[]; policyDecisions: PolicyDecision[] }>()
</script>

<template>
  <PanelShell title="Policy + Gaps" subtitle="Trust comes from surfacing missing or blocked evidence, not hiding it.">
    <div class="section-title">Gaps</div>
    <div v-if="!gaps.length" class="good-state">✓ No explicit evidence gaps recorded.</div>
    <div v-else class="event-list">
      <article v-for="gap in gaps" :key="`${gap.source}-${gap.code}-${gap.message}`" class="event" :class="`severity-${gap.severity}`">
        <span v-if="gap.source" class="source" :style="{ '--accent': SOURCE_PRESENTATION[gap.source].accent }">{{ gap.source }}</span>
        <div><strong>{{ gap.code }}</strong><p>{{ gap.message }}</p></div>
        <StatusPill :label="gap.required ? 'REQUIRED' : gap.severity.toUpperCase()" :tone="gap.required ? 'danger' : gap.severity === 'warning' ? 'warning' : 'muted'" />
      </article>
    </div>
    <div class="section-title section-title--policy">Policy decisions</div>
    <div v-if="!policyDecisions.length" class="empty-state">No policy decision records yet.</div>
    <div v-else class="event-list">
      <article v-for="item in policyDecisions" :key="item.policy_id" class="event">
        <span v-if="item.source" class="source" :style="{ '--accent': SOURCE_PRESENTATION[item.source].accent }">{{ item.source }}</span>
        <div><strong>{{ item.reason_code }}</strong><p>{{ item.message }}</p><code v-if="item.redacted_fields.length">redacted: {{ item.redacted_fields.join(', ') }}</code></div>
        <StatusPill :label="item.result.toUpperCase()" :tone="item.result === 'allowed' ? 'positive' : item.result === 'redacted' ? 'warning' : item.result === 'blocked' ? 'danger' : 'muted'" />
      </article>
    </div>
  </PanelShell>
</template>

<style scoped>
.section-title { margin-bottom:6px; color:#7d97aa; font-size:7px; font-weight:850; letter-spacing:.09em; text-transform:uppercase; }
.section-title--policy { margin-top:13px; padding-top:10px; border-top:1px solid rgba(111,154,187,.1); }
.good-state { padding:8px 9px; border:1px solid rgba(55,211,153,.14); border-radius:7px; background:rgba(55,211,153,.05); color:#86c9ad; font-size:8px; }
.empty-state { color:#6f889b; font-size:8px; }
.event-list { display:grid; gap:5px; }
.event { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:7px; align-items:start; padding:7px 0; border-bottom:1px solid rgba(111,154,187,.08); }
.event:last-child { border-bottom:0; }
.source { display:grid; place-items:center; width:19px; height:19px; border-radius:5px; color:var(--accent); border:1px solid color-mix(in srgb,var(--accent) 32%,transparent); background:color-mix(in srgb,var(--accent) 8%,transparent); font-size:8px; font-weight:900; }
strong { color:#cbdbe4; font-size:8px; }
p { margin:2px 0; color:#758e9f; font-size:8px; line-height:1.35; }
code { color:#bd8a91; font:650 7px/1.25 ui-monospace,SFMono-Regular,Menlo,monospace; }
</style>

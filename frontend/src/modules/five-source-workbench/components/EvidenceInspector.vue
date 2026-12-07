<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DocumentUrlBuilder, EvidenceEnvelope, SourceCode } from '../types'
import { formatAge, formatDateTime, formatPercent, stringifySafe } from '../utils/format'
import { SOURCE_PRESENTATION } from '../utils/sourcePresentation'
import PanelShell from './PanelShell.vue'
import SourceGlyph from './SourceGlyph.vue'
import StatusPill from './StatusPill.vue'

const props = defineProps<{ evidence: EvidenceEnvelope[]; selectedSource?: SourceCode | null; documentUrl?: DocumentUrlBuilder }>()
const emit = defineEmits<{ (e: 'clear-source-filter'): void }>()
const expanded = ref<string | null>(null)
const query = ref('')

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return props.evidence.filter(item => {
    if (props.selectedSource && item.source !== props.selectedSource) return false
    if (!q) return true
    return [item.summary, item.source_ref, item.capability, item.approval_status, ...item.gaps].filter(Boolean).join(' ').toLowerCase().includes(q)
  })
})

// Only document (R) citations open a file; the link carries the vCPPS the evidence was recorded for.
function citationUrl(item: EvidenceEnvelope, citation: EvidenceEnvelope['citations'][number]): string | null {
  if (item.source !== 'R') return null
  return props.documentUrl?.(citation.source_ref, item.context.vcpps_id, citation.page) ?? null
}

const redactionCount = computed(() => props.evidence.filter(x => x.policy_result === 'redacted' || x.redaction_state).length)
</script>

<template>
  <PanelShell title="Evidence Inspector" subtitle="Normalized evidence records with provenance, citations, freshness and policy state.">
    <template #actions>
      <span class="counter">{{ filtered.length }} / {{ evidence.length }} items</span>
      <StatusPill :label="`${redactionCount} REDACTIONS`" :tone="redactionCount ? 'warning' : 'muted'" />
    </template>
    <div class="evidence-toolbar">
      <input v-model="query" type="search" placeholder="Filter evidence…" aria-label="Filter evidence" />
      <button v-if="selectedSource" type="button" :aria-label="`Clear the source ${selectedSource} filter`" @click="emit('clear-source-filter')">Source {{ selectedSource }} ×</button>
    </div>
    <div v-if="!evidence.length" class="empty-state">No evidence has been returned yet.</div>
    <div v-else-if="!filtered.length" class="empty-state">No evidence matches the current filter.</div>
    <div v-else class="evidence-list">
      <article
        v-for="item in filtered"
        :key="item.evidence_id"
        class="evidence-card"
        :style="{ '--accent': SOURCE_PRESENTATION[item.source].accent }"
      >
        <button type="button" class="evidence-card__summary" :aria-expanded="expanded === item.evidence_id" :aria-controls="`evidence-details-${item.evidence_id}`" @click="expanded = expanded === item.evidence_id ? null : item.evidence_id">
          <SourceGlyph :source="item.source" :size="34" />
          <div class="evidence-card__copy">
            <div class="evidence-card__titleline">
              <strong>{{ SOURCE_PRESENTATION[item.source].name }}</strong>
              <code>{{ item.capability }}</code>
              <StatusPill :label="item.policy_result.toUpperCase()" :tone="item.policy_result === 'allowed' ? 'positive' : item.policy_result === 'redacted' ? 'warning' : item.policy_result === 'blocked' ? 'danger' : 'muted'" />
            </div>
            <p>{{ item.summary }}</p>
            <div class="evidence-card__meta">
              <span>{{ item.source_ref }}</span>
              <span>{{ formatAge(item.data_age_seconds) }}</span>
              <span v-if="item.confidence != null">Confidence {{ formatPercent(item.confidence) }}</span>
              <span v-if="item.approval_status">{{ item.approval_status }}</span>
            </div>
          </div>
          <span class="chevron" aria-hidden="true">{{ expanded === item.evidence_id ? '⌃' : '⌄' }}</span>
        </button>
        <div v-if="expanded === item.evidence_id" :id="`evidence-details-${item.evidence_id}`" class="evidence-card__details">
          <dl>
            <div><dt>Evidence ID</dt><dd><code>{{ item.evidence_id }}</code></dd></div>
            <div><dt>Observed</dt><dd>{{ formatDateTime(item.observed_at) }}</dd></div>
            <div><dt>Freshness</dt><dd>{{ item.freshness_class }}</dd></div>
            <div><dt>Contributed</dt><dd>{{ item.contributed ? 'Yes' : 'No' }}</dd></div>
          </dl>
          <div v-if="item.citations.length" class="citations"><b>Citations</b><span v-for="c in item.citations" :key="`${c.source_ref}-${c.page ?? 0}`">{{ c.label }} · {{ c.source_ref }}<template v-if="c.page"> · p.{{ c.page }}</template><a v-if="citationUrl(item, c)" :href="citationUrl(item, c)!" target="_blank" rel="noopener noreferrer">{{ c.page ? `Open page ${c.page}` : 'Open PDF' }}</a></span></div>
          <div v-if="item.gaps.length" class="gaps"><b>Evidence gaps</b><span v-for="g in item.gaps" :key="g">{{ g }}</span></div>
          <details><summary>Normalized structured data</summary><pre tabindex="0" aria-label="Normalized structured data">{{ stringifySafe(item.structured_data) }}</pre></details>
        </div>
      </article>
    </div>
  </PanelShell>
</template>

<style scoped>
.counter { color:#748da1; font-size:8px; }
.evidence-toolbar { display:flex; gap:7px; margin-bottom:10px; }
.evidence-toolbar input { flex:1; min-width:0; height:30px; border:1px solid rgba(111,154,187,.22); border-radius:7px; padding:0 9px; background:rgba(3,17,30,.68); color:var(--wb-text); font:600 9px/1 var(--wb-font); }
.evidence-toolbar button { border:1px solid rgba(64,208,249,.24); border-radius:7px; padding:0 9px; background:rgba(64,208,249,.07); color:#9edff2; font:700 8px/1 var(--wb-font); cursor:pointer; }
.empty-state { padding:24px 8px; color:#70889a; text-align:center; font-size:10px; }
.evidence-list { display:grid; gap:8px; max-height:480px; overflow:auto; padding-right:2px; }
.evidence-card { border:1px solid color-mix(in srgb,var(--accent) 24%,#1b4056); border-radius:10px; background:linear-gradient(155deg,color-mix(in srgb,var(--accent) 4%,rgba(11,31,47,.96)),rgba(5,21,35,.97)); overflow:hidden; }
.evidence-card__summary { width:100%; display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:9px; align-items:start; border:0; padding:10px; text-align:left; background:transparent; color:inherit; cursor:pointer; }
.evidence-card__copy { min-width:0; }
.evidence-card__titleline { display:flex; align-items:center; gap:7px; min-width:0; }
.evidence-card__titleline strong { color:#dceaf2; font-size:9px; }
.evidence-card__titleline code { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--accent); font:700 7px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace; }
.evidence-card__titleline :deep(.status-pill) { margin-left:auto; }
p { margin:5px 0; color:#9fb2bf; font-size:9px; line-height:1.35; }
.evidence-card__meta { display:flex; gap:9px; flex-wrap:wrap; color:#688196; font-size:7px; }
.chevron { color:#7892a5; font-size:12px; }
.evidence-card__details { padding:0 10px 11px 53px; border-top:1px solid rgba(111,154,187,.1); }
dl { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:5px 12px; margin:9px 0; }
dl div { display:grid; grid-template-columns:70px minmax(0,1fr); gap:8px; }
dt { color:#658094; font-size:7px; text-transform:uppercase; letter-spacing:.06em; }
dd { margin:0; color:#b5c7d2; font-size:8px; overflow:hidden; text-overflow:ellipsis; }
code { font:650 7px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace; }
.citations,.gaps { display:grid; gap:4px; margin:8px 0; color:#879dac; font-size:8px; }
.citations b,.gaps b { color:#c2d2dc; font-size:8px; }
.citations a { margin-left:7px; color:#6fd6f5; font-weight:700; text-decoration:none; }
.citations a:hover { text-decoration:underline; }
.gaps span { color:#ffcf72; }
details { margin-top:8px; }
summary { color:#7ca7be; font-size:8px; cursor:pointer; }
pre { max-height:220px; overflow:auto; margin:7px 0 0; padding:8px; border-radius:7px; background:rgba(1,11,20,.6); color:#92afc0; font:7px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace; white-space:pre-wrap; word-break:break-word; }
</style>

<script setup lang="ts">
import { computed } from 'vue'
import type { AnswerRecord, DocumentUrlBuilder, EvidenceEnvelope, GapRecord, WorkbenchResult } from '../types'
import { SOURCE_PRESENTATION } from '../utils/sourcePresentation'
import PanelShell from './PanelShell.vue'
import StatusPill from './StatusPill.vue'

const props = defineProps<{ result?: WorkbenchResult | null; documentUrl?: DocumentUrlBuilder }>()
const answer = computed<AnswerRecord | undefined>(() => props.result?.answer)
const cited = computed<EvidenceEnvelope[]>(() => {
  if (!props.result?.answer) return []
  const ids = new Set(props.result.answer.cited_evidence_ids)
  return props.result.evidence.filter(x => ids.has(x.evidence_id))
})
// A cited document opens at the first cited page.
function citedUrl(item: EvidenceEnvelope): string | null {
  if (item.source !== 'R') return null
  const citation = item.citations[0]
  return props.documentUrl?.(citation?.source_ref ?? item.source_ref, item.context.vcpps_id, citation?.page) ?? null
}
function citedPage(item: EvidenceEnvelope): number | undefined {
  return item.source === 'R' ? item.citations[0]?.page : undefined
}
const outcomeLabels: Record<string, string> = { answered: 'Cited answer', extractive: 'Source passages · generated answer unavailable', clarification: 'Document choice needed', no_evidence: 'No answer released' }
const requiredGaps = computed<GapRecord[]>(() => props.result?.gaps.filter(x => x.required) ?? [])
</script>

<template>
  <PanelShell title="Answer + Evidence" subtitle="Grounded output released after source, policy and evidence checks.">
    <template #actions>
      <StatusPill v-if="result" :label="result.sufficiency.toUpperCase()" :tone="result.sufficiency === 'sufficient' ? 'positive' : result.sufficiency === 'partial' ? 'warning' : result.sufficiency === 'insufficient' ? 'danger' : 'muted'" dot />
    </template>
    <div v-if="!result" class="empty-state">Execute a question to view the grounded answer and cited evidence.</div>
    <template v-else>
      <p v-if="answer?.outcome" class="notice notice--info">{{ outcomeLabels[answer.outcome] ?? answer.outcome }}</p>
      <div v-if="answer" class="answer-copy">{{ answer.text }}</div>
      <div v-else class="answer-copy answer-copy--partial">No final answer was released for this transaction. Inspect gaps, policy decisions and source trace.</div>
      <div v-if="answer?.uncertainty" class="notice notice--warning"><b>Uncertainty</b><span>{{ answer.uncertainty }}</span></div>
      <div v-if="answer?.safe_next_step" class="notice notice--info"><b>Safe next step</b><span>{{ answer.safe_next_step }}</span></div>
      <div v-if="requiredGaps.length" class="gap-list">
        <b>Required evidence gaps</b>
        <span v-for="gap in requiredGaps" :key="`${gap.source}-${gap.code}`">{{ gap.source ? `${gap.source} · ` : '' }}{{ gap.message }}</span>
      </div>
      <div v-if="cited.length" class="citation-strip">
        <span class="citation-strip__label">Cited evidence</span>
        <component
          :is="citedUrl(item) ? 'a' : 'span'"
          v-for="item in cited"
          :key="item.evidence_id"
          class="citation-chip"
          :style="{ '--accent': SOURCE_PRESENTATION[item.source].accent }"
          v-bind="citedUrl(item) ? { href: citedUrl(item), target: '_blank', rel: 'noopener noreferrer', title: 'Open the document at the cited page' } : {}"
        >
          <b>{{ item.source }}</b>{{ item.source_ref }}<template v-if="citedPage(item)"> · p.{{ citedPage(item) }}</template>
        </component>
      </div>
    </template>
  </PanelShell>
</template>

<style scoped>
.empty-state { padding:22px 6px; color:#718a9d; text-align:center; font-size:10px; }
.answer-copy { padding:13px 14px; border:1px solid rgba(76,224,172,.18); border-radius:9px; background:rgba(32,117,92,.07); color:#d4e6ed; font-size:10px; line-height:1.62; white-space:pre-wrap; }
.answer-copy--partial { border-color:rgba(255,195,78,.2); background:rgba(255,195,78,.055); color:#c7b989; }
.notice { display:grid; gap:3px; margin-top:8px; padding:8px 10px; border-radius:8px; font-size:8px; line-height:1.4; }
.notice b { font-size:8px; }
.notice--warning { color:#e7c879; background:rgba(255,196,74,.07); border:1px solid rgba(255,196,74,.16); }
.notice--info { color:#9fdaec; background:rgba(62,211,255,.055); border:1px solid rgba(62,211,255,.14); }
.gap-list { display:grid; gap:4px; margin-top:9px; padding:9px 10px; border-radius:8px; background:rgba(255,105,122,.055); border:1px solid rgba(255,105,122,.13); color:#e199a4; font-size:8px; }
.gap-list b { color:#f1b6be; }
.citation-strip { display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-top:10px; }
.citation-strip__label { color:#647f93; font-size:7px; font-weight:800; letter-spacing:.06em; text-transform:uppercase; }
.citation-chip { display:inline-flex; align-items:center; gap:5px; max-width:260px; padding:5px 7px; border:1px solid color-mix(in srgb,var(--accent) 24%,transparent); border-radius:7px; color:#8099aa; background:color-mix(in srgb,var(--accent) 5%,transparent); font-size:7px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.citation-chip b { color:var(--accent); }
a.citation-chip { text-decoration:none; cursor:pointer; }
a.citation-chip:hover { color:#d7f5fb; border-color:var(--accent); }
</style>

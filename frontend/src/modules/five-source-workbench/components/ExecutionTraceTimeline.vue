<script setup lang="ts">
import type { SourceTrace } from '../types'
import { formatAge, formatDateTime, formatDuration } from '../utils/format'
import { SOURCE_PRESENTATION } from '../utils/sourcePresentation'
import PanelShell from './PanelShell.vue'
import StatusPill from './StatusPill.vue'

defineProps<{ traces: SourceTrace[]; correlationId?: string }>()

function traceTone(status: string): 'positive' | 'info' | 'warning' | 'danger' | 'muted' {
  const s = status.toLowerCase()
  if (['success', 'completed', 'returned', 'used'].some(x => s.includes(x))) return 'positive'
  if (['blocked', 'failed', 'error', 'unavailable'].some(x => s.includes(x))) return 'danger'
  if (['partial', 'warning', 'no_data'].some(x => s.includes(x))) return 'warning'
  if (['invoked', 'running', 'selected'].some(x => s.includes(x))) return 'info'
  return 'muted'
}
</script>

<template>
  <PanelShell title="Execution Trace" subtitle="Source invocations, latency, freshness and safe diagnostic status." flush>
    <template #actions>
      <span class="trace-meta">{{ traces.length }} events</span>
      <code v-if="correlationId">{{ correlationId.slice(0, 13) }}…</code>
    </template>
    <div v-if="!traces.length" class="empty-state">Execution trace appears after a query is executed.</div>
    <div v-else class="trace-table-wrap">
      <table class="trace-table">
        <thead><tr><th>Step</th><th>Source / Action</th><th>Capability</th><th>Latency</th><th>Freshness</th><th>Status</th></tr></thead>
        <tbody>
          <tr v-for="(trace, index) in traces" :key="trace.trace_id" :title="`${formatDateTime(trace.started_at)} • ${trace.endpoint_or_tool ?? 'internal'}`">
            <td><span class="step">{{ index + 1 }}</span></td>
            <td>
              <span class="source-badge" :style="{ '--accent': SOURCE_PRESENTATION[trace.source].accent }">{{ trace.source }}</span>
              <span class="action">{{ trace.action }}</span>
              <span v-if="trace.safe_message" class="message">{{ trace.safe_message }}</span>
            </td>
            <td><code>{{ trace.capability ?? '—' }}</code></td>
            <td>{{ formatDuration(trace.latency_ms) }}</td>
            <td>{{ formatAge(trace.freshness_seconds) }}</td>
            <td><StatusPill :label="trace.status.toUpperCase()" :tone="traceTone(trace.status)" /></td>
          </tr>
        </tbody>
      </table>
    </div>
  </PanelShell>
</template>

<style scoped>
.trace-meta { color:#7892a4; font-size:8px; }
code { color:#6d8ba0; font:650 8px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace; }
.empty-state { padding:24px 18px; color:#71899c; font-size:10px; text-align:center; }
.trace-table-wrap { overflow:auto; }
.trace-table { width:100%; min-width:690px; border-collapse:collapse; table-layout:fixed; }
th { padding:8px 10px; color:#6f8ca1; background:rgba(4,20,33,.54); border-bottom:1px solid rgba(111,154,187,.14); text-align:left; font-size:7px; font-weight:850; letter-spacing:.08em; text-transform:uppercase; }
th:nth-child(1){width:52px} th:nth-child(3){width:140px} th:nth-child(4){width:78px} th:nth-child(5){width:92px} th:nth-child(6){width:104px}
td { padding:8px 10px; color:#aabdc9; border-bottom:1px solid rgba(111,154,187,.08); font-size:8px; vertical-align:middle; }
tbody tr:hover { background:rgba(48,142,183,.05); }
.step { display:grid; place-items:center; width:22px; height:22px; border-radius:50%; background:rgba(48,166,208,.13); color:#8ddfff; border:1px solid rgba(65,211,255,.2); font-weight:850; }
.source-badge { display:inline-grid; place-items:center; width:18px; height:18px; margin-right:7px; border-radius:5px; color:var(--accent); border:1px solid color-mix(in srgb,var(--accent) 36%,transparent); background:color-mix(in srgb,var(--accent) 10%,transparent); font-weight:900; }
.action { color:#cfdee7; font-weight:700; }
.message { display:block; margin-top:2px; margin-left:26px; color:#668096; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
</style>

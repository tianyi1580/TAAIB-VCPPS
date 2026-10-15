<script setup lang="ts">
import type { SourceDecision } from '../types'
import { humanize } from '../utils/format'
import { SOURCE_PRESENTATION } from '../utils/sourcePresentation'
import PanelShell from './PanelShell.vue'
import StatusPill from './StatusPill.vue'

defineProps<{ decisions: SourceDecision[] }>()
</script>

<template>
  <PanelShell title="Source Selection Decision Record" subtitle="The auditable machine-readable record behind source selection." flush>
    <div v-if="!decisions.length" class="empty-state">No source plan is available.</div>
    <div v-else class="table-wrap">
      <table>
        <thead><tr><th>Source</th><th>Eligibility</th><th>Selected</th><th>ReasonCode</th><th>PolicyResult</th><th>Freshness</th><th>Capability</th><th>Contributed</th></tr></thead>
        <tbody>
          <tr v-for="item in decisions" :key="item.source">
            <td><span class="source" :style="{ '--accent': SOURCE_PRESENTATION[item.source].accent }"><b>{{ item.source }}</b>{{ SOURCE_PRESENTATION[item.source].shortName }}</span></td>
            <td>{{ humanize(item.eligible) }}</td>
            <td><StatusPill :label="item.selected ? 'YES' : 'NO'" :tone="item.selected ? 'info' : 'muted'" /></td>
            <td><code>{{ item.reason_code }}</code></td>
            <td><StatusPill :label="item.policy_result.toUpperCase()" :tone="item.policy_result === 'allowed' ? 'positive' : item.policy_result === 'redacted' ? 'warning' : item.policy_result === 'blocked' ? 'danger' : 'muted'" /></td>
            <td>{{ humanize(item.freshness_requirement) }}</td>
            <td><code>{{ item.capability ?? '—' }}</code></td>
            <td><StatusPill :label="item.contributed ? 'YES' : 'NO'" :tone="item.contributed ? 'positive' : 'muted'" /></td>
          </tr>
        </tbody>
      </table>
    </div>
  </PanelShell>
</template>


<style scoped>
.empty-state { padding:24px 18px; color:#70889a; text-align:center; font-size:10px; }
.table-wrap { overflow:auto; }
table { width:100%; min-width:840px; border-collapse:collapse; }
th { padding:8px 9px; color:#6f899c; background:rgba(3,17,30,.52); border-bottom:1px solid rgba(111,154,187,.14); text-align:left; font-size:7px; letter-spacing:.07em; text-transform:uppercase; }
td { padding:8px 9px; border-bottom:1px solid rgba(111,154,187,.08); color:#a8bac6; font-size:8px; }
.source { display:inline-flex; align-items:center; gap:7px; color:#c8d7df; }
.source b { display:grid; place-items:center; width:19px; height:19px; border-radius:5px; color:var(--accent); border:1px solid color-mix(in srgb,var(--accent) 34%,transparent); background:color-mix(in srgb,var(--accent) 9%,transparent); }
code { color:#7fa7bc; font:650 7px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace; }
tbody tr:hover { background:rgba(49,148,189,.045); }
</style>

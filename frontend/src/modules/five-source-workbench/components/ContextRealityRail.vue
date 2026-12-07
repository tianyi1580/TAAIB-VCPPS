<script setup lang="ts">
import type { WorkbenchRealitySummary } from '../types'

withDefaults(defineProps<{ reality?: WorkbenchRealitySummary }>(), {
  reality: () => ({
    plantTitle: 'Plant Operating Reality',
    plantSubtitle: 'Selected vCPPS',
    plantMetrics: [],
    businessTitle: 'Business Operating Reality',
    businessSubtitle: 'ERP Source 5',
    businessMetrics: []
  })
})
</script>

<template>
  <aside class="reality-rail">
    <section class="reality-card reality-card--plant">
      <div class="reality-card__visual"><span /><span /><span /><span /></div>
      <div class="reality-card__body"><h4>{{ reality?.plantTitle }}</h4><p>{{ reality?.plantSubtitle }}</p><dl><div v-for="metric in reality?.plantMetrics ?? []" :key="metric.label"><dt>{{ metric.label }}</dt><dd :class="`tone-${metric.tone ?? 'neutral'}`">{{ metric.value }}</dd></div><div v-if="!(reality?.plantMetrics?.length)"><dt>Context</dt><dd>Selected vCPPS</dd></div></dl></div>
    </section>
    <div class="reality-bridge"><span>Plant ↔ Business</span></div>
    <section class="reality-card reality-card--business">
      <div class="reality-card__visual reality-card__visual--business"><span /><span /><span /></div>
      <div class="reality-card__body"><h4>{{ reality?.businessTitle }}</h4><p>{{ reality?.businessSubtitle }}</p><dl><div v-for="metric in reality?.businessMetrics ?? []" :key="metric.label"><dt>{{ metric.label }}</dt><dd :class="`tone-${metric.tone ?? 'neutral'}`">{{ metric.value }}</dd></div><div v-if="!(reality?.businessMetrics?.length)"><dt>Context</dt><dd>ERP evidence</dd></div></dl></div>
    </section>
  </aside>
</template>

<style scoped>
.reality-rail { display:grid; gap:8px; align-content:start; }
.reality-card { overflow:hidden; border:1px solid rgba(66,196,235,.24); border-radius:var(--wb-radius-lg); background:linear-gradient(180deg,rgba(12,34,52,.96),rgba(5,21,35,.97)); box-shadow:var(--wb-shadow-panel); }
.reality-card--business { border-color:rgba(255,139,50,.22); }
.reality-card__visual { height:78px; display:flex; align-items:end; gap:6px; padding:16px 14px 10px; background:radial-gradient(circle at 50% 120%,rgba(42,197,239,.35),transparent 60%),linear-gradient(160deg,#0c2d43,#071b2a); }
.reality-card__visual span { flex:1; border-radius:3px 3px 0 0; background:linear-gradient(to top,rgba(36,181,221,.15),rgba(71,216,255,.65)); box-shadow:0 0 11px rgba(58,201,242,.13); }
.reality-card__visual span:nth-child(1){height:35%}.reality-card__visual span:nth-child(2){height:72%}.reality-card__visual span:nth-child(3){height:52%}.reality-card__visual span:nth-child(4){height:88%}
.reality-card__visual--business { background:radial-gradient(circle at 50% 120%,rgba(255,139,50,.22),transparent 60%),linear-gradient(160deg,#2c241c,#0c1d28); }
.reality-card__visual--business span { background:linear-gradient(to top,rgba(255,139,50,.12),rgba(255,159,84,.64)); }
.reality-card__body { padding:10px 12px 12px; }
h4 { margin:0; color:#d9e8f0; font-size:10px; }
p { margin:2px 0 8px; color:#688295; font-size:7px; }
dl { display:grid; gap:5px; margin:0; }
dl div { display:flex; justify-content:space-between; gap:8px; }
dt { color:#768fa1; font-size:8px; }
dd { margin:0; color:#cfe0e8; font-size:9px; font-weight:800; }
.tone-positive{color:#63e7ad}.tone-warning{color:#f4c45e}.tone-danger{color:#ff7486}.tone-neutral{color:#cfe0e8}
.reality-bridge { display:grid; place-items:center; height:26px; color:#58788d; font-size:7px; text-transform:uppercase; letter-spacing:.1em; }
</style>

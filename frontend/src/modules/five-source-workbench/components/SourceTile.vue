<script setup lang="ts">
import { computed } from 'vue'
import type { SourceAvailability, SourceCode, SourceDecision } from '../types'
import { formatAge, formatDuration, humanize } from '../utils/format'
import { lifecycleLabel, lifecycleTone, resolveLifecycleState, SOURCE_PRESENTATION } from '../utils/sourcePresentation'
import SourceGlyph from './SourceGlyph.vue'
import StatusPill from './StatusPill.vue'

const props = defineProps<{
  source: SourceCode
  availability?: SourceAvailability
  decision?: SourceDecision
  evidenceCount?: number
}>()
const emit = defineEmits<{ (e: 'inspect', source: SourceCode): void }>()

const p = SOURCE_PRESENTATION[props.source]
const state = computed(() => resolveLifecycleState(props.availability, props.decision))
const tone = computed(() => lifecycleTone(state.value))
const availabilityText = computed(() => {
  if (!props.availability) return 'Not checked'
  if (!props.availability.configured) return 'Not configured'
  if (!props.availability.available) return props.availability.health_message || 'Unavailable'
  return props.availability.health_message || 'Ready'
})
</script>

<template>
  <button
    type="button"
    class="source-tile"
    :style="{ '--source-accent': p.accent, '--source-soft': p.softAccent }"
    @click="emit('inspect', source)"
  >
    <div class="source-tile__top">
      <SourceGlyph :source="source" :size="42" />
      <div class="source-tile__identity">
        <strong>{{ p.name }}</strong>
        <span>{{ p.description }}</span>
      </div>
      <StatusPill :label="lifecycleLabel(state)" :tone="tone" />
    </div>
    <div class="source-tile__visual" aria-hidden="true">
      <svg v-if="source === 'T'" viewBox="0 0 180 42" preserveAspectRatio="none"><path d="M0 29 12 28 19 15 29 34 39 8 49 26 63 24 74 35 83 12 93 29 106 22 116 30 127 18 137 31 149 20 159 24 170 9 180 18" fill="none" stroke="currentColor" stroke-width="2" /></svg>
      <svg v-else-if="source === 'D'" viewBox="0 0 180 42" preserveAspectRatio="none"><path d="M0 36 18 31 36 33 55 20 75 24 96 17 117 19 137 9 159 13 180 4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M0 40 18 35 36 36 55 25 75 29 96 22 117 24 137 14 159 18 180 10V42H0Z" fill="currentColor" opacity=".12" /></svg>
      <div v-else class="source-tile__visual-line"><span /><span /><span /><span /></div>
    </div>
    <div class="source-tile__facts">
      <span><b>Health</b><em>{{ availabilityText }}</em></span>
      <span><b>Latency</b><em>{{ formatDuration(availability?.latency_ms) }}</em></span>
      <span><b>Evidence</b><em>{{ evidenceCount ?? 0 }}</em></span>
      <span><b>Policy</b><em>{{ humanize(decision?.policy_result ?? availability?.eligible) }}</em></span>
    </div>
    <div class="source-tile__footer">
      <span v-if="decision?.reason_code" class="reason-code">{{ decision.reason_code }}</span>
      <span v-else class="reason-code">{{ availability?.capabilities.length ?? 0 }} capabilities</span>
      <span v-if="availability?.metadata?.freshness_seconds != null">{{ formatAge(Number(availability.metadata.freshness_seconds)) }}</span>
      <span v-else>Inspect →</span>
    </div>
  </button>
</template>

<style scoped>
.source-tile { position: relative; min-width: 0; overflow: hidden; text-align: left; border: 1px solid color-mix(in srgb, var(--source-accent) 54%, #15364c); border-radius: var(--wb-radius-lg); padding: 13px 14px 11px; background: radial-gradient(circle at 78% 10%, var(--source-soft), transparent 35%), linear-gradient(160deg, rgba(13,37,56,.98), rgba(7,24,39,.98)); color: var(--wb-text); box-shadow: 0 11px 24px rgba(0,0,0,.24), inset 0 1px rgba(255,255,255,.03); cursor: pointer; transition: transform .15s ease, border-color .15s ease, box-shadow .15s ease; }
.source-tile::after { content:''; position:absolute; inset:auto 0 0 0; height:2px; background:linear-gradient(90deg, transparent, var(--source-accent), transparent); opacity:.5; }
.source-tile:hover { transform: translateY(-2px); border-color: var(--source-accent); box-shadow: 0 13px 28px rgba(0,0,0,.31), 0 0 24px color-mix(in srgb, var(--source-accent) 8%, transparent); }
.source-tile__top { display:flex; align-items:center; gap:10px; }
.source-tile__identity { min-width:0; flex:1; display:grid; gap:3px; }
.source-tile__identity strong { font-size:13px; line-height:1.1; font-weight:800; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.source-tile__identity span { color:var(--wb-text-muted); font-size:9px; }
.source-tile__visual { height: 42px; margin: 8px 0 6px; color: var(--source-accent); opacity: .8; }
.source-tile__visual svg { width:100%; height:100%; filter: drop-shadow(0 0 5px color-mix(in srgb, var(--source-accent) 40%, transparent)); }
.source-tile__visual-line { display:flex; align-items:end; gap:5px; height:100%; padding:4px 2px; }
.source-tile__visual-line span { width:22%; border-radius:2px 2px 0 0; background:linear-gradient(to top, color-mix(in srgb, var(--source-accent) 18%, transparent), var(--source-accent)); opacity:.7; }
.source-tile__visual-line span:nth-child(1){height:45%}.source-tile__visual-line span:nth-child(2){height:72%}.source-tile__visual-line span:nth-child(3){height:58%}.source-tile__visual-line span:nth-child(4){height:88%}
.source-tile__facts { display:grid; grid-template-columns: 1fr 1fr; gap:5px 10px; }
.source-tile__facts span { min-width:0; display:flex; justify-content:space-between; gap:6px; font-size:8px; color:#7e96aa; }
.source-tile__facts b { font-weight:650; }
.source-tile__facts em { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-style:normal; color:#c8d9e5; }
.source-tile__footer { display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:8px; padding-top:8px; border-top:1px solid rgba(111,154,187,.12); font-size:8px; color:#718ba0; }
.reason-code { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:color-mix(in srgb, var(--source-accent) 72%, #d9ebf5); }
</style>

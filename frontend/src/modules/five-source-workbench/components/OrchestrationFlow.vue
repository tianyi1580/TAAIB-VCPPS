<script setup lang="ts">
import { computed } from 'vue'
import type { WorkbenchResult, WorkbenchPlanResult } from '../types'
import { describeAnswerStage, formatDuration } from '../utils/format'
import { answerStage } from '../utils/sourcePresentation'
import StatusPill from './StatusPill.vue'

const props = defineProps<{
  planResult?: WorkbenchPlanResult | null
  result?: WorkbenchResult | null
  loading?: boolean
}>()

const traces = computed(() => props.result?.trace ?? [])
const totalLatency = computed(() => traces.value.reduce((acc, item) => acc + (item.latency_ms ?? 0), 0))
const answerState = computed(() => answerStage(props.result?.answer))
const answerBanner = computed(() => describeAnswerStage(props.result))

const stages = computed(() => [
  {
    n: 1, label: 'Question + Intent Classifier', lines: [
      props.result?.plan.intent_class || props.planResult?.plan.intent_class || 'Understand question',
      'Classify intent',
      'Extract context and evidence need'
    ], state: props.planResult || props.result ? 'done' : 'idle'
  },
  {
    n: 2, label: 'Director Source Plan', lines: [
      'Select and prioritize sources',
      'Apply source rationale',
      `${props.result?.plan.decisions.filter(x => x.selected).length ?? props.planResult?.plan.decisions.filter(x => x.selected).length ?? 0}/5 selected`
    ], state: props.planResult || props.result ? 'done' : 'idle'
  },
  {
    n: 3, label: 'Helper Calls A / T / D / R / E', lines: [
      'Execute selected adapters',
      'Retrieve + normalize evidence',
      `${props.result?.evidence.length ?? 0} evidence records`
    ], state: props.loading ? 'active' : props.result ? 'done' : props.planResult ? 'planned' : 'idle'
  },
  {
    n: 4, label: 'Gatekeeper Policy + Gaps', lines: [
      'Evaluate policy and safety',
      'Validate evidence sufficiency',
      `${props.result?.gaps.length ?? 0} visible gaps`
    ], state: props.result ? 'done' : 'idle'
  },
  {
    n: 5, label: 'Answer + Evidence', lines: [
      'Compose grounded response',
      'Cite evidence references',
      answerState.value.label
    ], state: answerState.value.state
  }
])
</script>

<template>
  <section class="flow-shell">
    <header class="flow-shell__header">
      <div>
        <span class="eyebrow">Existing 7-module Agentic path</span>
        <h3>Agentic Orchestration Flow</h3>
        <p>The workbench exposes the path; it does not replace Director, Booster or Enforcement authority.</p>
      </div>
      <div class="flow-shell__status">
        <StatusPill :label="loading ? 'RUNNING' : result ? answerBanner.bannerLabel : planResult ? 'PLAN READY' : 'IDLE'" :tone="loading ? 'info' : result ? answerBanner.bannerTone : planResult ? 'info' : 'muted'" dot />
        <span v-if="result">{{ formatDuration(totalLatency) }}</span>
      </div>
    </header>
    <div class="flow-rail">
      <template v-for="(stage, index) in stages" :key="stage.n">
        <article class="flow-stage" :class="`state-${stage.state}`">
          <span class="flow-stage__number">{{ stage.n }}</span>
          <div class="flow-stage__copy">
            <strong>{{ stage.label }}</strong>
            <span v-for="line in stage.lines" :key="line">{{ line }}</span>
          </div>
        </article>
        <div v-if="index < stages.length - 1" class="flow-arrow" aria-hidden="true">
          <span />
          <svg viewBox="0 0 22 12"><path d="M1 6h18M14 1l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.flow-shell { overflow:hidden; border:1px solid rgba(47,184,226,.29); border-radius:var(--wb-radius-lg); background:linear-gradient(180deg,rgba(10,34,53,.98),rgba(5,25,41,.98)); box-shadow:var(--wb-shadow-panel), inset 0 1px rgba(255,255,255,.03); }
.flow-shell__header { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:13px 16px 10px; border-bottom:1px solid rgba(103,150,184,.13); }
.eyebrow { color:var(--wb-cyan); font-size:8px; font-weight:850; letter-spacing:.13em; text-transform:uppercase; }
h3 { margin:2px 0 0; font-size:14px; color:var(--wb-text); }
p { margin:3px 0 0; color:var(--wb-text-muted); font-size:9px; }
.flow-shell__status { display:flex; align-items:center; gap:9px; color:#8aa1b4; font-size:9px; }
.flow-rail { display:grid; grid-template-columns:1fr auto 1fr auto 1fr auto 1fr auto 1fr; align-items:stretch; padding:13px 14px 15px; }
.flow-stage { position:relative; min-width:0; min-height:106px; display:flex; gap:9px; padding:13px 10px 11px; border:1px solid rgba(88,151,190,.27); border-radius:10px; background:linear-gradient(150deg,rgba(18,50,73,.84),rgba(7,28,45,.9)); transition:.18s ease; }
.flow-stage.state-done { border-color:rgba(52,214,164,.45); box-shadow:inset 0 0 22px rgba(52,214,164,.035); }
.flow-stage.state-active { border-color:rgba(62,214,255,.72); box-shadow:0 0 22px rgba(62,214,255,.12), inset 0 0 28px rgba(62,214,255,.05); }
.flow-stage.state-planned { border-color:rgba(62,214,255,.42); }
.flow-stage.state-partial { border-color:rgba(255,202,83,.48); }
.flow-stage__number { display:grid; place-items:center; flex:0 0 24px; width:24px; height:24px; border-radius:50%; background:linear-gradient(145deg,#218dc0,#41d6ff); color:#03131d; font-size:11px; font-weight:900; box-shadow:0 0 12px rgba(65,214,255,.18); }
.flow-stage__copy { min-width:0; display:grid; align-content:start; gap:4px; }
.flow-stage__copy strong { margin-bottom:2px; color:#e4f0f7; font-size:10px; line-height:1.25; }
.flow-stage__copy span { color:#7892a6; font-size:8px; line-height:1.2; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.flow-arrow { width:26px; display:grid; place-items:center; color:#54d8ff; }
.flow-arrow span { display:none; }
.flow-arrow svg { width:22px; filter:drop-shadow(0 0 4px rgba(84,216,255,.4)); }
@media(max-width:1120px){ .flow-rail{display:flex; overflow-x:auto; gap:8px}.flow-stage{flex:0 0 200px}.flow-arrow{flex:0 0 22px} }
@media(max-width:720px){ .flow-shell__header{align-items:flex-start; flex-direction:column}.flow-shell__status{align-self:flex-end} }
</style>

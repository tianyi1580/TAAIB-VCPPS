<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { ActorContext, ContextSpine, SourceCode, WorkbenchUiConfig } from './types'
import type { WorkbenchApiLike } from './services/api'
import { WorkbenchApi } from './services/api'
import { useWorkbench } from './composables/useWorkbench'
import ContextHeader from './components/ContextHeader.vue'
import ContextRealityRail from './components/ContextRealityRail.vue'
import ModeTabs from './components/ModeTabs.vue'
import SourceStatusGrid from './components/SourceStatusGrid.vue'
import QueryComposer from './components/QueryComposer.vue'
import OrchestrationFlow from './components/OrchestrationFlow.vue'
import WhySourcesPanel from './components/WhySourcesPanel.vue'
import ExecutionTraceTimeline from './components/ExecutionTraceTimeline.vue'
import EvidenceInspector from './components/EvidenceInspector.vue'
import SourceDecisionTable from './components/SourceDecisionTable.vue'
import ReplayAuditPanel from './components/ReplayAuditPanel.vue'
import SourceReadinessPanel from './components/SourceReadinessPanel.vue'
import PolicyAdminPanel from './components/PolicyAdminPanel.vue'
import GapPolicyPanel from './components/GapPolicyPanel.vue'
import AnswerEvidencePanel from './components/AnswerEvidencePanel.vue'
import StatusPill from './components/StatusPill.vue'
import './styles/tokens.css'
import './styles/workbench.css'

const props = withDefaults(defineProps<{
  api?: WorkbenchApiLike
  initialContext?: ContextSpine
  actor?: ActorContext
  config?: WorkbenchUiConfig
}>(), {
  config: () => ({})
})

const emit = defineEmits<{
  (e: 'executed', correlationId: string): void
  (e: 'context-change', context: ContextSpine): void
  (e: 'error', message: string): void
}>()

const api = props.api ?? new WorkbenchApi()
const wb = useWorkbench(api)
const selectedSource = ref<SourceCode | null>(null)
const initialized = ref(false)

const config = computed<WorkbenchUiConfig>(() => ({
  title: 'Five-Source Adapter Workbench',
  subtitle: 'Unified industrial + enterprise context for trustworthy, evidence-based answers',
  breadcrumb: ['Intelligence Layer', 'Agentic Source Workbench'],
  showContextRail: true,
  allowAdminPolicyMutation: false,
  showEvidenceExportMode: true,
  ...props.config
}))

const visibleModes = computed(() => config.value.showEvidenceExportMode === false
  ? ['operator', 'developer', 'admin']
  : ['operator', 'developer', 'admin', 'evidence'])

const mode = computed({
  get: () => wb.mode.value,
  set: value => {
    if (visibleModes.value.includes(value)) wb.mode.value = value
  }
})

const decisions = computed(() => wb.activePlan.value?.decisions ?? [])
const trace = computed(() => wb.result.value?.trace ?? [])
const evidence = computed(() => wb.result.value?.evidence ?? [])
const gaps = computed(() => wb.result.value?.gaps ?? [])
const policyDecisions = computed(() => wb.result.value?.policy_decisions ?? [])
const title = computed(() => config.value.title ?? 'Five-Source Adapter Workbench')
const subtitle = computed(() => config.value.subtitle ?? '')

watch(() => props.initialContext, (value: ContextSpine | undefined) => {
  if (value) wb.setContext(value)
}, { immediate: true, deep: true })

watch(() => props.actor, (value: ActorContext | undefined) => {
  if (value) wb.setActor(value)
}, { immediate: true, deep: true })

watch(() => config.value.defaultQuestion, (value: string | undefined) => {
  if (value && !wb.question.value) wb.question.value = value
}, { immediate: true })

watch(() => wb.error.value, (value: string | null) => {
  if (value) emit('error', value)
})

watch(() => wb.mode.value, (value: 'operator' | 'developer' | 'admin' | 'evidence') => {
  if (value === 'admin' && !wb.policies.value.length) void wb.loadPolicies()
})

function updateContext(value: ContextSpine) {
  wb.setContext(value)
  emit('context-change', { ...value })
}

async function execute() {
  const value = await wb.run()
  if (value) emit('executed', value.correlation_id)
}

async function inspectSource(source: SourceCode) {
  selectedSource.value = source
  if (wb.mode.value === 'operator') wb.mode.value = 'developer'
}

async function loadAdmin() {
  wb.mode.value = 'admin'
  if (!wb.policies.value.length) await wb.loadPolicies()
}

onMounted(async () => {
  await wb.refreshStatus()
  if (wb.contextReady.value) await wb.refreshHealth()
  initialized.value = true
})
</script>

<template>
  <section class="five-source-workbench" :class="`mode-${mode}`">
    <header class="workbench-header">
      <div class="workbench-brand">
        <div class="workbench-brand__mark"><span>T</span></div>
        <div class="workbench-brand__copy">
          <div class="breadcrumb">
            <span>TAAIB – vCPPS Platform</span>
            <template v-for="part in config.breadcrumb ?? []" :key="part"><b>›</b><span>{{ part }}</span></template>
          </div>
          <h1>{{ title }}</h1>
          <p>{{ subtitle }}</p>
        </div>
      </div>
      <div class="workbench-header__right">
        <ModeTabs v-model="mode" />
        <div class="actor-chip" :title="wb.actor.roles.join(', ')">
          <span>{{ (wb.actor.display_name || wb.actor.user_id || 'User').slice(0, 2).toUpperCase() }}</span>
          <div><strong>{{ wb.actor.display_name || wb.actor.user_id || 'Authorized User' }}</strong><small>{{ wb.actor.roles[0] || 'Role inherited from parent app' }}</small></div>
        </div>
      </div>
    </header>

    <div class="workbench-statusbar">
      <div class="system-status">
        <StatusPill :label="wb.status.value?.service_name ?? 'WORKBENCH SERVICE'" :tone="wb.status.value ? 'positive' : initialized ? 'danger' : 'info'" dot />
        <span v-if="wb.status.value">release {{ wb.status.value.release_version }}</span>
        <span v-if="wb.status.value">{{ wb.status.value.adapters_bound.length }}/5 adapters bound</span>
        <span v-if="wb.status.value">Director {{ wb.status.value.director_bound ? 'bound' : 'not bound' }}</span>
      </div>
      <button type="button" class="clear-transaction" :disabled="wb.loading.value" @click="wb.clearTransaction">Clear transaction</button>
    </div>

    <div v-if="wb.error.value" class="error-banner" role="alert">
      <strong>Workbench integration message</strong>
      <span>{{ wb.error.value }}</span>
      <button type="button" @click="wb.clearError">×</button>
    </div>

    <ContextHeader
      :context="wb.context"
      :options="config.contextOptions"
      :disabled="wb.loading.value"
      @update:context="updateContext"
      @refresh="wb.refreshHealth"
    />

    <div class="workbench-layout" :class="{ 'workbench-layout--no-rail': !config.showContextRail }">
      <ContextRealityRail v-if="config.showContextRail" :reality="config.reality" />

      <main class="workbench-main">
        <SourceStatusGrid
          :availability="wb.availability.value"
          :decisions="decisions"
          :evidence="evidence"
          @inspect="inspectSource"
        />

        <QueryComposer
          v-model="wb.question.value"
          :loading="wb.executing.value"
          :disabled="wb.replaying.value"
          :can-plan="wb.queryReady.value"
          :can-run="wb.queryReady.value"
          @plan="wb.previewPlan"
          @run="execute"
        />

        <OrchestrationFlow :plan-result="wb.planResult.value" :result="wb.result.value" :loading="wb.executing.value" />

        <section v-if="mode === 'operator'" class="dashboard-grid dashboard-grid--operator">
          <WhySourcesPanel :decisions="decisions" />
          <AnswerEvidencePanel :result="wb.result.value" />
          <ExecutionTraceTimeline class="grid-span-2" :traces="trace" :correlation-id="wb.result.value?.correlation_id" />
          <GapPolicyPanel :gaps="gaps" :policy-decisions="policyDecisions" />
          <EvidenceInspector :evidence="evidence" :selected-source="selectedSource" @clear-source-filter="selectedSource = null" />
        </section>

        <section v-else-if="mode === 'developer'" class="dashboard-grid dashboard-grid--developer">
          <ExecutionTraceTimeline class="grid-span-2" :traces="trace" :correlation-id="wb.result.value?.correlation_id" />
          <WhySourcesPanel :decisions="decisions" />
          <EvidenceInspector :evidence="evidence" :selected-source="selectedSource" @clear-source-filter="selectedSource = null" />
          <SourceDecisionTable class="grid-span-2" :decisions="decisions" />
          <GapPolicyPanel :gaps="gaps" :policy-decisions="policyDecisions" />
          <ReplayAuditPanel :result="wb.result.value" :loading="wb.replaying.value" @replay="wb.loadReplay" />
        </section>

        <section v-else-if="mode === 'admin'" class="dashboard-grid dashboard-grid--admin">
          <SourceReadinessPanel
            v-model:results="wb.sourceTests.value"
            class="grid-span-2"
            :availability="wb.availability.value"
            :context="wb.context"
            :disabled="wb.loading.value"
            @test="wb.testSource($event.source, $event.capability)"
          />
          <PolicyAdminPanel
            class="grid-span-2"
            :policies="wb.policies.value"
            :actor="wb.actor"
            :allow-mutation="Boolean(config.allowAdminPolicyMutation)"
            :disabled="wb.loading.value"
            @save="wb.savePolicy"
            @reload="wb.loadPolicies"
          />
          <GapPolicyPanel :gaps="gaps" :policy-decisions="policyDecisions" />
          <ReplayAuditPanel :result="wb.result.value" :loading="wb.replaying.value" @replay="wb.loadReplay" />
        </section>

        <section v-else class="dashboard-grid dashboard-grid--evidence">
          <EvidenceInspector class="grid-span-2" :evidence="evidence" :selected-source="selectedSource" @clear-source-filter="selectedSource = null" />
          <SourceDecisionTable class="grid-span-2" :decisions="decisions" />
          <ReplayAuditPanel :result="wb.result.value" :loading="wb.replaying.value" @replay="wb.loadReplay" />
          <AnswerEvidencePanel :result="wb.result.value" />
        </section>
      </main>
    </div>

    <footer class="workbench-footer">
      <span>Five-Source Adapter Workbench · enterprise evidence subsystem inside the existing TAAIB Intelligence Layer</span>
      <span v-if="wb.result.value">Correlation ID: <code>{{ wb.result.value.correlation_id }}</code></span>
      <button type="button" @click="loadAdmin">Source governance</button>
    </footer>
  </section>
</template>

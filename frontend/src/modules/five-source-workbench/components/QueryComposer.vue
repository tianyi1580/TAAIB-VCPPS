<script setup lang="ts">
const props = withDefaults(defineProps<{
  modelValue: string
  loading?: boolean
  disabled?: boolean
  canPlan?: boolean
  canRun?: boolean
}>(), { loading: false, disabled: false, canPlan: true, canRun: true })
const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'plan'): void
  (e: 'run'): void
}>()

function onKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && props.canRun && !props.loading) {
    event.preventDefault()
    emit('run')
  }
}
</script>

<template>
  <div class="query-composer">
    <div class="query-composer__label">
      <span>Question / Operational Intent</span>
      <small>Ctrl / ⌘ + Enter to execute</small>
    </div>
    <div class="query-composer__body">
      <textarea
        :value="modelValue"
        :disabled="disabled"
        rows="3"
        aria-label="Question or operational intent"
        placeholder="Ask an evidence-grounded question about the selected vCPPS context…"
        @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
        @keydown="onKeydown"
      />
      <div class="query-composer__actions">
        <button type="button" class="button button--secondary" :disabled="loading || !canPlan" @click="emit('plan')">
          <span class="button__icon" aria-hidden="true">◇</span> Preview Source Plan
        </button>
        <button type="button" class="button button--primary" :disabled="loading || !canRun" @click="emit('run')">
          <span v-if="loading" class="spinner" aria-hidden="true" />
          <span v-else class="button__icon" aria-hidden="true">▶</span>
          {{ loading ? 'Running…' : 'Execute with Evidence' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.query-composer { border:1px solid var(--wb-border); border-radius:var(--wb-radius-lg); background:linear-gradient(180deg,rgba(12,34,52,.95),rgba(6,23,38,.96)); padding:13px 14px; box-shadow:var(--wb-shadow-panel); }
.query-composer__label { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:8px; }
.query-composer__label span { color:#dceaf3; font-size:11px; font-weight:800; }
.query-composer__label small { color:#647e92; font-size:8px; }
.query-composer__body { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:10px; align-items:stretch; }
textarea { resize:vertical; min-height:74px; max-height:180px; border:1px solid rgba(112,158,191,.24); border-radius:9px; padding:11px 12px; background:rgba(2,16,29,.72); color:var(--wb-text); font:500 11px/1.5 var(--wb-font); }
textarea:focus { border-color:rgba(63,211,255,.55); box-shadow:0 0 0 2px rgba(63,211,255,.06); }
textarea::placeholder { color:#5f788d; }
.query-composer__actions { display:flex; flex-direction:column; min-width:164px; gap:8px; justify-content:flex-end; }
.button { min-height:34px; border-radius:8px; padding:0 12px; border:1px solid transparent; color:#ddecf5; font:750 9px/1 var(--wb-font); cursor:pointer; white-space:nowrap; }
.button:disabled { opacity:.4; cursor:not-allowed; }
.button--secondary { background:rgba(35,65,86,.6); border-color:rgba(111,154,187,.28); }
.button--primary { background:linear-gradient(135deg,#129ac7,#1cb6dd); border-color:#3fd7ff; color:#03141e; box-shadow:0 6px 18px rgba(21,179,221,.2); }
.button__icon { margin-right:5px; }
.spinner { display:inline-block; width:11px; height:11px; margin-right:5px; vertical-align:-2px; border:2px solid rgba(3,20,30,.25); border-top-color:#03141e; border-radius:50%; animation:spin .8s linear infinite; }
@keyframes spin { to { transform:rotate(360deg); } }
@media(max-width:760px){ .query-composer__body{grid-template-columns:1fr}.query-composer__actions{flex-direction:row}.button{flex:1}.query-composer__label small{display:none} }
</style>

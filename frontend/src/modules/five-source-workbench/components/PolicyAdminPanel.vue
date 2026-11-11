<script setup lang="ts">
import { reactive, watch } from 'vue'
import type { ActorContext, SourceCode, SourcePolicyProfile } from '../types'
import { SOURCE_PRESENTATION } from '../utils/sourcePresentation'
import PanelShell from './PanelShell.vue'
import SourceGlyph from './SourceGlyph.vue'
import StatusPill from './StatusPill.vue'

const props = withDefaults(defineProps<{
  policies: SourcePolicyProfile[]
  actor: ActorContext
  allowMutation?: boolean
  disabled?: boolean
  error?: string | null
}>(), { allowMutation: false, disabled: false, error: null })
const emit = defineEmits<{ (e: 'save', profile: SourcePolicyProfile): void; (e: 'reload'): void }>()

const drafts = reactive<Partial<Record<SourceCode, SourcePolicyProfile>>>({})

watch(() => props.policies, (policies: SourcePolicyProfile[]) => {
  for (const policy of policies) drafts[policy.source] = JSON.parse(JSON.stringify(policy))
}, { immediate: true, deep: true })

function updateCsv(source: SourceCode, field: 'allowed_roles' | 'allowed_capabilities' | 'redact_fields', raw: string) {
  const draft = drafts[source]
  if (!draft) return
  draft[field] = raw.split(',').map(x => x.trim()).filter(Boolean)
}
</script>

<template>
  <PanelShell title="Admin Governance" subtitle="Source readiness policy. Mutation remains disabled until existing platform admin authorization is bound.">
    <template #actions>
      <StatusPill :label="allowMutation ? 'MUTATION ENABLED' : 'READ ONLY'" :tone="allowMutation ? 'warning' : 'info'" />
      <button type="button" class="reload" :disabled="disabled" @click="emit('reload')">Reload</button>
    </template>
    <div v-if="error" class="panel-note" role="status">
      <strong>Policy profiles are not available from this deployment.</strong>
      <span>{{ error }}</span>
    </div>
    <div v-if="!policies.length && !error" class="empty-state">No source policy profiles are currently loaded.</div>
    <div v-else-if="!policies.length" />
    <div v-else class="policy-grid">
      <article v-for="policy in policies" :key="policy.source" class="policy-card" :style="{ '--accent': SOURCE_PRESENTATION[policy.source].accent }">
        <header>
          <SourceGlyph :source="policy.source" :size="34" />
          <div><strong>{{ SOURCE_PRESENTATION[policy.source].name }}</strong><span>{{ SOURCE_PRESENTATION[policy.source].description }}</span></div>
          <label class="toggle"><input v-model="drafts[policy.source]!.enabled" type="checkbox" :disabled="disabled || !allowMutation" /><span /></label>
        </header>
        <label><span>Allowed roles</span><input :value="drafts[policy.source]?.allowed_roles.join(', ')" :disabled="disabled || !allowMutation" @input="updateCsv(policy.source, 'allowed_roles', ($event.target as HTMLInputElement).value)" /></label>
        <label><span>Allowed capabilities</span><input :value="drafts[policy.source]?.allowed_capabilities.join(', ')" :disabled="disabled || !allowMutation" @input="updateCsv(policy.source, 'allowed_capabilities', ($event.target as HTMLInputElement).value)" /></label>
        <div class="policy-row">
          <label><span>Freshness class</span><select v-model="drafts[policy.source]!.freshness_requirement" :disabled="disabled || !allowMutation"><option v-for="x in ['unknown','live','near_real_time','indexed','cached','static']" :key="x" :value="x">{{ x }}</option></select></label>
          <label><span>Max age (sec)</span><input v-model.number="drafts[policy.source]!.max_age_seconds" type="number" min="0" :disabled="disabled || !allowMutation" /></label>
        </div>
        <label><span>Redact fields</span><input :value="drafts[policy.source]?.redact_fields.join(', ')" :disabled="disabled || !allowMutation" @input="updateCsv(policy.source, 'redact_fields', ($event.target as HTMLInputElement).value)" /></label>
        <footer>
          <code>{{ policy.source }} · {{ actor.roles.join(', ') || 'no role context' }}</code>
          <button type="button" :disabled="disabled || !allowMutation || !drafts[policy.source]" @click="drafts[policy.source] && emit('save', drafts[policy.source]!)">Save Policy</button>
        </footer>
      </article>
    </div>
  </PanelShell>
</template>

<style scoped>
.reload { height:25px; border:1px solid rgba(103,151,185,.25); border-radius:7px; padding:0 8px; background:rgba(32,62,82,.55); color:#9eb4c2; font:750 8px/1 var(--wb-font); cursor:pointer; }
.panel-note { display:grid; gap:4px; margin-bottom:9px; padding:10px 12px; border:1px solid rgba(214,168,82,.28); border-radius:8px; background:rgba(214,168,82,.06); color:#c9b58c; font-size:9px; }
.panel-note strong { color:#e3cf9f; }
.empty-state { padding:24px 8px; color:#70889b; text-align:center; font-size:10px; }
.policy-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:9px; }
.policy-card { display:grid; gap:8px; padding:11px; border:1px solid color-mix(in srgb,var(--accent) 22%,#18384d); border-radius:10px; background:linear-gradient(150deg,color-mix(in srgb,var(--accent) 3%,rgba(8,28,44,.9)),rgba(4,19,31,.92)); }
.policy-card header { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:9px; align-items:center; }
.policy-card header div { min-width:0; display:grid; gap:2px; }
.policy-card strong { color:#d8e7ef; font-size:9px; }
.policy-card header span { color:#718a9d; font-size:7px; }
.policy-card > label,.policy-row label { display:grid; gap:4px; }
.policy-card label > span { color:#6a8498; font-size:7px; font-weight:800; letter-spacing:.05em; text-transform:uppercase; }
input,select { width:100%; min-width:0; height:29px; border:1px solid rgba(111,154,187,.19); border-radius:7px; padding:0 8px; background:rgba(3,17,29,.7); color:#aebfca; outline:0; font:650 8px/1 var(--wb-font); }
input:disabled,select:disabled { opacity:.72; }
.policy-row { display:grid; grid-template-columns:1fr .7fr; gap:7px; }
.policy-card footer { display:flex; align-items:center; justify-content:space-between; gap:8px; padding-top:3px; }
.policy-card footer code { min-width:0; overflow:hidden; text-overflow:ellipsis; color:#668094; font:650 7px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace; }
.policy-card footer button { height:27px; border:1px solid color-mix(in srgb,var(--accent) 36%,transparent); border-radius:7px; padding:0 9px; background:color-mix(in srgb,var(--accent) 8%,transparent); color:var(--accent); font:800 8px/1 var(--wb-font); cursor:pointer; }
.policy-card footer button:disabled { opacity:.34; cursor:not-allowed; }
.toggle { position:relative; display:inline-block!important; width:34px; height:18px; }
.toggle input { position:absolute; opacity:0; width:0; height:0; }
.toggle > span { position:absolute; inset:0; border-radius:999px; background:#243d50; border:1px solid rgba(111,154,187,.22); transition:.15s; }
.toggle > span::after { content:''; position:absolute; width:12px; height:12px; top:2px; left:2px; border-radius:50%; background:#7990a0; transition:.15s; }
.toggle input:checked + span { background:color-mix(in srgb,var(--accent) 20%,#163446); border-color:color-mix(in srgb,var(--accent) 45%,transparent); }
.toggle input:checked + span::after { left:18px; background:var(--accent); box-shadow:0 0 8px color-mix(in srgb,var(--accent) 45%,transparent); }
@media(max-width:900px){.policy-grid{grid-template-columns:1fr}}
</style>

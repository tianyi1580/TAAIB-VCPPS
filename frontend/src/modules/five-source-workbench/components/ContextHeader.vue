<script setup lang="ts">
import type { ContextSpine } from '../types'
defineProps<{ context: ContextSpine; disabled?: boolean; plantLabel?: string }>()
const emit = defineEmits<{ (e: 'refresh'): void }>()
</script>

<template>
  <div class="context-header" aria-label="Selected vCPPS context inherited from Guided Workflow">
    <label class="field field--required"><span>Tenant</span><input :value="context.tenant_id || 'Not available'" readonly /></label>
    <label class="field"><span>Site</span><input :value="context.site_id || 'Not available'" readonly /></label>
    <label class="field"><span>Plant</span><input :value="context.plant_id || plantLabel || 'Not available'" readonly /></label>
    <label class="field field--required"><span>vCPPS</span><input :value="context.vcpps_id || 'Not available'" readonly /></label>
    <label class="field field--wide"><span>AAS Path</span><input :value="context.aas_path || context.aas_shell_id || 'Not available'" readonly /></label>
    <label class="field"><span>Workflow Time Window</span><output class="time-window"><span>{{ context.time_window?.start || 'Not available' }}</span><span v-if="context.time_window?.end">to {{ context.time_window.end }}</span></output></label>
    <button class="refresh-button" type="button" :disabled="disabled || !context.tenant_id || !context.vcpps_id" @click="emit('refresh')">Refresh</button>
  </div>
</template>

<style scoped>
.context-header { display: grid; grid-template-columns: 1.08fr .86fr 1fr 1.08fr 1.45fr 1fr auto; gap: 8px; align-items: end; padding: 10px 12px; border: 1px solid var(--wb-border); border-radius: var(--wb-radius-md); background: rgba(5, 21, 35, .82); box-shadow: inset 0 1px rgba(255,255,255,.025); }
.field { display: grid; gap: 4px; min-width: 0; }
.field > span { color: #8098aa; font-size: 8px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
.field--required > span::after { content: ' •'; color: var(--wb-cyan); }
input, select { width: 100%; min-width: 0; height: 34px; border: 1px solid rgba(111,154,187,.24); border-radius: 7px; padding: 0 9px; outline: 0; background: rgba(8, 30, 48, .88); color: var(--wb-text); font: 600 10px/1 var(--wb-font); }
input:focus, select:focus { border-color: rgba(61,211,255,.62); box-shadow: 0 0 0 2px rgba(61,211,255,.08); }
input::placeholder { color: #5f778a; }
select { appearance: auto; }
.time-window { display: grid; gap: 2px; min-height: 34px; color: var(--wb-text); font: 600 9px/1.4 var(--wb-font); overflow-wrap: anywhere; }
.refresh-button { height: 34px; display: inline-flex; align-items: center; gap: 6px; border: 1px solid rgba(61,211,255,.34); border-radius: 8px; padding: 0 10px; background: rgba(32,174,224,.12); color: #c4f4ff; font: 750 10px/1 var(--wb-font); cursor: pointer; }
.refresh-button svg { width: 14px; height: 14px; }
.refresh-button:hover:not(:disabled) { background: rgba(32,174,224,.2); }
.refresh-button:disabled { opacity: .45; cursor: not-allowed; }
@media (max-width: 1240px) { .context-header { grid-template-columns: repeat(3, minmax(0,1fr)); } .refresh-button { width: 100%; justify-content: center; } }
@media (max-width: 720px) { .context-header { grid-template-columns: 1fr 1fr; } .field--wide { grid-column: 1 / -1; } }
</style>

<script setup lang="ts">
import { computed } from 'vue'
import type { ContextSpine } from '../types'

const props = defineProps<{
  context: ContextSpine
  disabled?: boolean
  options?: {
    tenants?: string[]
    sites?: string[]
    plants?: string[]
    vcpps?: string[]
    aasPaths?: string[]
    timePresets?: string[]
  }
}>()
const emit = defineEmits<{ (e: 'update:context', value: ContextSpine): void; (e: 'refresh'): void }>()

const timePresets = computed(() => props.options?.timePresets ?? ['Last 30 minutes', 'Last 4 hours', 'Last 24 hours', 'Last 7 days'])

function patch<K extends keyof ContextSpine>(key: K, value: ContextSpine[K]) {
  emit('update:context', { ...props.context, [key]: value })
}

function patchTimePreset(preset: string) {
  emit('update:context', { ...props.context, time_window: { ...props.context.time_window, preset } })
}
</script>

<template>
  <div class="context-header" aria-label="Selected vCPPS context">
    <label class="field field--required">
      <span>Tenant</span>
      <input
        :value="context.tenant_id"
        :disabled="disabled"
        list="wb-tenants"
        placeholder="Tenant ID"
        @input="patch('tenant_id', ($event.target as HTMLInputElement).value)"
      />
      <datalist id="wb-tenants"><option v-for="v in options?.tenants ?? []" :key="v" :value="v" /></datalist>
    </label>
    <label class="field">
      <span>Site</span>
      <input :value="context.site_id ?? ''" :disabled="disabled" list="wb-sites" placeholder="Site" @input="patch('site_id', ($event.target as HTMLInputElement).value || undefined)" />
      <datalist id="wb-sites"><option v-for="v in options?.sites ?? []" :key="v" :value="v" /></datalist>
    </label>
    <label class="field">
      <span>Plant</span>
      <input :value="context.plant_id ?? ''" :disabled="disabled" list="wb-plants" placeholder="Plant" @input="patch('plant_id', ($event.target as HTMLInputElement).value || undefined)" />
      <datalist id="wb-plants"><option v-for="v in options?.plants ?? []" :key="v" :value="v" /></datalist>
    </label>
    <label class="field field--required">
      <span>vCPPS</span>
      <input :value="context.vcpps_id" :disabled="disabled" list="wb-vcpps" placeholder="Selected vCPPS" @input="patch('vcpps_id', ($event.target as HTMLInputElement).value)" />
      <datalist id="wb-vcpps"><option v-for="v in options?.vcpps ?? []" :key="v" :value="v" /></datalist>
    </label>
    <label class="field field--wide">
      <span>AAS Path</span>
      <input :value="context.aas_path ?? ''" :disabled="disabled" list="wb-aas" placeholder="/AAS/..." @input="patch('aas_path', ($event.target as HTMLInputElement).value || undefined)" />
      <datalist id="wb-aas"><option v-for="v in options?.aasPaths ?? []" :key="v" :value="v" /></datalist>
    </label>
    <label class="field">
      <span>Time Window</span>
      <select :value="context.time_window?.preset ?? ''" :disabled="disabled" @change="patchTimePreset(($event.target as HTMLSelectElement).value)">
        <option value="">Not specified</option>
        <option v-for="v in timePresets" :key="v" :value="v">{{ v }}</option>
      </select>
    </label>
    <button class="refresh-button" type="button" :disabled="disabled || !context.tenant_id || !context.vcpps_id" title="Refresh source readiness" @click="emit('refresh')">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 6v5h-5M4 18v-5h5M18.2 10A7 7 0 0 0 6.6 6.7L4 11M5.8 14A7 7 0 0 0 17.4 17.3L20 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <span>Refresh</span>
    </button>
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
.refresh-button { height: 34px; display: inline-flex; align-items: center; gap: 6px; border: 1px solid rgba(61,211,255,.34); border-radius: 8px; padding: 0 10px; background: rgba(32,174,224,.12); color: #c4f4ff; font: 750 10px/1 var(--wb-font); cursor: pointer; }
.refresh-button svg { width: 14px; height: 14px; }
.refresh-button:hover:not(:disabled) { background: rgba(32,174,224,.2); }
.refresh-button:disabled { opacity: .45; cursor: not-allowed; }
@media (max-width: 1240px) { .context-header { grid-template-columns: repeat(3, minmax(0,1fr)); } .refresh-button { width: 100%; justify-content: center; } }
@media (max-width: 720px) { .context-header { grid-template-columns: 1fr 1fr; } .field--wide { grid-column: 1 / -1; } }
</style>

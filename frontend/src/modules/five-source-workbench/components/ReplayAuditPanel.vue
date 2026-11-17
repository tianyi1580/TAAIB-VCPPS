<script setup lang="ts">
import { ref } from 'vue'
import type { WorkbenchResult } from '../types'
import { buildExportPayload, copyJson, downloadJson, type ExportKind } from '../utils/export'
import PanelShell from './PanelShell.vue'
import StatusPill from './StatusPill.vue'

const props = defineProps<{ result?: WorkbenchResult | null; loading?: boolean }>()
const emit = defineEmits<{ (e: 'replay', correlationId: string): void }>()
const replayId = ref('')
const copied = ref(false)

function effectiveId() { return replayId.value.trim() || props.result?.correlation_id || '' }
function doExport(kind: ExportKind) {
  if (!props.result) return
  downloadJson(`taaib-${kind}-${props.result.correlation_id}.json`, buildExportPayload(props.result, kind))
}
async function copyComplete() {
  if (!props.result) return
  copied.value = await copyJson(props.result)
  setTimeout(() => { copied.value = false }, 1400)
}
</script>

<template>
  <PanelShell title="Replay / Audit" subtitle="Correlation-based reconstruction and portable acceptance evidence.">
    <template #actions><StatusPill v-if="result" label="REPLAYABLE" tone="positive" /></template>
    <div class="replay-field">
      <label for="workbench-replay-id">Correlation ID</label>
      <div class="replay-field__row">
        <input id="workbench-replay-id" v-model="replayId" :placeholder="result?.correlation_id ?? 'Enter correlation ID'" @keydown.enter="!loading && effectiveId() && emit('replay', effectiveId())" />
        <button type="button" :disabled="loading || !effectiveId()" class="primary" @click="emit('replay', effectiveId())">Replay</button>
      </div>
      <code v-if="result">Current: {{ result.correlation_id }}</code>
      <p v-if="result" class="footnote">Recorded scope: {{ result.context.tenant_id }} / {{ result.context.vcpps_id }}. Your Guided Workflow selection stays unchanged.</p>
    </div>
    <div class="export-grid">
      <button type="button" :disabled="!result" @click="doExport('trace')"><span aria-hidden="true">↳</span>JSON Trace</button>
      <button type="button" :disabled="!result" @click="doExport('evidence')"><span aria-hidden="true">▤</span>Evidence Bundle</button>
      <button type="button" :disabled="!result" @click="doExport('decision')"><span aria-hidden="true">◇</span>Decision Record</button>
      <button type="button" :disabled="!result" @click="doExport('complete')"><span aria-hidden="true">⬇</span>Complete Record</button>
      <button type="button" :disabled="!result" @click="copyComplete"><span aria-hidden="true">⧉</span>{{ copied ? 'Copied' : 'Copy JSON' }}</button>
    </div>
    <p class="footnote">Exports intentionally contain the normalized/audited workbench record. They do not expose bearer tokens, connection strings or source credentials.</p>
  </PanelShell>
</template>

<style scoped>
.replay-field { display:grid; gap:6px; }
label { color:#718da1; font-size:7px; font-weight:850; letter-spacing:.07em; text-transform:uppercase; }
.replay-field__row { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:7px; }
input { height:32px; min-width:0; border:1px solid rgba(111,154,187,.23); border-radius:7px; padding:0 9px; background:rgba(3,17,30,.66); color:#d8e7ef; font:650 8px/1 ui-monospace,SFMono-Regular,Menlo,monospace; }
button { height:31px; border:1px solid rgba(104,150,182,.23); border-radius:7px; padding:0 9px; background:rgba(23,53,73,.66); color:#9fb4c2; font:700 8px/1 var(--wb-font); cursor:pointer; }
button:hover:not(:disabled) { border-color:rgba(62,211,255,.42); color:#d7f5fb; }
button:disabled { opacity:.35; cursor:not-allowed; }
button.primary { border-color:#40cff8; background:linear-gradient(135deg,#129ac7,#1cb6dd); color:#04151f; font-weight:850; }
code { color:#647e92; font:650 7px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace; overflow:hidden; text-overflow:ellipsis; }
.export-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px; margin-top:12px; }
.export-grid button { text-align:left; }
.export-grid span { display:inline-block; width:16px; color:#57d8ff; }
.footnote { margin:10px 0 0; color:#617a8d; font-size:7px; line-height:1.45; }
</style>

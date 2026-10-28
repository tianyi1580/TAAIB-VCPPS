<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue';
import type { UploadTask } from '../upload-queue';
import { DocumentUploadQueue } from '../upload-queue';
import { byteLabel } from '../validation';
const props=defineProps<{queue:DocumentUploadQueue;disabled?:boolean}>();
const input=ref<HTMLInputElement|null>(null);
const items=ref<UploadTask[]>([]);
const drag=ref(false);
const alert=ref('');
let stop:(()=>void)|undefined;
watch(()=>props.queue,queue=>{
  stop?.();stop=queue.subscribe(next=>{items.value=next;});
},{immediate:true});
onBeforeUnmount(()=>stop?.());
function addFiles(files:FileList|File[]|null){
  if(!files||props.disabled)return;
  const result=props.queue.enqueue(Array.from(files));
  alert.value=result.errors.length?result.errors.join(' '):result.accepted?`${result.accepted} document(s) queued for upload.`:'';
  if(input.value)input.value.value='';
}
function onDrop(event:DragEvent){drag.value=false;addFiles(event.dataTransfer?.files??null);}
function pick(){if(!props.disabled)input.value?.click();}
function onKey(event:KeyboardEvent){if(event.target===event.currentTarget&&(event.key==='Enter'||event.key===' ')){event.preventDefault();pick();}}
</script>

<template>
  <section class="suc-upload" aria-label="Upload Starter Use Case documents">
    <div class="suc-drop" :class="{'suc-drag':drag,'suc-disabled':disabled}" role="group" :tabindex="disabled?-1:0"
      :aria-disabled="!!disabled" aria-label="Choose PDF, Word or Excel documents for upload"
      @dragenter.prevent="drag=true" @dragover.prevent="drag=true" @dragleave.prevent="drag=false"
      @drop.prevent="onDrop" @click="pick" @keydown="onKey">
      <span class="suc-upload-icon" aria-hidden="true">↑</span>
      <strong>Drop documents here, or browse files</strong>
      <small>PDF, DOCX or XLSX · 50 MiB maximum per file · Uploads remain private until reviewed</small>
      <button class="suc-browse" type="button" :disabled="disabled" @click.stop="pick">Browse documents</button>
      <input ref="input" type="file" class="suc-visually-hidden" multiple accept=".pdf,.docx,.xlsx" :disabled="disabled"
        aria-label="Choose documents" @change="addFiles(($event.target as HTMLInputElement).files)" />
    </div>
    <p v-if="alert" class="suc-upload-alert" role="status" aria-live="polite">{{ alert }}</p>
    <div v-if="items.length" class="suc-upload-list" aria-label="Document upload queue">
      <div v-for="task in items" :key="task.id" class="suc-upload-item">
        <div class="suc-upload-row">
          <div class="suc-upload-details">
            <strong :title="task.name">{{ task.name }}</strong>
            <span>{{ byteLabel(task.sizeBytes) }} · {{ task.mode==='replacement'?'Replacement':'New document' }} · {{ task.phase==='needs-review'?'Requires reconciliation':task.phase.replace('-', ' ') }}</span>
          </div>
          <div class="suc-upload-actions">
            <button v-if="['queued','creating','uploading'].includes(task.phase)" type="button" @click="queue.cancel(task.id)">Cancel</button>
            <button v-if="task.phase==='failed' && task.documentId" type="button" @click="queue.retry(task.id)">Retry</button>
            <button v-if="!['creating','uploading'].includes(task.phase)" type="button" aria-label="Dismiss upload entry" @click="queue.forget(task.id)">Dismiss</button>
          </div>
        </div>
        <progress v-if="task.phase==='uploading'" class="suc-progress" :value="task.progress" max="100" :aria-label="`Uploading ${task.name}`">{{ task.progress }}%</progress>
        <p v-if="task.error" class="suc-upload-error" role="alert">{{ task.error }}</p>
        <p v-if="task.phase==='processing'" class="suc-upload-status" role="status">Upload staged. Security scanning and PDF preview preparation are pending. Refresh the document list to view the result.</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.suc-upload{display:grid;gap:12px}.suc-drop{border:2px dashed #426e84;border-radius:16px;background:linear-gradient(145deg,#102d3d,#0a1f2b);padding:24px 18px;min-height:194px;display:flex;align-items:center;justify-content:center;flex-direction:column;text-align:center;gap:8px;cursor:pointer;color:#eaf5fb}
.suc-drop:hover,.suc-drag{border-color:#f9c353;background:#153548}.suc-drop:focus-visible{outline:3px solid #46ceff;outline-offset:3px}.suc-disabled{opacity:.52;cursor:not-allowed}.suc-drop strong{font-size:15px}.suc-drop small{font-size:12px;color:#aec8d7}.suc-upload-icon{display:grid;place-items:center;width:38px;height:38px;border-radius:12px;background:#183b4b;color:#ffc65f;font-size:27px}
.suc-browse{border:1px solid #dfb351;border-radius:8px;background:#f6c453;color:#13232c;font-weight:800;padding:9px 18px;margin-top:3px;cursor:pointer}.suc-browse:disabled{cursor:not-allowed}.suc-visually-hidden{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}
.suc-upload-list{display:grid;gap:9px}.suc-upload-item{background:#0c2432;border:1px solid #315266;border-radius:12px;padding:12px}.suc-upload-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.suc-upload-details{display:grid;min-width:0;gap:4px}.suc-upload-details strong{overflow-wrap:anywhere;font-size:13px}.suc-upload-details span,.suc-upload-status{font-size:11px;color:#a7c8d7}.suc-upload-actions{display:flex;flex-wrap:wrap;gap:6px}.suc-upload-actions button{border:1px solid #4a778e;background:#102d3e;color:#eaf5fc;border-radius:7px;padding:5px 8px;font-size:11px;cursor:pointer}.suc-progress{width:100%;height:8px;accent-color:#f6c453;margin-top:10px}.suc-upload-error{color:#ffb4a8;font-size:12px}.suc-upload-alert{font-size:12px;color:#c2eaff}
@media(max-width:550px){.suc-upload-row{flex-direction:column}.suc-drop{padding:18px 12px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
</style>

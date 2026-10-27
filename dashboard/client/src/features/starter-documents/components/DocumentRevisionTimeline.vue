<script setup lang="ts">
import { ref, watch } from 'vue';
import type { AdminDocument } from '../types';
import { byteLabel, processingLabel, readyForActivation } from '../validation';
const props=defineProps<{
  document:AdminDocument;busy:boolean;previewHref:(documentId:string,revisionId:string)=>string;
  previewOpen?:(revisionId:string)=>void;
}>();
const emit=defineEmits<{activate:[revisionId:string];replace:[file:File]}>();
const replacementPicker=ref<HTMLInputElement|null>(null);
function onReplacement(e:Event){const input=e.target as HTMLInputElement;const next=input.files?.[0];if(next)emit('replace',next);input.value='';}
const confirm=ref<string|null>(null);
watch(()=>props.document.id,()=>confirm.value=null);
function preview(revisionId:string){return props.previewHref(props.document.id,revisionId);}
function approve(id:string){if(confirm.value===id){confirm.value=null;emit('activate',id);}else confirm.value=id;}
</script>

<template>
  <section class="suc-revisions" aria-label="Document revision history">
    <h4>Document revisions <span>({{ document.revisions.length }})</span></h4>
    <p class="suc-revision-intro">Uploading a replacement does not alter the live document. Activate a clean, ready revision explicitly.</p>
    <div class="suc-replace-actions">
      <button type="button" :disabled="busy" @click="replacementPicker?.click()">Upload replacement version</button>
      <input ref="replacementPicker" type="file" accept=".pdf,.docx,.xlsx" class="suc-visually-hidden" aria-label="Select replacement document" @change="onReplacement" />
    </div>
    <ol v-if="document.revisions.length" class="suc-revision-list">
      <li v-for="revision in document.revisions" :key="revision.id" class="suc-revision">
        <div class="suc-revision-top">
          <div><strong>Version {{ revision.ordinal }}</strong>
            <span v-if="revision.id===document.activeRevisionId" class="suc-active">Active</span>
            <div class="suc-filename">{{ revision.originalName }} · {{ byteLabel(revision.sizeBytes) }}</div>
          </div>
          <span class="suc-status" :class="{'suc-ready':revision.scanStatus==='clean' && revision.previewStatus==='ready','suc-error':revision.scanStatus==='infected'||revision.scanStatus==='error'||revision.previewStatus==='failed'}">{{ processingLabel(revision) }}</span>
        </div>
        <div class="suc-revision-actions">
          <button v-if="revision.scanStatus==='clean'&&revision.previewStatus==='ready'&&previewOpen" type="button"
            class="suc-preview suc-preview-btn" @click="previewOpen!(revision.id)"
            :aria-label="`Preview version ${revision.ordinal} (opens new tab)`">View PDF preview ↗</button>
          <a v-else-if="revision.scanStatus==='clean'&&revision.previewStatus==='ready'"
            :href="preview(revision.id)" target="_blank" rel="noopener noreferrer" class="suc-preview"
            :aria-label="`Preview version ${revision.ordinal} (opens new tab)`">View PDF preview ↗</a>
          <button v-if="readyForActivation(revision)" type="button" :disabled="busy" class="suc-activate" @click="approve(revision.id)">
            {{ confirm===revision.id?'Confirm activation':'Activate this revision' }}
          </button>
          <button v-if="confirm===revision.id" type="button" class="suc-back" @click="confirm=null">Cancel</button>
        </div>
      </li>
    </ol>
    <p v-else class="suc-empty">No documents have been uploaded yet.</p>
  </section>
</template>

<style scoped>
.suc-revisions{color:#e7f2f9}.suc-revisions h4{margin:0;font-size:14px}.suc-revisions h4 span{color:#9dbdce}.suc-revision-intro{margin:7px 0 12px;color:#a8c3d1;font-size:11px;line-height:1.5}.suc-replace-actions{margin:10px 0 12px}.suc-replace-actions button{padding:8px 11px;border:1px solid #e9bb61;border-radius:8px;background:#183545;color:#ffe3a8;font-weight:700;font-size:11px;cursor:pointer}.suc-replace-actions button:disabled{opacity:.5;cursor:not-allowed}.suc-visually-hidden{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}.suc-revision-list{list-style:none;margin:0;padding:0;display:grid;gap:8px}.suc-revision{padding:11px;border-radius:9px;border:1px solid #2f5569;background:#091e2c}.suc-revision-top,.suc-revision-actions{display:flex;gap:10px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}.suc-revision-top strong{font-size:12px}.suc-active{margin-left:8px;background:#254e40;color:#9df6c5;padding:2px 7px;font-size:10px;border-radius:20px}.suc-filename{margin-top:5px;font-size:11px;color:#a5becc;overflow-wrap:anywhere}.suc-status{font-size:10px;color:#e7cb83}.suc-ready{color:#88e8af}.suc-error{color:#ffa99b}.suc-revision-actions{justify-content:flex-start;align-items:center;margin-top:11px}.suc-preview{font-size:11px;color:#8edaff;text-decoration:underline;text-underline-offset:3px}.suc-preview-btn{background:none;border:0;padding:0;cursor:pointer;font:inherit}.suc-revision-actions button{font-size:11px;border-radius:7px;padding:6px 9px;cursor:pointer}.suc-activate{background:#f8c958;color:#102331;border:1px solid #f8c958;font-weight:800}.suc-back{background:transparent;border:1px solid #607a8a;color:#ecf7ff}.suc-empty{color:#b0ccd9;font-size:12px}button:focus-visible,a:focus-visible{outline:2px solid #3ac8ff;outline-offset:2px}
</style>

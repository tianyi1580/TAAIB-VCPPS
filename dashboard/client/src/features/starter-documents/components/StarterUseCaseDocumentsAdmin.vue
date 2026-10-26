<script setup lang="ts">
import {ref,shallowRef,computed,watch,onBeforeUnmount} from 'vue';
import type {AdminDocumentApi,AdminDocument,Publication,Visibility} from '../types';
import {DocumentAdminController} from '../controller';
import type {AdminPanelState} from '../controller';
import {DocumentUploadQueue} from '../upload-queue';
import {readyForPublication} from '../validation';
import DocumentUploadDropzone from './DocumentUploadDropzone.vue';
import DocumentMetadataEditor from './DocumentMetadataEditor.vue';
import DocumentRevisionTimeline from './DocumentRevisionTimeline.vue';
import { openStarterDocumentPreview } from '../preview';

/** Drop-in panel: mount inside existing authorized Starter Use Case Admin view only.
 * Host must inject an API backed by current Keycloak session + tenant permissions. */
const props=defineProps<{
  api:AdminDocumentApi;useCaseId:string;useCaseTitle:string;useCasePublished?:boolean;
}>();
const state=shallowRef<AdminPanelState>({loading:false,error:null,documents:[],capabilities:{canManage:false,canPublish:false},busyIds:new Set()});
const controller=shallowRef<DocumentAdminController|null>(null);
const queue=shallowRef<DocumentUploadQueue|null>(null);
const selectedId=ref<string|null>(null);
const editingId=ref<string|null>(null);
const publishConfirm=ref<string|null>(null);
const search=ref('');
let unsubscribeController:(()=>void)|null=null;
let currentId=0;
const currentDocument=computed(()=>state.value.documents.find(d=>d.id===selectedId.value)??null);
const visibleDocuments=computed(()=>state.value.documents.filter(d=>
  `${d.title} ${d.category} ${d.description}`.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())));
const publishedCount=computed(()=>state.value.documents.filter(d=>d.publication==='published'&&d.visibility==='public').length);
function stop(){unsubscribeController?.();unsubscribeController=null;controller.value?.dispose();queue.value?.dispose();controller.value=null;queue.value=null;}
function init(){
  stop();const generation=++currentId;
  const next=new DocumentAdminController(props.api,props.useCaseId);
  const uploader=new DocumentUploadQueue(props.api,props.useCaseId,async()=>{if(generation===currentId)await next.refresh();});
  controller.value=next;queue.value=uploader;
  selectedId.value=null;editingId.value=null;publishConfirm.value=null;search.value='';
  unsubscribeController=next.subscribe(s=>{
    if(generation!==currentId)return;
    state.value=s;
    if(selectedId.value&&!s.documents.some(d=>d.id===selectedId.value))selectedId.value=null;
  });
  void next.refresh();
}
watch(()=>[props.api,props.useCaseId],init,{immediate:true});
onBeforeUnmount(()=>{currentId++;stop();});
function select(doc:AdminDocument){selectedId.value=selectedId.value===doc.id?null:doc.id;editingId.value=null;publishConfirm.value=null;}
async function save(data:{title:string;description:string;category:string;sortOrder:number;visibility:Visibility}){
  if(!selectedId.value||!controller.value)return;
  if(await controller.value.save(selectedId.value,data))editingId.value=null;
}
async function publication(doc:AdminDocument,target:Publication){
  if(target==='published'&&publishConfirm.value!==doc.id){publishConfirm.value=doc.id;return;}
  publishConfirm.value=null;
  await controller.value?.publication(doc.id,target);
}
function previewHref(docId:string,revId:string):string{return props.api.protectedPreviewUrl(props.useCaseId,docId,revId);}
function stageReplacement(file:File){if(currentDocument.value&&queue.value)queue.value.enqueueReplacement(currentDocument.value.id,file);}
async function openPreview(revisionId:string){
  if(!currentDocument.value)return;
  try{await openStarterDocumentPreview(props.api,props.useCaseId,currentDocument.value.id,revisionId);}
  catch(err){
    const detail=err instanceof Error&&err.message?err.message:'Try refresh after processing completes.';
    state.value={...state.value,error:{message:`PDF preview could not be opened. ${detail}`,retryable:true,conflict:false,code:'PREVIEW_FAILED'}};
  }
}
</script>

<template>
  <section class="suc-root" aria-labelledby="suc-heading">
    <header class="suc-header">
      <div class="suc-header-title">
        <p class="suc-eyebrow">TAAIB – vCPPS / Starter Use Cases / Administration</p>
        <h2 id="suc-heading">Use Case Document Library</h2>
        <p>Manage Industry Starter collateral (PDF, Word, Excel) for <strong>{{ useCaseTitle }}</strong>. This is not simulation AAS handover or tenant onboarding document upload.</p>
      </div>
      <button type="button" class="suc-refresh" :disabled="state.loading" @click="controller?.refresh()">
        <span aria-hidden="true">↻</span> {{ state.loading?'Refreshing…':'Refresh status' }}
      </button>
    </header>
    <div class="suc-stats" aria-label="Document library summary">
      <div><strong>{{ state.documents.length }}</strong><span>Total documents</span></div>
      <div><strong>{{ publishedCount }}</strong><span>Public documents</span></div>
      <div><strong>{{ state.documents.filter(d=>d.revisions.some(r=>r.status==='staged')).length }}</strong><span>Revisions awaiting action</span></div>
    </div>
    <div v-if="useCasePublished===false" class="suc-notice" role="status">
      This use case is not published. Public document visibility does not publish the parent use case.
    </div>
    <div v-if="state.error" class="suc-error" role="alert">
      {{ state.error.message }}
      <button v-if="state.error.conflict" type="button" @click="controller?.refresh()">Refresh latest</button>
    </div>
    <div class="suc-grid">
      <div class="suc-column">
        <section class="suc-panel" aria-labelledby="suc-upload-label">
          <div class="suc-section-heading"><div><p class="suc-eyebrow">Step 01</p><h3 id="suc-upload-label">Upload documents</h3></div>
            <span class="suc-chip">Private until published</span></div>
          <DocumentUploadDropzone v-if="queue" :queue="queue" :disabled="!state.capabilities.canManage" />
          <p class="suc-hint">New uploads are staged and scanned. You must separately activate a ready revision and publish its document.</p>
        </section>
        <section class="suc-panel" aria-labelledby="suc-doc-list-label">
          <div class="suc-section-heading"><div><p class="suc-eyebrow">Step 02</p><h3 id="suc-doc-list-label">Organize documents</h3></div>
            <span class="suc-chip">{{ state.documents.length }} records</span></div>
          <label class="suc-search"><span class="suc-visually-hidden">Search by title, category or description</span>
            <input v-model="search" type="search" placeholder="Find a document…" autocomplete="off" /></label>
          <div v-if="!state.loading && !visibleDocuments.length" class="suc-empty" role="status">
            {{ state.documents.length?'No documents match this search.':'No documents added. Upload a PDF, DOCX or XLSX to begin.' }}
          </div>
          <ul v-else class="suc-doc-list">
            <li v-for="doc in visibleDocuments" :key="doc.id">
              <button type="button" class="suc-doc" :class="{'suc-selected':selectedId===doc.id}" :aria-expanded="selectedId===doc.id"
                @click="select(doc)">
                <span class="suc-doc-symbol" aria-hidden="true">▤</span>
                <span class="suc-doc-text"><strong>{{ doc.title }}</strong><small>{{ doc.category||'Uncategorized' }} · {{ doc.revisions.length }} version(s)</small></span>
                <span class="suc-doc-badge" :class="{'suc-public':doc.publication==='published'&&doc.visibility==='public'}">{{ doc.publication }} · {{ doc.visibility }}</span>
              </button>
            </li>
          </ul>
        </section>
      </div>
      <section class="suc-panel suc-detail" aria-labelledby="suc-detail-heading">
        <div class="suc-section-heading"><div><p class="suc-eyebrow">Step 03</p><h3 id="suc-detail-heading">Inspect &amp; publish</h3></div></div>
        <div v-if="!currentDocument" class="suc-detail-empty"><span aria-hidden="true">◫</span>
          <strong>Choose a document</strong><p>Select an entry to edit metadata, inspect processing, activate a revision or manage publication.</p></div>
        <div v-else class="suc-detail-body">
          <div class="suc-document-header">
            <div><h4>{{ currentDocument.title }}</h4><p>{{ currentDocument.description||'No description added yet.' }}</p></div>
            <span class="suc-chip">{{ currentDocument.visibility }}</span>
          </div>
          <div class="suc-detail-buttons">
            <button type="button" class="suc-subtle" :disabled="state.busyIds.has(currentDocument.id)"
              @click="editingId=editingId===currentDocument.id?null:currentDocument.id">
              {{ editingId===currentDocument.id?'Hide editor':'Edit details' }}
            </button>
          </div>
          <DocumentMetadataEditor v-if="editingId===currentDocument.id" :document="currentDocument"
            :busy="state.busyIds.has(currentDocument.id)" :can-publish="state.capabilities.canPublish"
            @save="save" @cancel="editingId=null" />
          <DocumentRevisionTimeline :document="currentDocument" :busy="state.busyIds.has(currentDocument.id)"
            :preview-href="previewHref" :preview-open="openPreview"
            @activate="revisionId=>controller?.activate(currentDocument!.id,revisionId)"
            @replace="stageReplacement" />
          <section class="suc-publication" aria-label="Document publication controls">
            <h4>Publication controls</h4>
            <p>Publishing a document only exposes its active, safe PDF preview when the parent use case is also published. Audience visibility is configured above.</p>
            <div class="suc-publication-row">
              <span class="suc-chip">{{ currentDocument.publication }}</span>
              <template v-if="state.capabilities.canPublish">
                <button v-if="currentDocument.publication==='draft'" type="button" class="suc-gold"
                  :disabled="!readyForPublication(currentDocument)||state.busyIds.has(currentDocument.id)"
                  @click="publication(currentDocument,'published')">
                  {{ publishConfirm===currentDocument.id?'Confirm publication':'Publish document' }}
                </button>
                <button v-if="publishConfirm===currentDocument.id" type="button" class="suc-subtle" @click="publishConfirm=null">Cancel</button>
                <button v-if="currentDocument.publication==='archived'" type="button" class="suc-subtle"
                  :disabled="state.busyIds.has(currentDocument.id)" @click="publication(currentDocument,'draft')">Restore draft</button>
                <button v-if="currentDocument.publication==='published'" type="button" class="suc-subtle"
                  :disabled="state.busyIds.has(currentDocument.id)" @click="publication(currentDocument,'draft')">Unpublish</button>
              </template>
            </div>
            <p v-if="currentDocument.publication!=='published'&&!readyForPublication(currentDocument)" class="suc-hint">A clean, ready revision must be activated before publication becomes available.</p>
          </section>
        </div>
      </section>
    </div>
    <p class="suc-footer-note">The existing platform's Keycloak identity, tenant permissions and administrative audit remain authoritative. This interface does not change platform authentication.</p>
  </section>
</template>

<style scoped>
.suc-root{--s-bg:#071824;--s-panel:#0b2433;--s-border:#29546a;--s-muted:#a7c2cf;--s-gold:#f5be44;background:linear-gradient(155deg,#071724,#0a2231);color:#f3f8fb;font-family:Inter,'Segoe UI',Arial,sans-serif;padding:25px;border:1px solid #264a5d;border-radius:20px;line-height:1.45;box-sizing:border-box}.suc-root *{box-sizing:border-box}.suc-header{display:flex;justify-content:space-between;gap:18px;align-items:flex-start;margin-bottom:18px}.suc-header-title h2{font-size:clamp(24px,2.8vw,34px);letter-spacing:-.025em;margin:3px 0 8px}.suc-header-title>p:last-child{font-size:13px;color:#b8ceda;max-width:680px}.suc-header-title strong{color:#fff}.suc-eyebrow{text-transform:uppercase;letter-spacing:.16em;color:var(--s-gold);font-size:10px;font-weight:850;margin:0}.suc-refresh{white-space:nowrap;border:1px solid #5b8295;background:#102e40;color:#e9f6fb;border-radius:8px;padding:10px 12px;font-size:12px;font-weight:700;cursor:pointer}.suc-refresh:disabled{opacity:.6}.suc-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:15px}.suc-stats>div{border:1px solid var(--s-border);background:#0e2a39;border-radius:10px;padding:13px 15px;display:grid;gap:2px}.suc-stats strong{color:#ffce63;font-size:26px}.suc-stats span{font-size:11px;color:var(--s-muted)}.suc-grid{display:grid;grid-template-columns:minmax(0,.94fr) minmax(0,1.06fr);gap:13px}.suc-column{min-width:0;display:grid;gap:13px;align-content:start}.suc-panel{min-width:0;border:1px solid var(--s-border);background:linear-gradient(165deg,#102c3a,#091f2b);border-radius:14px;padding:16px}.suc-section-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}.suc-section-heading h3{font-size:18px;margin:4px 0 0}.suc-chip{font-size:10px;color:#d2eaf7;background:#153646;border:1px solid #376579;padding:5px 8px;border-radius:999px;white-space:nowrap}.suc-hint,.suc-footer-note{font-size:11px;color:#a9c1cd;line-height:1.55}.suc-hint{margin:10px 0 0}.suc-footer-note{margin:18px 0 0}.suc-notice{border:1px solid #ad7b2d;background:#40321d;border-radius:9px;color:#ffe5ad;padding:12px;font-size:12px;margin:0 0 13px}.suc-error{border:1px solid #af514d;background:#3a2027;color:#ffd3c8;border-radius:10px;padding:12px;margin-bottom:13px;font-size:12px}.suc-error button{margin-left:12px;text-decoration:underline;color:#fff;background:none;border:0;cursor:pointer}.suc-search input{background:#081e2c;border:1px solid #3b687d;color:#f5faff;border-radius:9px;padding:10px 12px;width:100%;font-size:13px}.suc-doc-list{list-style:none;margin:12px 0 0;padding:0;display:grid;gap:8px}.suc-doc{width:100%;border:1px solid #31596b;background:#0c2534;border-radius:10px;padding:11px;display:flex;align-items:center;gap:10px;text-align:left;color:inherit;cursor:pointer}.suc-doc:hover,.suc-selected{border-color:#e6b853;background:#143547}.suc-doc-symbol{font-size:23px;color:#ffcb64}.suc-doc-text{flex:1;min-width:0;display:grid;gap:4px}.suc-doc-text strong{font-size:12px;overflow-wrap:anywhere}.suc-doc-text small{font-size:10px;color:#aac5d5}.suc-doc-badge{font-size:10px;color:#d0daea;max-width:120px;text-align:right;white-space:normal}.suc-public{color:#87e4b5}.suc-empty,.suc-detail-empty{padding:25px 12px;text-align:center;color:#a7bec9;font-size:12px}.suc-detail-empty{min-height:260px;display:flex;align-items:center;flex-direction:column;justify-content:center;gap:10px}.suc-detail-empty span{font-size:45px;color:#507b90}.suc-detail-empty strong{font-size:16px;color:#e8f4fc}.suc-detail-empty p{max-width:290px;line-height:1.55}.suc-detail-body{display:grid;gap:15px}.suc-document-header{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}.suc-document-header h4{font-size:17px;margin:0 0 5px}.suc-document-header p{color:#acc7d6;font-size:12px;margin:0;overflow-wrap:anywhere}.suc-detail-buttons{display:flex;justify-content:flex-end}.suc-subtle{color:#e9f5fb;background:#113144;border:1px solid #55778a;border-radius:7px;padding:8px 12px;font-size:11px;font-weight:700;cursor:pointer}.suc-publication{padding:15px;background:#102e3d;border:1px solid #395f73;border-radius:11px}.suc-publication h4{margin:0 0 6px;font-size:14px}.suc-publication p{font-size:11px;color:#b2cad6;line-height:1.55}.suc-publication-row{display:flex;align-items:center;justify-content:flex-start;gap:10px;flex-wrap:wrap;margin-top:13px}.suc-gold{border:1px solid #f9cf66;color:#10232d;background:#ffcb5d;border-radius:8px;padding:8px 12px;font-size:11px;font-weight:800;cursor:pointer}.suc-gold:disabled,.suc-subtle:disabled{opacity:.5;cursor:not-allowed}.suc-visually-hidden{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}button:focus-visible,input:focus-visible{outline:3px solid #4ed6ff;outline-offset:2px}
@media(max-width:1040px){.suc-grid{grid-template-columns:1fr}.suc-stats{grid-template-columns:repeat(3,1fr)}}@media(max-width:600px){.suc-root{padding:14px}.suc-header{flex-direction:column}.suc-stats{grid-template-columns:1fr}.suc-panel{padding:12px}.suc-doc{flex-wrap:wrap}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style>

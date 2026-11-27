<script setup lang="ts">
import { computed } from 'vue'
import type { DocumentUrlBuilder, RagDocumentSummary } from '../types'
import { isViewable } from '../utils/documents'
import PanelShell from './PanelShell.vue'
import StatusPill from './StatusPill.vue'

const props = defineProps<{
  documents: RagDocumentSummary[] | null
  vcppsId: string
  error?: string | null
  loading?: boolean
  disabled?: boolean
  documentUrl?: DocumentUrlBuilder
  /** Offer the approve action (a Tenant Admin session). The server checks the role again. */
  canApprove?: boolean
  approving?: boolean
  approvalMessage?: { tone: 'positive' | 'warning' | 'danger'; text: string } | null
}>()
const emit = defineEmits<{ (e: 'reload'): void; (e: 'approve', docId: string, approved: boolean): void }>()

type Tone = 'positive' | 'warning' | 'danger' | 'info' | 'muted'
const searchableCount = computed(() => props.documents?.filter(x => x.searchable).length ?? 0)

function statusTone(status: string): Tone {
  if (status === 'indexed') return 'positive'
  if (status === 'failed') return 'danger'
  if (status === 'archived' || status === 'superseded') return 'muted'
  return 'info'
}
function approvalTone(status?: string | null): Tone {
  if (status === 'approved') return 'positive'
  if (status === 'rejected') return 'danger'
  return status ? 'warning' : 'muted'
}
const SOURCE_LABELS: Record<string, string> = { vcpps: 'vCPPS', erp: 'ERP' }
const APPROVAL_SOURCE_LABELS: Record<string, string> = { platform: 'vCPPS platform', erp: 'ERP', ingest_cli: 'ingestion command' }
function sourceLabel(document: RagDocumentSummary): string {
  const source = document.source_system || 'vcpps'
  return SOURCE_LABELS[source] ?? source
}
/** "by <approver> (<role>) · <date> · <where recorded>"; empty when nothing is recorded. */
function approvalDetail(document: RagDocumentSummary): string {
  if (document.approval_status !== 'approved') return ''
  const approver = document.approved_by_name || document.approved_by
  const who = approver ? `by ${approver}${document.approved_by_role ? ` (${document.approved_by_role})` : ''}` : ''
  const when = document.approved_at ? document.approved_at.slice(0, 10) : ''
  const where = document.approval_source ? APPROVAL_SOURCE_LABELS[document.approval_source] ?? document.approval_source : ''
  return [who, when, where].filter(Boolean).join(' · ')
}
/** Approval of vCPPS documents is recorded in the platform; ERP documents are governed in the ERP. */
function approvable(document: RagDocumentSummary): boolean {
  return Boolean(props.canApprove) && (document.source_system || 'vcpps') === 'vcpps'
}
function requestApproval(document: RagDocumentSummary) {
  const approved = document.approval_status !== 'approved'
  const name = document.title || document.filename || document.doc_id
  const question = approved
    ? `Approve "${name}" for AI use? The approval is recorded in the vCPPS platform under your name.`
    : `Withdraw the AI approval of "${name}"? It leaves AI search.`
  if (globalThis.confirm?.(question) === false) return
  emit('approve', document.doc_id, approved)
}
function fileUrl(document: RagDocumentSummary): string | null {
  return isViewable(document) ? props.documentUrl?.(document.doc_id, props.vcppsId) ?? null : null
}
</script>

<template>
  <PanelShell title="Documents" subtitle="Document register for the selected vCPPS: where it was uploaded, ingestion status, who approved it for AI use and whether a document is searchable.">
    <template #actions>
      <StatusPill v-if="documents" :label="`${searchableCount}/${documents.length} SEARCHABLE`" :tone="searchableCount ? 'positive' : 'muted'" />
      <button type="button" class="reload" :disabled="disabled || loading" @click="emit('reload')">Reload</button>
    </template>
    <div v-if="approvalMessage" :class="['approval-message', `approval-message--${approvalMessage.tone}`]" role="status">{{ approvalMessage.text }}</div>
    <div v-if="error" class="empty-state empty-state--error" role="status">The document register is not available. {{ error }}</div>
    <div v-else-if="!documents" class="empty-state">{{ loading ? 'Loading documents…' : 'Documents have not been loaded for this vCPPS.' }}</div>
    <div v-else-if="!documents.length" class="empty-state">No documents are registered for this vCPPS.</div>
    <div v-else class="documents-scroll">
      <table class="documents-table">
        <thead>
          <tr><th>Document</th><th>Source</th><th>Type</th><th>Version</th><th>Pages</th><th>Chunks</th><th>Status</th><th>Approval</th><th>Searchable</th><th>File</th></tr>
        </thead>
        <tbody>
          <tr v-for="document in documents" :key="document.doc_id">
            <td class="title"><strong>{{ document.title || document.filename || document.doc_id }}</strong><code>{{ document.doc_id }}</code></td>
            <td>{{ sourceLabel(document) }}</td>
            <td>{{ document.doc_type || '—' }}</td>
            <td>{{ document.doc_version || '—' }}</td>
            <td>{{ document.page_count ?? '—' }}</td>
            <td>{{ document.chunk_count ?? '—' }}</td>
            <td><StatusPill :label="document.status.toUpperCase()" :tone="statusTone(document.status)" /><small v-if="document.failure_code">{{ document.failure_code }}</small><small v-if="document.ocr" title="The text was read from page images by OCR and can contain reading errors.">OCR text</small></td>
            <td>
              <StatusPill :label="(document.approval_status || 'unknown').toUpperCase()" :tone="approvalTone(document.approval_status)" /><small v-if="approvalDetail(document)" class="note">{{ approvalDetail(document) }}</small>
              <button v-if="approvable(document)" type="button" class="approve" :disabled="disabled || approving"
                      :aria-label="`${document.approval_status === 'approved' ? 'Withdraw AI approval of' : 'Approve for AI use:'} ${document.title || document.filename || document.doc_id}`"
                      @click="requestApproval(document)">{{ document.approval_status === 'approved' ? 'Withdraw' : 'Approve for AI' }}</button>
            </td>
            <td>{{ document.searchable ? 'Yes' : 'No' }}</td>
            <td>
              <a v-if="fileUrl(document)" :href="fileUrl(document)!" target="_blank" rel="noopener noreferrer">Open PDF</a>
              <span v-else class="muted">—</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </PanelShell>
</template>

<style scoped>
.empty-state { padding:22px 8px; color:#70889a; text-align:center; font-size:10px; }
.empty-state--error { color:#e7c879; }
.reload { height:26px; border:1px solid rgba(104,150,182,.23); border-radius:7px; padding:0 9px; background:rgba(23,53,73,.66); color:#9fb4c2; font:700 8px/1 var(--wb-font); cursor:pointer; }
.reload:disabled { opacity:.36; cursor:not-allowed; }
.documents-scroll { max-height:360px; overflow:auto; }
.documents-table { width:100%; border-collapse:collapse; font-size:9px; color:#aebfca; }
th { position:sticky; top:0; padding:6px 8px; background:#0b2236; color:#718da1; font-size:7px; font-weight:850; letter-spacing:.07em; text-transform:uppercase; text-align:left; }
td { padding:7px 8px; border-top:1px solid rgba(111,154,187,.1); vertical-align:top; }
.title { display:grid; gap:3px; min-width:160px; }
.title strong { color:#dceaf2; font-size:9px; }
code { color:#647e92; font:650 7px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace; word-break:break-all; }
small { display:block; margin-top:3px; color:#e199a4; font-size:7px; }
small.note { color:#8fa6b6; }
a { color:#6fd6f5; font-weight:700; text-decoration:none; }
a:hover { text-decoration:underline; }
.muted { color:#587084; }
.approve { margin-top:5px; height:22px; border:1px solid rgba(111,214,245,.35); border-radius:6px; padding:0 8px; background:rgba(23,53,73,.66); color:#bfe9f7; font:700 8px/1 var(--wb-font); cursor:pointer; }
.approve:disabled { opacity:.36; cursor:not-allowed; }
.approval-message { margin:0 0 8px; padding:7px 9px; border-radius:7px; font-size:9px; }
.approval-message--positive { background:rgba(46,125,50,.18); color:#9fdca3; }
.approval-message--warning { background:rgba(201,162,39,.16); color:#e7c879; }
.approval-message--danger { background:rgba(225,153,164,.14); color:#e199a4; }
</style>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  fetchPublicEmbedPolicy,
  fetchPublicStarterDetail,
  publicPreviewUrl,
  type PublicStarterDetail,
  type PublicStarterDocument,
} from '../../features/starter-documents/publicApi'
import { isEmbedParentAllowed } from '../../features/starter-documents/embedGuard'

const route = useRoute()
const loading = ref(true)
const error = ref('')
const blocked = ref(false)
const detail = ref<PublicStarterDetail | null>(null)
const selectedId = ref<string | null>(null)
const allowedOrigins = ref<string[]>(['https://tiemaccorporation.com'])

const templateId = computed(() => String(route.params.templateId || '').trim())
const selectedDoc = computed(() =>
  detail.value?.documents.find((d) => d.id === selectedId.value) || null
)
const previewSrc = computed(() => {
  if (!detail.value || !selectedDoc.value) return ''
  return publicPreviewUrl(detail.value.templateId, selectedDoc.value.id)
})

async function load() {
  loading.value = true
  error.value = ''
  blocked.value = false
  detail.value = null
  selectedId.value = null
  try {
    const policy = await fetchPublicEmbedPolicy().catch(() => null)
    if (policy?.allowedOrigins?.length) allowedOrigins.value = policy.allowedOrigins
    if (!isEmbedParentAllowed(allowedOrigins.value)) {
      blocked.value = true
      error.value = 'Embedding is not allowed from this website.'
      return
    }
    if (!templateId.value) {
      error.value = 'Missing starter id.'
      return
    }
    detail.value = await fetchPublicStarterDetail(templateId.value)
    selectedId.value = detail.value.documents[0]?.id || null
  } catch (e: unknown) {
    const err = e as { message?: string }
    error.value = err.message || 'Could not load embed view.'
  } finally {
    loading.value = false
  }
}

function selectDoc(doc: PublicStarterDocument) {
  selectedId.value = doc.id
}

onMounted(load)
watch(templateId, load)
</script>

<template>
  <div class="min-h-screen bg-white text-slate-900">
    <div v-if="loading" class="p-4 text-sm text-slate-500">Loading…</div>
    <div v-else-if="error" class="p-4 text-sm text-red-700">{{ error }}</div>
    <div v-else-if="detail" class="flex min-h-screen flex-col">
      <header class="border-b border-slate-200 px-3 py-2">
        <p class="text-[10px] uppercase tracking-wide text-slate-400">TAAIB Industry Starter</p>
        <h1 class="text-base font-semibold text-slate-900">{{ detail.title }}</h1>
      </header>
      <div class="flex min-h-0 flex-1 flex-col gap-2 p-2 sm:flex-row">
        <nav class="shrink-0 space-y-1 sm:w-48">
          <button
            v-for="doc in detail.documents"
            :key="doc.id"
            type="button"
            class="block w-full rounded border px-2 py-1.5 text-left text-xs"
            :class="selectedId === doc.id ? 'border-amber-500 bg-amber-50' : 'border-slate-200'"
            @click="selectDoc(doc)"
          >
            {{ doc.title }}
          </button>
        </nav>
        <div class="min-h-[320px] flex-1 overflow-hidden rounded border border-slate-200">
          <iframe
            v-if="previewSrc && !blocked"
            :key="previewSrc"
            :src="previewSrc"
            title="Embedded document preview"
            class="h-full min-h-[320px] w-full"
          />
          <p v-else class="p-4 text-xs text-slate-500">No preview.</p>
        </div>
      </div>
    </div>
  </div>
</template>

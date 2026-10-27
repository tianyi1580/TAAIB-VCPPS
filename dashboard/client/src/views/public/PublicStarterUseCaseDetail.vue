<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  fetchPublicStarterDetail,
  publicPreviewUrl,
  type PublicStarterDetail,
  type PublicStarterDocument,
} from '../../features/starter-documents/publicApi'

const route = useRoute()
const router = useRouter()
const loading = ref(true)
const error = ref('')
const disabled = ref(false)
const detail = ref<PublicStarterDetail | null>(null)
const selectedId = ref<string | null>(null)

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
  disabled.value = false
  detail.value = null
  selectedId.value = null
  if (!templateId.value) {
    error.value = 'Missing starter id.'
    loading.value = false
    return
  }
  try {
    detail.value = await fetchPublicStarterDetail(templateId.value)
    selectedId.value = detail.value.documents[0]?.id || null
  } catch (e: unknown) {
    const err = e as { code?: string; message?: string }
    if (err.code === 'PUBLIC_PUBLISHING_DISABLED' || err.code === 'HTTP_404') {
      disabled.value = true
      error.value = 'This starter is not available publicly.'
    } else {
      error.value = err.message || 'Could not load starter.'
    }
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
  <div class="min-h-screen bg-slate-950 text-slate-100">
    <header class="border-b border-slate-800 bg-slate-900/80">
      <div class="mx-auto max-w-6xl px-4 py-5">
        <button
          type="button"
          class="text-xs text-amber-400 hover:underline"
          @click="router.push('/public/starter-use-cases')"
        >
          ← All starters
        </button>
        <h1 class="mt-2 text-2xl font-semibold text-white">
          {{ detail?.title || (loading ? 'Loading…' : 'Starter use case') }}
        </h1>
        <p v-if="detail?.description" class="mt-2 max-w-3xl text-sm text-slate-400">{{ detail.description }}</p>
      </div>
    </header>

    <main class="mx-auto max-w-6xl px-4 py-6">
      <div v-if="loading" class="text-sm text-slate-400">Loading…</div>
      <div v-else-if="error" class="rounded-md border border-slate-700 bg-slate-900 px-4 py-3 text-sm">
        {{ error }}
        <p v-if="disabled" class="mt-2 text-xs text-slate-500">Public publishing may be disabled or this starter is not published.</p>
      </div>
      <div v-else-if="detail" class="grid gap-6 lg:grid-cols-[280px_1fr]">
        <aside class="space-y-2">
          <h2 class="text-xs font-semibold uppercase tracking-wide text-slate-500">Documents</h2>
          <p v-if="!detail.documents.length" class="text-sm text-slate-400">No public documents.</p>
          <button
            v-for="doc in detail.documents"
            :key="doc.id"
            type="button"
            class="block w-full rounded-md border px-3 py-2 text-left text-sm"
            :class="selectedId === doc.id
              ? 'border-amber-500/60 bg-slate-800 text-white'
              : 'border-slate-800 bg-slate-900/50 text-slate-300 hover:border-slate-600'"
            @click="selectDoc(doc)"
          >
            <span class="font-medium">{{ doc.title }}</span>
            <span class="mt-0.5 block text-xs text-slate-500">{{ doc.category }}</span>
          </button>
        </aside>

        <section class="min-h-[70vh] rounded-lg border border-slate-800 bg-slate-900/40">
          <div v-if="!selectedDoc" class="flex h-full items-center justify-center p-8 text-sm text-slate-500">
            Select a document to preview.
          </div>
          <div v-else class="flex h-full min-h-[70vh] flex-col">
            <div class="flex items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
              <div>
                <h3 class="font-medium text-white">{{ selectedDoc.title }}</h3>
                <p v-if="selectedDoc.description" class="text-xs text-slate-500">{{ selectedDoc.description }}</p>
              </div>
              <a
                :href="previewSrc"
                target="_blank"
                rel="noopener noreferrer"
                class="shrink-0 rounded bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-500"
              >
                Open PDF
              </a>
            </div>
            <iframe
              :key="previewSrc"
              :src="previewSrc"
              title="Document preview"
              class="w-full flex-1 bg-slate-950"
            />
          </div>
        </section>
      </div>
    </main>
  </div>
</template>

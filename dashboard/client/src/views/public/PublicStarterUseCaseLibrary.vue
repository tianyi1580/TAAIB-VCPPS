<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  fetchPublicStarterCatalog,
  type PublicStarterSummary,
} from '../../features/starter-documents/publicApi'

const router = useRouter()
const loading = ref(true)
const error = ref('')
const disabled = ref(false)
const items = ref<PublicStarterSummary[]>([])

onMounted(async () => {
  loading.value = true
  error.value = ''
  disabled.value = false
  try {
    items.value = await fetchPublicStarterCatalog()
  } catch (e: unknown) {
    const err = e as { code?: string; message?: string }
    if (err.code === 'PUBLIC_PUBLISHING_DISABLED' || err.code === 'HTTP_404') {
      disabled.value = true
      error.value = 'Public starter documents are not available yet.'
    } else {
      error.value = err.message || 'Could not load starter use cases.'
    }
  } finally {
    loading.value = false
  }
})

function openStarter(item: PublicStarterSummary) {
  router.push(`/public/starter-use-cases/${encodeURIComponent(item.templateId)}`)
}
</script>

<template>
  <div class="min-h-screen bg-slate-950 text-slate-100">
    <header class="border-b border-slate-800 bg-slate-900/80">
      <div class="mx-auto max-w-5xl px-4 py-6">
        <p class="text-xs uppercase tracking-widest text-amber-400/90">TAAIB — vCPPS</p>
        <h1 class="mt-1 text-2xl font-semibold text-white">Industry Starter documents</h1>
        <p class="mt-2 max-w-2xl text-sm text-slate-400">
          Read-only library of published starter packs (PDF previews). This is separate from simulation AAS handover documents.
        </p>
      </div>
    </header>

    <main class="mx-auto max-w-5xl px-4 py-8">
      <div v-if="loading" class="text-sm text-slate-400">Loading…</div>
      <div v-else-if="error" class="rounded-md border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-slate-200">
        {{ error }}
        <p v-if="disabled" class="mt-2 text-xs text-slate-500">Public publishing is off until UAT sign-off.</p>
      </div>
      <div v-else-if="!items.length" class="text-sm text-slate-400">No published starter use cases yet.</div>
      <ul v-else class="space-y-3">
        <li
          v-for="item in items"
          :key="item.templateId"
          class="cursor-pointer rounded-lg border border-slate-800 bg-slate-900/60 px-4 py-4 hover:border-amber-500/40"
          @click="openStarter(item)"
        >
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="text-lg font-medium text-white">{{ item.title }}</h2>
              <p v-if="item.description" class="mt-1 text-sm text-slate-400 line-clamp-2">{{ item.description }}</p>
              <p class="mt-2 text-xs text-slate-500">
                {{ item.documentCount }} document{{ item.documentCount === 1 ? '' : 's' }}
                <span v-if="item.publishedAt"> · published {{ new Date(item.publishedAt).toLocaleDateString() }}</span>
              </p>
            </div>
            <span class="shrink-0 text-sm text-amber-400">View →</span>
          </div>
        </li>
      </ul>
    </main>
  </div>
</template>

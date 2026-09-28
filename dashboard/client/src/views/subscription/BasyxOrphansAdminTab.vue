<script setup lang="ts">
import { computed, ref } from 'vue';
import { adminApi } from '../../api/subscriptionApi';

const props = defineProps<{
  canWrite: boolean;
}>();

const emit = defineEmits<{
  flash: [payload: { message: string; type?: 'ok' | 'err' }];
}>();

interface OrphanShell {
  id: string;
  encodedId: string;
  idShort: string;
  displayName: string;
  submodelCount: number;
}

const loading = ref(false);
const deleting = ref(false);
const scanned = ref(false);
const summary = ref<{
  totalShells?: number;
  liveShellIds?: number;
  orphanCount?: number;
  skippedLive?: number;
  skippedUnrelated?: number;
  basyxBaseUrl?: string;
} | null>(null);
const orphans = ref<OrphanShell[]>([]);
const selected = ref<Record<string, boolean>>({});

const selectedIdList = computed(() =>
  orphans.value.filter((o) => selected.value[o.encodedId]).map((o) => o.encodedId),
);

function flash(message: string, type: 'ok' | 'err' = 'ok') {
  emit('flash', { message, type });
}

async function load() {
  if (!props.canWrite) {
    flash('Write admin required to scan BaSyx orphans', 'err');
    return;
  }
  loading.value = true;
  try {
    const r = await adminApi.scanBasyxOrphans();
    summary.value = {
      totalShells: r.totalShells,
      liveShellIds: r.liveShellIds,
      orphanCount: r.orphanCount,
      skippedLive: r.skippedLive,
      skippedUnrelated: r.skippedUnrelated,
      basyxBaseUrl: r.basyxBaseUrl,
    };
    orphans.value = Array.isArray(r.orphans) ? r.orphans : [];
    selected.value = {};
    scanned.value = true;
    flash(`Scan done: ${orphans.value.length} orphan shell(s)`);
  } catch (err: any) {
    flash(err?.response?.data?.message || err.message || 'Scan failed', 'err');
  } finally {
    loading.value = false;
  }
}

function toggleAll(on: boolean) {
  const next: Record<string, boolean> = {};
  if (on) {
    for (const o of orphans.value) next[o.encodedId] = true;
  }
  selected.value = next;
}

async function deleteSelected() {
  const ids = selectedIdList.value;
  if (!ids.length) {
    flash('Select at least one orphan', 'err');
    return;
  }
  if (
    !confirm(
      `Delete ${ids.length} orphan BaSyx shell(s) and their submodels?\n\nLive simulations (any user) and Industry Starters are never deleted.`,
    )
  ) {
    return;
  }
  deleting.value = true;
  try {
    const r = await adminApi.deleteBasyxOrphans(ids);
    flash(`Deleted ${r.deleted}/${r.requested} orphan shell(s)` + (r.failed ? `, ${r.failed} failed` : ''));
    await load();
  } catch (err: any) {
    flash(err?.response?.data?.message || err.message || 'Delete failed', 'err');
  } finally {
    deleting.value = false;
  }
}

defineExpose({ load });
</script>

<template>
  <div>
    <h2 class="font-semibold mb-2 text-[#ECBE41]">BaSyx orphan AAS</h2>
    <p class="text-sm text-gray-400 mb-3">
      Shells in BaSyx that are <span class="text-gray-200">not</span> referenced by any Mongo
      SimulationHistory / vCPPS (any tenant), and are not an Industry Starter source.
      Scan is dry-run only — nothing is deleted until you confirm.
    </p>

    <div class="mb-4 flex flex-wrap gap-2 items-center">
      <button
        class="px-3 py-1 bg-gray-700 rounded text-sm hover:bg-gray-600 disabled:opacity-50"
        :disabled="loading || !canWrite"
        @click="load"
      >
        {{ loading ? 'Scanning…' : 'Scan orphans' }}
      </button>
      <button
        class="px-3 py-1 bg-red-800/80 rounded text-sm hover:bg-red-700 disabled:opacity-50"
        :disabled="deleting || loading || !canWrite || !selectedIdList.length"
        @click="deleteSelected"
      >
        {{ deleting ? 'Deleting…' : 'Delete selected' }}
      </button>
      <button
        v-if="orphans.length"
        class="px-3 py-1 bg-gray-800 rounded text-xs text-gray-300 hover:bg-gray-700"
        @click="toggleAll(true)"
      >Select all</button>
      <button
        v-if="orphans.length"
        class="px-3 py-1 bg-gray-800 rounded text-xs text-gray-300 hover:bg-gray-700"
        @click="toggleAll(false)"
      >Clear</button>
    </div>

    <div v-if="summary" class="text-xs text-gray-400 mb-4 bg-gray-800/60 border border-gray-700 rounded p-3 space-y-1">
      <p>BaSyx: <span class="font-mono text-gray-300">{{ summary.basyxBaseUrl }}</span></p>
      <p>
        Shells scanned: <span class="text-gray-200">{{ summary.totalShells }}</span>
        · Live IDs in Mongo: <span class="text-gray-200">{{ summary.liveShellIds }}</span>
        · Orphans: <span class="text-amber-300">{{ summary.orphanCount }}</span>
      </p>
      <p>
        Skipped (still live): {{ summary.skippedLive }}
        · Skipped (unrelated AAS): {{ summary.skippedUnrelated }}
      </p>
    </div>

    <div v-if="scanned" class="overflow-x-auto rounded border border-gray-700">
      <table class="w-full text-sm">
        <thead class="bg-gray-800 text-gray-400">
          <tr>
            <th class="p-2 w-8"></th>
            <th class="p-2 text-left">Display name</th>
            <th class="p-2 text-left">idShort</th>
            <th class="p-2 text-left">Submodels</th>
            <th class="p-2 text-left">Shell id</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="o in orphans" :key="o.encodedId" class="border-t border-gray-700 align-top">
            <td class="p-2">
              <input v-model="selected[o.encodedId]" type="checkbox" class="accent-[#ECBE41]" />
            </td>
            <td class="p-2 text-gray-200">{{ o.displayName || '—' }}</td>
            <td class="p-2 font-mono text-xs text-gray-300">{{ o.idShort || '—' }}</td>
            <td class="p-2 text-xs text-gray-400">{{ o.submodelCount }}</td>
            <td class="p-2 font-mono text-[11px] text-gray-500 break-all">{{ o.id }}</td>
          </tr>
          <tr v-if="!orphans.length">
            <td colspan="5" class="p-4 text-center text-gray-500">No orphan simulation shells found.</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

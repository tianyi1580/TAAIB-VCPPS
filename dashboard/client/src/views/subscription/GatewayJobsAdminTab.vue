<script setup lang="ts">
import { computed, ref } from 'vue';
import { adminApi } from '../../api/subscriptionApi';

const props = defineProps<{
  canWrite: boolean;
}>();

const emit = defineEmits<{
  flash: [payload: { message: string; type?: 'ok' | 'err' }];
}>();

interface GatewayJobRow {
  jobId: string;
  status: string;
  tenantId?: string;
  companyId?: string;
  vcppsId?: string;
  simulationId?: string;
  totalTasks?: number;
  ageDays?: number;
  active?: boolean;
  simLive?: boolean;
  orphaned?: boolean;
  stuckActiveOrphan?: boolean;
  eligible?: boolean;
  blockReason?: string | null;
  completedAt?: string | null;
  updatedAt?: string | null;
}

const loading = ref(false);
const purging = ref(false);
const scanned = ref(false);
/** Default safest: only jobs whose simulation/vCPPS is already gone from Mongo. */
const onlyOrphaned = ref(true);
/** Override: allow deleting stuck ACTIVE jobs with no live sim (old B1 / smoke tests). */
const allowStuckActive = ref(false);
/** Min age for eligibility (use ≥7–30 for stuck-active override). */
const minAgeDays = ref(0);
const summary = ref<{
  totalJobs?: number;
  activeCount?: number;
  terminalLiveCount?: number;
  orphanCount?: number;
  stuckActiveOrphanCount?: number;
  eligibleCount?: number;
} | null>(null);
const jobs = ref<GatewayJobRow[]>([]);
const selected = ref<Record<string, boolean>>({});

const eligibleJobs = computed(() => jobs.value.filter((j) => j.eligible));
const selectedIdList = computed(() =>
  eligibleJobs.value.filter((j) => selected.value[j.jobId]).map((j) => j.jobId),
);
const selectedHasStuckActive = computed(() =>
  eligibleJobs.value.some((j) => selected.value[j.jobId] && j.active),
);

function flash(message: string, type: 'ok' | 'err' = 'ok') {
  emit('flash', { message, type });
}

async function load() {
  if (!props.canWrite) {
    flash('Write admin required to scan gateway jobs', 'err');
    return;
  }
  loading.value = true;
  try {
    const r = await adminApi.scanGatewayJobs({
      minAgeDays: minAgeDays.value,
      onlyOrphaned: onlyOrphaned.value,
      allowStuckActive: allowStuckActive.value,
    });
    summary.value = r.summary || null;
    jobs.value = Array.isArray(r.jobs) ? r.jobs : [];
    selected.value = {};
    scanned.value = true;
    flash(
      `Scan: ${r.summary?.eligibleCount ?? 0} eligible / ${r.summary?.totalJobs ?? 0} total` +
        (allowStuckActive.value ? ' (stuck-active override ON)' : '') +
        (onlyOrphaned.value ? ' · orphans only' : ''),
    );
  } catch (err: any) {
    flash(err?.response?.data?.message || err.message || 'Scan failed', 'err');
  } finally {
    loading.value = false;
  }
}

function toggleAllEligible(on: boolean) {
  const next: Record<string, boolean> = { ...selected.value };
  for (const j of eligibleJobs.value) {
    next[j.jobId] = on;
  }
  if (!on) {
    for (const j of eligibleJobs.value) delete next[j.jobId];
  }
  selected.value = next;
}

function reasonLabel(j: GatewayJobRow): string {
  if (j.eligible && j.active) return 'stuck active — override OK';
  if (j.eligible) return j.orphaned ? 'orphan — safe' : 'old terminal — OK';
  if (j.blockReason === 'active_sim_live') return 'IN USE + live sim (never)';
  if (j.blockReason === 'active_in_use') return 'IN USE (enable stuck-active override)';
  if (j.blockReason === 'sim_still_live') return 'sim still live (blocked)';
  if (j.blockReason === 'too_recent') return `too recent (< ${minAgeDays.value}d)`;
  return j.blockReason || 'blocked';
}

async function purgeSelected() {
  const ids = selectedIdList.value;
  if (!ids.length) {
    flash('Select at least one eligible job', 'err');
    return;
  }
  const stuckNote = selectedHasStuckActive.value
    ? '\n\nIncludes STUCK ACTIVE jobs (TASKS_CREATED / RAW_PERSISTED / …) with NO live simulation.'
    : '';
  if (
    !confirm(
      `Purge ${ids.length} AAS gateway job(s) and their tasks/fragments/raw payloads?${stuckNote}\n\n` +
        `Never deletes jobs whose simulation is still live AND active.\n` +
        `Does NOT delete aas_gateway_api_keys or BaSyx AAS.`,
    )
  ) {
    return;
  }
  purging.value = true;
  try {
    const r = await adminApi.purgeGatewayJobs(ids, {
      minAgeDays: minAgeDays.value,
      onlyOrphaned: onlyOrphaned.value,
      allowStuckActive: allowStuckActive.value,
    });
    flash(
      `Purged ${r.deleted}/${r.requested}` +
        (r.skipped ? `, skipped ${r.skipped}` : '') +
        (r.failed ? `, failed ${r.failed}` : ''),
    );
    await load();
  } catch (err: any) {
    flash(err?.response?.data?.message || err.message || 'Purge failed', 'err');
  } finally {
    purging.value = false;
  }
}

defineExpose({ load });
</script>

<template>
  <div>
    <h2 class="font-semibold mb-2 text-[#ECBE41]">AAS Gateway jobs (Mongo cleanup)</h2>
    <p class="text-sm text-gray-400 mb-3 max-w-3xl">
      Gateway keeps job / task / fragment / raw payload docs in Mongo for debug. Deleting a simulation
      also purges linked gateway jobs. Old B1/smoke tests often sit forever in
      <span class="text-amber-300">TASKS_CREATED</span> / <span class="text-amber-300">RAW_PERSISTED</span>
      (“IN USE” lock) even though the plant is gone — use the stuck-active override below.
    </p>

    <div class="flex flex-wrap items-end gap-3 mb-4">
      <label class="text-xs text-gray-400 flex flex-col gap-1">
        Min age (days)
        <input
          v-model.number="minAgeDays"
          type="number"
          min="0"
          class="w-24 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-sm text-gray-100"
        />
      </label>
      <label class="text-sm text-gray-300 flex items-center gap-2 cursor-pointer">
        <input v-model="onlyOrphaned" type="checkbox" class="rounded" />
        Orphans only (sim already gone)
      </label>
      <label class="text-sm text-amber-200 flex items-center gap-2 cursor-pointer">
        <input v-model="allowStuckActive" type="checkbox" class="rounded" />
        Allow stuck active (no live sim + age OK)
      </label>
      <button
        class="px-3 py-1.5 text-sm rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
        :disabled="loading || !canWrite"
        @click="load"
      >
        {{ loading ? 'Scanning…' : 'Scan' }}
      </button>
      <button
        v-if="eligibleJobs.length"
        class="px-3 py-1.5 text-sm rounded bg-gray-700 hover:bg-gray-600"
        @click="toggleAllEligible(true)"
      >
        Select eligible
      </button>
      <button
        v-if="selectedIdList.length"
        class="px-3 py-1.5 text-sm rounded bg-red-900/80 hover:bg-red-800 disabled:opacity-50"
        :disabled="purging || !canWrite"
        @click="purgeSelected"
      >
        {{ purging ? 'Purging…' : `Purge selected (${selectedIdList.length})` }}
      </button>
    </div>

    <p v-if="summary" class="text-xs text-gray-500 mb-3">
      Total: {{ summary.totalJobs }}
      · Active status: <span class="text-amber-300">{{ summary.activeCount }}</span>
      · Stuck active + no sim: <span class="text-amber-300">{{ summary.stuckActiveOrphanCount }}</span>
      · Terminal + live sim: {{ summary.terminalLiveCount }}
      · Terminal orphans: {{ summary.orphanCount }}
      · Eligible now: <span class="text-green-300">{{ summary.eligibleCount }}</span>
    </p>

    <div v-if="scanned" class="overflow-x-auto border border-gray-700 rounded">
      <table class="min-w-full text-sm">
        <thead class="bg-gray-800 text-gray-400 text-left">
          <tr>
            <th class="p-2 w-8"></th>
            <th class="p-2">Job</th>
            <th class="p-2">Status</th>
            <th class="p-2">Age</th>
            <th class="p-2">Name slug / display</th>
            <th class="p-2">Tasks</th>
            <th class="p-2">Safety</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="j in jobs"
            :key="j.jobId"
            class="border-t border-gray-700 align-top"
            :class="j.active ? 'bg-amber-950/20' : j.eligible ? '' : 'opacity-70'"
          >
            <td class="p-2">
              <input
                v-if="j.eligible"
                v-model="selected[j.jobId]"
                type="checkbox"
                class="rounded"
              />
            </td>
            <td class="p-2 font-mono text-xs break-all max-w-[12rem]">{{ j.jobId }}</td>
            <td class="p-2">{{ j.status }}</td>
            <td class="p-2 whitespace-nowrap">{{ j.ageDays }}d</td>
            <td class="p-2 font-mono text-xs break-all">
              <div>{{ j.vcppsId || '—' }}</div>
              <div class="text-gray-500">{{ j.simulationId || '' }}</div>
            </td>
            <td class="p-2">{{ j.totalTasks ?? 0 }}</td>
            <td class="p-2 text-xs" :class="j.eligible ? 'text-green-400' : 'text-amber-300'">
              {{ reasonLabel(j) }}
            </td>
          </tr>
          <tr v-if="!jobs.length">
            <td colspan="7" class="p-4 text-center text-gray-500">No gateway jobs found.</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

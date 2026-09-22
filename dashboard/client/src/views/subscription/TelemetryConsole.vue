<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { tenantApi } from '../../api/subscriptionApi';

const companyId = localStorage.getItem('companyID') || '';
const loading = ref(false);
const error = ref('');
const planLabel = ref('');
const schema = ref('');
const role = ref('');
const platformAdmin = ref(false);
const tables = ref<string[]>([]);
const simulations = ref<{ vcppsId: string; rowCount: number; lastTime?: string }[]>([]);
const selectedVcpps = ref('');
const sql = ref('SELECT time, vcpps_id, signal_type, signal_value, sensor_id, actuator_id FROM sensor_telemetry ORDER BY time DESC');
const fields = ref<string[]>([]);
const rows = ref<Record<string, unknown>[]>([]);

function formatCell(value: unknown) {
  if (value == null) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

async function load() {
  error.value = '';
  if (!companyId) {
    error.value = 'No company is selected for this login. A platform admin does not get the database superuser. Open this page as a Level 3+ tenant, or with that tenant company selected.';
    return;
  }
  loading.value = true;
  try {
    const data = await tenantApi.getTelemetryConsole(companyId);
    planLabel.value = `${data.planCode} (level ${data.planLevel})`;
    schema.value = data.schema;
    role.value = data.role;
    platformAdmin.value = data.platformAdmin === true;
    tables.value = data.tables || [];
    simulations.value = data.simulations || [];
  } catch (err: any) {
    const body = err?.response?.data;
    error.value = body?.message || err?.message || 'Could not open the console';
    planLabel.value = body?.planCode ? `${body.planCode} (level ${body.planLevel ?? '—'})` : '';
  } finally {
    loading.value = false;
  }
}

async function runQuery() {
  error.value = '';
  fields.value = [];
  rows.value = [];
  loading.value = true;
  try {
    const data = await tenantApi.queryTelemetryConsole(companyId, sql.value, selectedVcpps.value);
    fields.value = data.fields || [];
    rows.value = data.rows || [];
    role.value = data.role || role.value;
  } catch (err: any) {
    error.value = err?.response?.data?.message || err?.message || 'Query failed';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="p-6 max-w-6xl mx-auto text-gray-100 bg-gray-900/90 backdrop-blur-sm rounded-xl shadow-2xl">
    <h1 class="text-xl font-bold text-[#ECBE41] mb-2">TimescaleDB</h1>
    <p class="text-sm text-gray-400 mb-4">
      Read-only SQL for this tenant schema. The session uses the tenant role, not taaib_admin.
      Level 3 and above only.
    </p>

    <p v-if="loading" class="text-sm text-gray-400">Loading…</p>
    <p v-if="error" class="mb-4 text-sm text-red-300">{{ error }}</p>

    <div v-if="role" class="mb-4 p-3 bg-gray-800 rounded text-sm space-y-1">
      <p><strong>Plan:</strong> {{ planLabel }}</p>
      <p><strong>Schema:</strong> {{ schema }}</p>
      <p><strong>Database user:</strong> {{ role }}</p>
      <p v-if="platformAdmin" class="text-amber-300">
        This login is a platform admin. The query still runs as the tenant role above.
      </p>
      <p><strong>Tables:</strong> {{ tables.length ? tables.join(', ') : 'none yet' }}</p>
    </div>

    <div v-if="role" class="space-y-3">
      <label class="block text-sm">
        <span class="text-gray-300">Simulation</span>
        <select
          v-model="selectedVcpps"
          class="mt-1 w-full rounded bg-gray-950 border border-gray-700 p-2 text-sm"
        >
          <option value="">All simulations in this tenant</option>
          <option v-for="sim in simulations" :key="sim.vcppsId" :value="sim.vcppsId">
            {{ sim.vcppsId }} ({{ sim.rowCount }} rows)
          </option>
        </select>
      </label>
      <textarea
        v-model="sql"
        rows="5"
        class="w-full rounded bg-gray-950 border border-gray-700 p-3 font-mono text-sm"
      />
      <button
        type="button"
        class="px-4 py-2 rounded bg-[#ECBE41] text-gray-900 font-semibold disabled:opacity-50"
        :disabled="loading"
        @click="runQuery"
      >
        Run SELECT
      </button>
      <div v-if="fields.length" class="overflow-auto border border-gray-700 rounded">
        <table class="min-w-full text-xs">
          <thead class="bg-gray-800">
            <tr>
              <th v-for="field in fields" :key="field" class="text-left p-2 font-medium">{{ field }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) in rows" :key="index" class="border-t border-gray-800">
              <td v-for="field in fields" :key="field" class="p-2 align-top">{{ formatCell(row[field]) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

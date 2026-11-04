<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { adminApi } from '../../api/subscriptionApi';

const ADMIN_COPY_STORAGE_KEY = 'tiemac.adminCopyEdit';

interface TenantRow {
  _id: string;
  displayName?: string;
  legalName?: string;
  companyId?: string;
  lifecycleStatus?: string;
}
interface UserRow {
  _id: string;
  userEmail?: string;
  firstName?: string;
  lastName?: string;
  keycloakUserId?: string;
  status?: string;
  role?: string;
}
interface ScaffoldingRow {
  simulationId: string;
  simulationName: string;
  simulationDescription?: string;
  userId?: string;
  createdAt?: string;
  simulationSMID?: string;
}
interface PreviewRow {
  sourceSimulationId: string;
  sourceSimulationName: string;
  copyName: string;
  simulationDescription?: string;
  companyID: string;
  userID: string;
  targetTenantId: string;
  targetCompanyId: string;
  targetUserId: string;
  simulationSMID?: string;
  shellCount?: number;
  submodelCount?: number;
  submodelIds?: string[];
  simulationData?: unknown[];
  plcs?: unknown[];
  multiplier?: string | number | null;
  productionTime?: string | number | null;
  target?: string | number | null;
  productionTarget?: string | number | null;
}

const router = useRouter();
const tenants = ref<TenantRow[]>([]);
const tenantsLoading = ref(false);
const tenantsError = ref('');
const tenantQuery = ref('');

const sourceTenantId = ref('');
const sourceUsers = ref<UserRow[]>([]);
const sourceUserId = ref('');
const usersLoading = ref(false);

const targetTenantId = ref('');
const targetUsers = ref<UserRow[]>([]);
const targetUserId = ref('');
const targetUsersLoading = ref(false);

const q = ref('');
const page = ref(1);
const total = ref(0);
const scaffoldings = ref<ScaffoldingRow[]>([]);
const listLoading = ref(false);
const listError = ref('');
const selected = ref<string[]>([]);

const previews = ref<PreviewRow[]>([]);
const busy = ref(false);
const actionError = ref('');
const actionMessage = ref('');
const showEditPrompt = ref(false);
const editChoice = ref(false);

const filteredTenants = computed(() => {
  const query = tenantQuery.value.trim().toLowerCase();
  if (!query) return tenants.value;
  return tenants.value.filter((tenant) => {
    const blob = `${tenant.displayName || ''} ${tenant.legalName || ''} ${tenant.companyId || ''} ${tenant._id}`.toLowerCase();
    return blob.includes(query);
  });
});

function tenantLabel(tenant: TenantRow | undefined) {
  if (!tenant) return 'Select a tenant';
  return tenant.displayName || tenant.legalName || tenant._id;
}

function userLabel(user: UserRow) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
  return name ? `${name} · ${user.userEmail}` : (user.userEmail || user.keycloakUserId || user._id);
}

function activeUsers(users: UserRow[]) {
  return users.filter((user) => user.status === 'Active' && user.keycloakUserId);
}

const sourceTenant = computed(() => tenants.value.find((tenant) => tenant._id === sourceTenantId.value));
const targetUser = computed(() => targetUsers.value.find((user) => user.keycloakUserId === targetUserId.value));

function apiMessage(error: unknown, fallback: string) {
  const axiosErr = error as { response?: { data?: { message?: string } }; message?: string };
  return axiosErr?.response?.data?.message || axiosErr?.message || fallback;
}

async function loadTenants() {
  tenantsLoading.value = true;
  tenantsError.value = '';
  try {
    const result = await adminApi.getTenants(undefined, 1, 100);
    tenants.value = result.tenants || [];
  } catch (error) {
    tenantsError.value = apiMessage(error, 'Could not load tenants');
  } finally {
    tenantsLoading.value = false;
  }
}

async function loadUsers(tenantId: string, which: 'source' | 'target') {
  const loading = which === 'source' ? usersLoading : targetUsersLoading;
  loading.value = true;
  try {
    const result = await adminApi.getTenantUsers(tenantId);
    const users = activeUsers(result.users || []);
    if (which === 'source') {
      sourceUsers.value = users;
      if (!users.some((user) => user.keycloakUserId === sourceUserId.value)) sourceUserId.value = '';
    } else {
      targetUsers.value = users;
      if (!users.some((user) => user.keycloakUserId === targetUserId.value)) targetUserId.value = '';
    }
  } catch (error) {
    actionError.value = apiMessage(error, 'Could not load tenant users');
    if (which === 'source') sourceUsers.value = [];
    else targetUsers.value = [];
  } finally {
    loading.value = false;
  }
}

async function onSourceTenant(id: string) {
  sourceTenantId.value = id;
  sourceUserId.value = '';
  scaffoldings.value = [];
  selected.value = [];
  previews.value = [];
  if (id) await loadUsers(id, 'source');
}

async function onTargetTenant(id: string) {
  targetTenantId.value = id;
  targetUserId.value = '';
  previews.value = [];
  if (id) await loadUsers(id, 'target');
}

async function search(nextPage = 1) {
  listError.value = '';
  actionError.value = '';
  previews.value = [];
  const companyId = sourceTenant.value?.companyId;
  if (!sourceTenantId.value || !companyId) {
    listError.value = 'Choose a source tenant that has a company id.';
    return;
  }
  listLoading.value = true;
  page.value = nextPage;
  try {
    const result = await adminApi.searchScaffoldings({
      companyId: String(companyId),
      userId: sourceUserId.value || undefined,
      q: q.value.trim() || undefined,
      page: nextPage,
      limit: 20,
    });
    scaffoldings.value = result.items || [];
    total.value = result.total || 0;
    selected.value = selected.value.filter((id) => scaffoldings.value.some((row) => row.simulationId === id));
  } catch (error) {
    listError.value = apiMessage(error, 'Could not search scaffoldings');
    scaffoldings.value = [];
    total.value = 0;
  } finally {
    listLoading.value = false;
  }
}

function toggle(id: string) {
  selected.value = selected.value.includes(id)
    ? selected.value.filter((item) => item !== id)
    : [...selected.value, id];
  previews.value = [];
}

async function preview() {
  actionError.value = '';
  actionMessage.value = '';
  showEditPrompt.value = false;
  editChoice.value = false;
  if (!selected.value.length) {
    actionError.value = 'Select at least one completed scaffolding.';
    return;
  }
  if (!targetTenantId.value || !targetUserId.value) {
    actionError.value = 'Choose an active target user.';
    return;
  }
  busy.value = true;
  try {
    const result = await adminApi.previewScaffoldingCopy({
      sourceSimulationIds: selected.value,
      targetTenantId: targetTenantId.value,
      targetUserId: targetUserId.value,
    });
    previews.value = result.previews || [];
    if (!previews.value.length) actionError.value = 'Nothing to preview.';
  } catch (error) {
    previews.value = [];
    actionError.value = apiMessage(error, 'Preview failed');
  } finally {
    busy.value = false;
  }
}

async function saveAsIs() {
  actionError.value = '';
  actionMessage.value = '';
  busy.value = true;
  showEditPrompt.value = false;
  try {
    const result = await adminApi.copyScaffoldings({
      sourceSimulationIds: previews.value.map((row) => row.sourceSimulationId),
      targetTenantId: targetTenantId.value,
      targetUserId: targetUserId.value,
    });
    const names = (result.copies || []).map((row: { simulationName?: string }) => row.simulationName).filter(Boolean);
    actionMessage.value = names.length
      ? `Saved ${names.length} cop${names.length === 1 ? 'y' : 'ies'}: ${names.join(', ')}`
      : 'Copy saved.';
    previews.value = [];
    selected.value = [];
    await search(page.value);
  } catch (error) {
    actionError.value = apiMessage(error, 'Copy failed');
  } finally {
    busy.value = false;
  }
}

function openEditor(previewRow: PreviewRow) {
  const name = [targetUser.value?.firstName, targetUser.value?.lastName].filter(Boolean).join(' ');
  sessionStorage.setItem(ADMIN_COPY_STORAGE_KEY, JSON.stringify({
    sourceSimulationId: previewRow.sourceSimulationId,
    targetTenantId: previewRow.targetTenantId,
    targetUserId: previewRow.targetUserId,
    targetCompanyId: previewRow.targetCompanyId,
    targetUserName: name || targetUser.value?.userEmail || previewRow.targetUserId,
    copyName: previewRow.copyName,
    simulationDescription: previewRow.simulationDescription || '',
    simulationData: previewRow.simulationData || [],
    plcs: previewRow.plcs || [],
    multiplier: previewRow.multiplier,
    productionTime: previewRow.productionTime,
    target: previewRow.target,
    productionTarget: previewRow.productionTarget,
  }));
  router.push({ path: '/create-simulation', query: { adminCopy: '1' } });
}

function confirmEdit(yes: boolean) {
  showEditPrompt.value = false;
  if (!yes) {
    void saveAsIs();
    return;
  }
  editChoice.value = true;
  if (previews.value.length === 1) openEditor(previews.value[0]);
}

onMounted(loadTenants);
</script>

<template>
  <div class="space-y-6">
    <div>
      <h2 class="font-semibold text-[#ECBE41]">Copy scaffolding</h2>
      <p class="text-sm text-gray-400 mt-1 max-w-3xl">
        Copy completed scaffoldings onto another user. The copy is named
        <span class="text-gray-200">original_tenant_copy_n</span>
        so its AAS ids stay unique. Quota limits are not applied. Shared company and user submodels are left in place when the target already has them.
      </p>
    </div>

    <p v-if="tenantsLoading" class="text-sm text-gray-400">Loading tenants…</p>
    <p v-else-if="tenantsError" class="text-sm text-red-300">{{ tenantsError }}</p>
    <p v-else-if="!tenants.length" class="text-sm text-gray-400">No tenants yet.</p>

    <div v-else class="grid gap-4 lg:grid-cols-2">
      <section class="bg-gray-800 rounded p-4 space-y-3">
        <h3 class="text-sm font-semibold text-gray-100">Source</h3>
        <input
          v-model="tenantQuery"
          type="search"
          placeholder="Filter tenants"
          class="w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-sm"
          aria-label="Filter tenants"
        />
        <label class="block text-xs text-gray-400">
          Tenant
          <select
            class="mt-1 w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-sm text-gray-100"
            :value="sourceTenantId"
            @change="onSourceTenant(($event.target as HTMLSelectElement).value)"
          >
            <option value="">Select a tenant</option>
            <option v-for="tenant in filteredTenants" :key="tenant._id" :value="tenant._id">
              {{ tenantLabel(tenant) }}
            </option>
          </select>
        </label>
        <p v-if="usersLoading" class="text-xs text-gray-400">Loading users…</p>
        <label v-else class="block text-xs text-gray-400">
          User
          <select v-model="sourceUserId" class="mt-1 w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-sm text-gray-100" :disabled="!sourceUsers.length">
            <option value="">All users in this tenant</option>
            <option v-for="user in sourceUsers" :key="user._id" :value="user.keycloakUserId">
              {{ userLabel(user) }}
            </option>
          </select>
        </label>
        <p v-if="sourceTenantId && !usersLoading && !sourceUsers.length" class="text-xs text-amber-300">
          No active users with a Keycloak id in this tenant.
        </p>
        <div class="flex flex-col gap-2 sm:flex-row">
          <input
            v-model="q"
            type="search"
            placeholder="Search scaffolding name"
            class="flex-1 bg-gray-900 border border-gray-700 rounded px-3 py-2 text-sm"
            aria-label="Search scaffoldings"
            @keyup.enter="search(1)"
          />
          <button type="button" class="px-3 py-2 rounded bg-[#ECBE41] text-black text-sm font-medium disabled:opacity-50" :disabled="listLoading" @click="search(1)">
            {{ listLoading ? 'Searching…' : 'Search' }}
          </button>
        </div>
      </section>

      <section class="bg-gray-800 rounded p-4 space-y-3">
        <h3 class="text-sm font-semibold text-gray-100">Target</h3>
        <label class="block text-xs text-gray-400">
          Tenant
          <select
            class="mt-1 w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-sm text-gray-100"
            :value="targetTenantId"
            @change="onTargetTenant(($event.target as HTMLSelectElement).value)"
          >
            <option value="">Select a tenant</option>
            <option v-for="tenant in tenants" :key="`t-${tenant._id}`" :value="tenant._id">
              {{ tenantLabel(tenant) }}
            </option>
          </select>
        </label>
        <p v-if="targetUsersLoading" class="text-xs text-gray-400">Loading users…</p>
        <label v-else class="block text-xs text-gray-400">
          Active user
          <select v-model="targetUserId" class="mt-1 w-full bg-gray-900 border border-gray-700 rounded px-3 py-2 text-sm text-gray-100" :disabled="!targetUsers.length">
            <option value="">Select a user</option>
            <option v-for="user in targetUsers" :key="`tu-${user._id}`" :value="user.keycloakUserId">
              {{ userLabel(user) }}
            </option>
          </select>
        </label>
        <p v-if="targetTenantId && !targetUsersLoading && !targetUsers.length" class="text-xs text-amber-300">
          No active users with a Keycloak id in this tenant.
        </p>
        <button
          type="button"
          class="px-3 py-2 rounded bg-gray-100 text-black text-sm font-medium disabled:opacity-50"
          :disabled="busy || !selected.length || !targetUserId"
          @click="preview"
        >
          {{ busy ? 'Working…' : 'Preview copy' }}
        </button>
      </section>
    </div>

    <p v-if="listError" class="text-sm text-red-300">{{ listError }}</p>
    <p v-if="actionError" class="text-sm text-red-300">{{ actionError }}</p>
    <p v-if="actionMessage" class="text-sm text-green-300">{{ actionMessage }}</p>

    <section class="bg-gray-800 rounded overflow-hidden">
      <div class="px-4 py-3 border-b border-gray-700 flex items-center justify-between gap-3">
        <h3 class="text-sm font-semibold">Completed scaffoldings</h3>
        <span class="text-xs text-gray-400">{{ selected.length }} selected</span>
      </div>
      <p v-if="!sourceTenantId" class="p-4 text-sm text-gray-400">Choose a source tenant and search.</p>
      <p v-else-if="listLoading" class="p-4 text-sm text-gray-400">Searching scaffoldings…</p>
      <p v-else-if="!scaffoldings.length" class="p-4 text-sm text-gray-400">No completed scaffoldings match this search.</p>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="text-left text-xs text-gray-400">
            <tr>
              <th class="p-3 w-10"></th>
              <th class="p-3">Name</th>
              <th class="p-3">User</th>
              <th class="p-3">Created</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in scaffoldings" :key="row.simulationId" class="border-t border-gray-700">
              <td class="p-3">
                <input
                  type="checkbox"
                  :checked="selected.includes(row.simulationId)"
                  :aria-label="`Select ${row.simulationName}`"
                  @change="toggle(row.simulationId)"
                />
              </td>
              <td class="p-3">
                <p class="text-gray-100">{{ row.simulationName }}</p>
                <p class="text-xs text-gray-500 line-clamp-2">{{ row.simulationDescription || 'No description' }}</p>
              </td>
              <td class="p-3 text-xs text-gray-400 break-all">{{ row.userId }}</td>
              <td class="p-3 text-xs text-gray-400 whitespace-nowrap">{{ row.createdAt ? new Date(row.createdAt).toLocaleString() : '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="total > 20" class="flex items-center justify-between px-4 py-3 border-t border-gray-700 text-xs text-gray-400">
        <span>Page {{ page }} · {{ total }} total</span>
        <div class="flex gap-2">
          <button type="button" class="px-2 py-1 rounded bg-gray-700 disabled:opacity-40" :disabled="page <= 1 || listLoading" @click="search(page - 1)">Previous</button>
          <button type="button" class="px-2 py-1 rounded bg-gray-700 disabled:opacity-40" :disabled="page * 20 >= total || listLoading" @click="search(page + 1)">Next</button>
        </div>
      </div>
    </section>

    <section v-if="previews.length" class="bg-gray-800 rounded p-4 space-y-3">
      <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h3 class="text-sm font-semibold text-gray-100">Read-only preview for the target user</h3>
        <button type="button" class="px-3 py-2 rounded bg-[#ECBE41] text-black text-sm font-medium" :disabled="busy" @click="showEditPrompt = true">
          Continue
        </button>
      </div>
      <article v-for="row in previews" :key="row.sourceSimulationId" class="border border-gray-700 rounded p-3 space-y-1">
        <p class="text-sm text-gray-100">{{ row.sourceSimulationName }} → <span class="text-[#ECBE41]">{{ row.copyName }}</span></p>
        <p class="text-xs text-gray-400">{{ row.shellCount || 0 }} shells · {{ row.submodelCount || 0 }} submodels · user {{ row.userID }}</p>
        <p class="text-xs text-gray-500 break-all">{{ row.simulationSMID }}</p>
        <button
          v-if="editChoice"
          type="button"
          class="mt-2 px-3 py-1.5 rounded bg-gray-100 text-black text-xs font-medium"
          @click="openEditor(row)"
        >
          Edit this copy
        </button>
      </article>
      <button v-if="editChoice" type="button" class="text-sm text-gray-300 underline" :disabled="busy" @click="saveAsIs">
        Save all remaining as-is
      </button>
    </section>

    <div v-if="showEditPrompt" class="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="copy-edit-title">
      <div class="bg-gray-900 border border-gray-700 rounded-lg p-5 max-w-md w-full space-y-4">
        <h3 id="copy-edit-title" class="text-lg font-semibold text-white">Do you want to edit the copy before it is saved?</h3>
        <p class="text-sm text-gray-400">
          Yes opens the simulation editor as the target user. No saves the copy unchanged, including BaSyx files, vCPPS, and Grafana.
        </p>
        <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" class="px-3 py-2 rounded bg-gray-700 text-sm" :disabled="busy" @click="confirmEdit(false)">No, save as-is</button>
          <button type="button" class="px-3 py-2 rounded bg-[#ECBE41] text-black text-sm font-medium" :disabled="busy" @click="confirmEdit(true)">Yes, edit</button>
        </div>
      </div>
    </div>
  </div>
</template>

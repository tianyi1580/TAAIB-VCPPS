<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { tenantApi } from '../../api/subscriptionApi';
import type { TenantUser } from '../../types/subscription';

const companyId = localStorage.getItem('companyID') || '';
const users = ref<TenantUser[]>([]);
const loading = ref(false);
const error = ref('');
const errorType = ref<'limit' | 'general' | ''>('');
const flash = ref('');
const planLimit = ref(0);
const planUsed = ref(0);
const planName = ref('');
const canInvite = ref(true);

const inviteForm = ref({
  email: '',
  role: 'simulation_user',
  firstName: '',
  lastName: '',
  jobTitle: '',
  department: '',
  country: '',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  phone: '',
  phoneCountryCode: '+1',
  mfaRequired: false,
  requiresTenantApproval: true,
});
const inviting = ref(false);

const ALL_ROLES = [
  // tenant_admin is granted only via provisioning for the primary contact — not invitable
  { value: 'tenant_billing_contact', label: 'Tenant Billing Contact' },
  { value: 'simulation_admin', label: 'Simulation Administrator' },
  { value: 'simulation_user', label: 'Simulation User' },
  { value: 'smart_manufacturing_user', label: 'Smart Manufacturing User' },
  { value: 'intelligence_layer_user', label: 'Intelligence Layer User' },
  { value: 'data_upload_user', label: 'Data Upload User' },
  { value: 'dashboard_viewer', label: 'Visual Dashboard Viewer' },
  { value: 'read_only_user', label: 'Read-Only User' },
];

async function load() {
  if (!companyId) return;
  loading.value = true;
  error.value = '';
  errorType.value = '';
  try {
    const [usersRes, ctxRes] = await Promise.allSettled([
      tenantApi.getUsers(companyId),
      tenantApi.getContext(companyId),
    ]);
    if (usersRes.status === 'fulfilled') users.value = usersRes.value.users || [];
    if (ctxRes.status === 'fulfilled') {
      const ctx = ctxRes.value.context;
      planName.value = ctx?.plan?.planDisplayName || '';
      planLimit.value = ctx?.plan?.unlimitedUsers ? 999 : (ctx?.plan?.maxUsers || 0);
      planUsed.value = ctx?.usage?.activeUserCount
        ?? users.value.filter((u) => u.status === 'Active').length;
      canInvite.value = ctx?.permissions?.canInviteUsers ?? true;
    } else {
      planUsed.value = users.value.filter((u) => u.status === 'Active').length;
    }
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : 'Failed to load users';
    errorType.value = 'general';
  } finally {
    loading.value = false;
  }
}

function extractErrorMessage(e: unknown): string {
  const ax = e as { response?: { data?: { message?: string; reason?: string }; status?: number } };
  if (ax?.response?.status === 403) {
    const msg = ax.response.data?.message || '';
    const reason = ax.response.data?.reason || '';
    if (msg.toLowerCase().includes('limit') || msg.toLowerCase().includes('quota')) {
      errorType.value = 'limit';
      return msg;
    }
    return `Access denied: ${msg || reason || 'You do not have permission to perform this action.'}`;
  }
  if (ax?.response?.data?.message) return ax.response.data.message;
  return e instanceof Error ? e.message : 'An error occurred.';
}

async function invite() {
  if (!inviteForm.value.email) return;
  inviting.value = true;
  try {
    await tenantApi.inviteUser({ companyId, ...inviteForm.value });
    flash.value = `Invitation sent to ${inviteForm.value.email}`;
    setTimeout(() => (flash.value = ''), 4000);
    inviteForm.value.email = '';
    inviteForm.value.firstName = '';
    inviteForm.value.lastName = '';
    inviteForm.value.phone = '';
    await load();
  } catch (e: unknown) {
    error.value = extractErrorMessage(e);
  } finally {
    inviting.value = false;
  }
}

async function setUserStatus(userId: string, status: string) {
  try {
    await tenantApi.updateUserStatus(userId, { companyId, status });
    flash.value = `User status updated to ${status}`;
    setTimeout(() => (flash.value = ''), 3000);
    await load();
  } catch (e: unknown) {
    error.value = extractErrorMessage(e);
  }
}

const statusBadge = (status: string) =>
  status === 'Active' ? 'bg-green-900/40 text-green-300 border border-green-700'
  : status === 'Invited' ? 'bg-blue-900/40 text-blue-300 border border-blue-700'
  : status === 'PendingTenantApproval' ? 'bg-purple-900/40 text-purple-300 border border-purple-700'
  : status === 'Suspended' || status === 'Locked' ? 'bg-amber-900/40 text-amber-300 border border-amber-700'
  : status === 'Deactivated' ? 'bg-red-900/40 text-red-300 border border-red-700'
  : 'bg-gray-700 text-gray-400';

onMounted(load);
</script>

<template>
  <div class="p-6 max-w-4xl mx-auto text-gray-100 bg-gray-900/90 backdrop-blur-sm rounded-xl shadow-2xl">
    <h1 class="text-2xl font-bold text-[#ECBE41] mb-4">User Management</h1>

    <!-- Limit warning banner (plan user quota reached) -->
    <div v-if="errorType === 'limit'" class="mb-4 p-4 bg-amber-900/30 border border-amber-700 rounded text-sm">
      <p class="font-semibold text-amber-300 mb-1">User limit reached for your plan</p>
      <p class="text-amber-200">{{ error }}</p>
      <p class="text-amber-400 text-xs mt-2">
        You have <strong>{{ planUsed }}</strong> team member{{ planUsed !== 1 ? 's' : '' }} and your
        <strong>{{ planName || 'current' }}</strong> plan allows up to <strong>{{ planLimit }}</strong> user{{ planLimit !== 1 ? 's' : '' }}.
        To add more users, request a plan upgrade from
        <router-link to="/subscription/plan" class="underline text-[#ECBE41]">My Plan</router-link>.
      </p>
    </div>
    <!-- General error -->
    <p v-else-if="error" class="text-red-400 mb-4 p-3 bg-red-900/20 border border-red-800 rounded text-sm">{{ error }}</p>

    <div v-if="flash" class="mb-4 p-2 bg-green-900/30 border border-green-700 rounded text-sm text-green-300">{{ flash }}</div>
    <p v-if="loading" class="text-gray-400">Loading…</p>

    <!-- User quota indicator -->
    <div v-if="planLimit && planLimit < 999 && !loading" class="mb-4 flex items-center gap-2 text-xs text-gray-400">
      <div class="flex-1 bg-gray-700 rounded-full h-1.5">
        <div class="bg-[#ECBE41] h-1.5 rounded-full transition-all" :style="{ width: `${Math.min((planUsed / planLimit) * 100, 100)}%` }" />
      </div>
      <span>{{ planUsed }} / {{ planLimit }} users used</span>
    </div>

    <!-- User list -->
    <section class="mb-8">
      <h2 class="font-semibold mb-3 text-sm">Team members</h2>
      <div class="overflow-x-auto rounded border border-gray-700">
        <table class="w-full text-sm">
          <thead class="bg-gray-800 text-gray-400">
            <tr><th class="p-2 text-left">Name / Email</th><th class="p-2 text-left">Role</th><th class="p-2 text-left">Status</th><th class="p-2 text-left">Primary</th><th class="p-2 text-left">Actions</th></tr>
          </thead>
          <tbody>
            <tr v-for="u in users" :key="u._id" class="border-t border-gray-700">
              <td class="p-2">
                <p class="font-medium">{{ u.firstName ? `${u.firstName} ${u.lastName}` : '—' }}</p>
                <p class="text-xs text-gray-400">{{ u.userEmail }}</p>
              </td>
              <td class="p-2 text-xs text-gray-300">{{ u.role?.replace(/_/g, ' ') }}</td>
              <td class="p-2">
                <span class="text-xs px-1.5 py-0.5 rounded-full" :class="statusBadge(u.status)">{{ u.status }}</span>
              </td>
              <td class="p-2 text-xs">{{ u.isPrimaryContact ? '★ Primary' : '' }}</td>
              <td class="p-2">
                <div v-if="canInvite && !u.isPrimaryContact" class="flex flex-wrap gap-2 text-xs">
                  <button v-if="u.status === 'PendingTenantApproval'" class="text-green-400 hover:underline" @click="setUserStatus(u._id, 'Active')">Approve</button>
                  <button v-if="u.status === 'Active'" class="text-amber-400 hover:underline" @click="setUserStatus(u._id, 'Suspended')">Suspend</button>
                  <button v-if="u.status === 'Suspended' || u.status === 'Deactivated' || u.status === 'Locked'" class="text-green-400 hover:underline" @click="setUserStatus(u._id, 'Active')">Reactivate</button>
                  <button v-if="u.status !== 'Deactivated' && u.status !== 'PendingTenantApproval'" class="text-red-400 hover:underline" @click="setUserStatus(u._id, 'Deactivated')">Deactivate</button>
                  <button v-if="u.status === 'Active'" class="text-orange-400 hover:underline" @click="setUserStatus(u._id, 'Locked')">Lock</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!users.length && !loading" class="text-gray-500 text-sm mt-3">No users found.</p>
    </section>

    <!-- Invite form -->
    <section v-if="canInvite" class="p-5 bg-gray-800 rounded">
      <h2 class="font-semibold mb-4 text-sm">Invite a user</h2>
      <div class="grid grid-cols-2 gap-3 mb-3">
        <input v-model="inviteForm.firstName" placeholder="First name" class="input-sm" />
        <input v-model="inviteForm.lastName" placeholder="Last name" class="input-sm" />
      </div>
      <input v-model="inviteForm.email" type="email" placeholder="Business email *" class="input-sm w-full mb-3" />
      <div class="grid grid-cols-2 gap-3 mb-3">
        <input v-model="inviteForm.phoneCountryCode" placeholder="Phone country code" class="input-sm" />
        <input v-model="inviteForm.phone" placeholder="Phone number" class="input-sm" />
      </div>
      <div class="grid grid-cols-2 gap-3 mb-3">
        <input v-model="inviteForm.jobTitle" placeholder="Job title (recommended)" class="input-sm" />
        <input v-model="inviteForm.department" placeholder="Department (recommended)" class="input-sm" />
      </div>
      <div class="grid grid-cols-2 gap-3 mb-3">
        <input v-model="inviteForm.country" placeholder="Country (recommended)" class="input-sm" />
        <input v-model="inviteForm.timezone" placeholder="Timezone" class="input-sm" />
      </div>
      <div class="mb-3">
        <label class="text-xs text-gray-400 block mb-1">User role *</label>
        <select v-model="inviteForm.role" class="input-sm w-full">
          <option v-for="r in ALL_ROLES" :key="r.value" :value="r.value">{{ r.label }}</option>
        </select>
      </div>
      <label class="flex items-center gap-2 text-sm mb-3">
        <input v-model="inviteForm.mfaRequired" type="checkbox" />
        Require MFA for this user (strongly recommended for admin roles)
      </label>
      <label class="flex items-center gap-2 text-sm mb-4">
        <input v-model="inviteForm.requiresTenantApproval" type="checkbox" />
        Require tenant admin approval after invitee accepts (PendingTenantApproval)
      </label>
      <button
        :disabled="inviting || !inviteForm.email"
        class="px-4 py-2 bg-[#ECBE41] text-black rounded text-sm font-medium disabled:opacity-50"
        @click="invite"
      >
        {{ inviting ? 'Sending invitation…' : 'Send Invitation' }}
      </button>
    </section>
    <p v-else class="text-xs text-gray-500 mt-4">User invitations require Tenant Administrator role.</p>
  </div>
</template>

<style scoped>
.input-sm { @apply px-3 py-1.5 bg-gray-900 border border-gray-600 rounded text-sm text-gray-100 focus:outline-none focus:border-[#ECBE41]; }
</style>

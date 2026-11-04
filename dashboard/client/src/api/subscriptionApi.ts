import axios from 'axios';
import keycloak from '../auth/keycloak';

const BASE = '/api/subscription';

function auth() {
  return { headers: { Authorization: `Bearer ${keycloak.token}`, 'Content-Type': 'application/json' } };
}

// ─── Public ────────────────────────────────────────────────────────────────
export const publicApi = {
  getPlans: () => axios.get(`${BASE}/public/plans`).then((r) => r.data),
  getRuntimeConfig: () => axios.get(`${BASE}/public/runtime-config`).then((r) => r.data),
  accountSignup: (body: Record<string, unknown>) => axios.post(`${BASE}/public/account-signup`, body).then((r) => r.data),
  register: (body: Record<string, unknown>) => axios.post(`${BASE}/public/register`, body).then((r) => r.data),
  saveRegistrationDraft: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/public/registration-draft`, body).then((r) => r.data),
  verifyEmail: (token: string) => axios.get(`${BASE}/public/verify-email`, { params: { token } }).then((r) => r.data),
  getInvitation: (token: string) =>
    axios.get(`${BASE}/public/invitation`, { params: { token } }).then((r) => r.data),
  acceptInvitation: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/public/accept-invitation`, body).then((r) => r.data),
  getIndustryTemplates: () => axios.get(`${BASE}/public/industry-templates`).then((r) => r.data),
  getIndustryTemplateSource: (simulationSMID: string) =>
    axios.get(`${BASE}/public/industry-templates/source`, { params: { simulationSMID } }).then((r) => r.data),
};

// ─── Admin ─────────────────────────────────────────────────────────────────
export interface PlatformAdminPermissions {
  canViewAdmin: boolean;
  canManageTenants: boolean;
  canManagePlans: boolean;
  canManageUpgrades: boolean;
  canManageAccountRequests: boolean;
  canManageBilling: boolean;
  canManageAccess: boolean;
  canAssistOnboarding: boolean;
  canStartCheckout: boolean;
  canDeleteTenants: boolean;
  canRunSeed: boolean;
  canManageContent: boolean;
  canManageSmtp: boolean;
  canInvitePlatformStaff: boolean;
  supportOnly: boolean;
}

export const adminApi = {
  getMe: () => axios.get(`${BASE}/admin/me`, auth()).then((r) => r.data),
  getTenants: (status?: string, page = 1, limit = 20) =>
    axios.get(`${BASE}/admin/tenants`, { params: { status, page, limit }, ...auth() }).then((r) => r.data),
  getTenant: (id: string) => axios.get(`${BASE}/admin/tenants/${id}`, auth()).then((r) => r.data),
  getTenantConsultationHours: (tenantId: string) =>
    axios.get(`${BASE}/admin/tenants/${tenantId}/consultation-hours`, auth()).then((r) => r.data),
  recordTenantConsultationHours: (tenantId: string, body: Record<string, unknown>) =>
    axios.post(`${BASE}/admin/tenants/${tenantId}/consultation-hours/record`, body, auth()).then((r) => r.data),
  reviewTenant: (id: string, body: Record<string, unknown>) =>
    axios.post(`${BASE}/admin/tenants/${id}/review`, body, auth()).then((r) => r.data),
  resendVerification: (id: string) =>
    axios.post(`${BASE}/admin/tenants/${id}/resend-verification`, {}, auth()).then((r) => r.data),
  suspendTenant: (id: string, reason: string) =>
    axios.post(`${BASE}/admin/tenants/${id}/suspend`, { reason }, auth()).then((r) => r.data),
  reactivateTenant: (id: string) =>
    axios.post(`${BASE}/admin/tenants/${id}/reactivate`, {}, auth()).then((r) => r.data),
  deleteTenant: (id: string) =>
    axios.delete(`${BASE}/admin/tenants/${id}`, auth()).then((r) => r.data),
  startCheckout: (id: string, successUrl: string, cancelUrl: string) =>
    axios.post(`${BASE}/admin/tenants/${id}/checkout`, { successUrl, cancelUrl }, auth()).then((r) => r.data),
  getStats: () => axios.get(`${BASE}/admin/stats`, auth()).then((r) => r.data),
  getPlans: () => axios.get(`${BASE}/admin/plans`, auth()).then((r) => r.data),
  getPlan: (id: string) => axios.get(`${BASE}/admin/plans/${id}`, auth()).then((r) => r.data),
  updatePlan: (id: string, body: Record<string, unknown>) =>
    axios.put(`${BASE}/admin/plans/${id}`, body, auth()).then((r) => r.data),
  updateEntitlement: (planId: string, featureKey: string, body: Record<string, unknown>) =>
    axios.put(`${BASE}/admin/plans/${planId}/entitlements/${featureKey}`, body, auth()).then((r) => r.data),
  getAccessMappings: () => axios.get(`${BASE}/admin/access-mappings`, auth()).then((r) => r.data),
  updateAccessMapping: (featureKey: string, body: Record<string, unknown>) =>
    axios.put(`${BASE}/admin/access-mappings/${featureKey}`, body, auth()).then((r) => r.data),
  syncAccessMappingsToKeycloak: () =>
    axios.post(`${BASE}/admin/access-mappings/sync`, {}, auth()).then((r) => r.data),
  getPlanMappings: () => axios.get(`${BASE}/admin/payment/plan-mappings`, auth()).then((r) => r.data),
  upsertPlanMapping: (body: Record<string, unknown>) =>
    axios.put(`${BASE}/admin/payment/plan-mappings`, body, auth()).then((r) => r.data),
  getAuditLogs: (params?: Record<string, unknown>) =>
    axios.get(`${BASE}/admin/audit-logs`, { params, ...auth() }).then((r) => r.data),
  seed: () => axios.post(`${BASE}/admin/seed`, {}, auth()).then((r) => r.data),
  getAnalytics: () => axios.get(`${BASE}/admin/analytics`, auth()).then((r) => r.data),
  listUpgradeRequests: (status?: string) =>
    axios.get(`${BASE}/upgrade-requests`, { params: { status }, ...auth() }).then((r) => r.data),
  approveUpgradeRequest: (id: string, body: Record<string, unknown> = {}) =>
    axios.post(`${BASE}/upgrade-requests/${id}/approve`, body, auth()).then((r) => r.data),
  rejectUpgradeRequest: (id: string, notes: string) =>
    axios.post(`${BASE}/upgrade-requests/${id}/reject`, { notes }, auth()).then((r) => r.data),
  deleteUpgradeRequest: (id: string) =>
    axios.delete(`${BASE}/upgrade-requests/${id}`, auth()).then((r) => r.data),
  listPlatformStaff: () =>
    axios.get(`${BASE}/admin/platform-staff`, auth()).then((r) => r.data),
  invitePlatformStaff: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/admin/platform-staff/invite`, body, auth()).then((r) => r.data),
  getTenantDocuments: (tenantId: string) =>
    axios.get(`${BASE}/admin/tenants/${tenantId}/documents`, auth()).then((r) => r.data),
  getTenantUsers: (tenantId: string) =>
    axios.get(`${BASE}/admin/tenants/${tenantId}/users`, auth()).then((r) => r.data),
  searchScaffoldings: (params: { companyId?: string; userId?: string; q?: string; page?: number; limit?: number }) =>
    axios.get(`${BASE}/admin/scaffoldings`, { params, ...auth() }).then((r) => r.data),
  previewScaffoldingCopy: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/admin/scaffoldings/copy/preview`, body, auth()).then((r) => r.data),
  copyScaffoldings: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/admin/scaffoldings/copy`, body, auth()).then((r) => r.data),
  updateTenantUserStatus: (tenantId: string, userId: string, body: Record<string, unknown>) =>
    axios.patch(`${BASE}/admin/tenants/${tenantId}/users/${userId}/status`, body, auth()).then((r) => r.data),
  updateTenantUserRole: (tenantId: string, userId: string, body: Record<string, unknown>) =>
    axios.patch(`${BASE}/admin/tenants/${tenantId}/users/${userId}/role`, body, auth()).then((r) => r.data),
  resendTenantInvitation: (tenantId: string, userId: string) =>
    axios.post(`${BASE}/admin/tenants/${tenantId}/users/${userId}/resend-invitation`, {}, auth()).then((r) => r.data),
  inviteTenantUser: (tenantId: string, body: Record<string, unknown>) =>
    axios.post(`${BASE}/admin/tenants/${tenantId}/users/invite`, body, auth()).then((r) => r.data),
  uploadTenantDocument: (tenantId: string, formData: FormData) =>
    axios.post(`${BASE}/admin/tenants/${tenantId}/documents`, formData, {
      headers: { Authorization: `Bearer ${keycloak.token}` },
    }).then((r) => r.data),
  reviewTenantDocument: (documentId: string, body: Record<string, unknown>) =>
    axios.post(`${BASE}/admin/documents/${documentId}/review`, body, auth()).then((r) => r.data),
  getAccountRequests: (status?: string, page = 1) =>
    axios.get(`${BASE}/admin/account-requests`, { params: { status, page }, ...auth() }).then((r) => r.data),
  approveAccountRequest: (id: string, notes?: string) =>
    axios.post(`${BASE}/admin/account-requests/${id}/approve`, { notes }, auth()).then((r) => r.data),
  rejectAccountRequest: (id: string, notes: string) =>
    axios.post(`${BASE}/admin/account-requests/${id}/reject`, { notes }, auth()).then((r) => r.data),
  deleteAccountRequest: (id: string) =>
    axios.delete(`${BASE}/admin/account-requests/${id}`, auth()).then((r) => r.data),
  listLegacyUsers: (page = 1, limit = 50) =>
    axios.get(`${BASE}/admin/legacy-users`, { params: { page, limit }, ...auth() }).then((r) => r.data),
  listLegacyKeycloakUsers: (max = 100) =>
    axios.get(`${BASE}/admin/legacy-users/keycloak`, { params: { max }, ...auth() }).then((r) => r.data),
  grantLegacyBypass: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/admin/legacy-users/grant-bypass`, body, auth()).then((r) => r.data),
  revokeLegacyBypass: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/admin/legacy-users/revoke-bypass`, body, auth()).then((r) => r.data),
  activateInternalTenant: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/admin/legacy-users/activate-internal-tenant`, body, auth()).then((r) => r.data),
  listIndustryTemplates: (status?: string) =>
    axios.get(`${BASE}/admin/industry-templates`, { params: { status }, ...auth() }).then((r) => r.data),
  listMarkableSimulations: (params?: Record<string, unknown>) =>
    axios.get(`${BASE}/admin/industry-templates/simulations`, { params, ...auth() }).then((r) => r.data),
  getIndustryTemplate: (id: string) =>
    axios.get(`${BASE}/admin/industry-templates/${id}`, auth()).then((r) => r.data),
  markIndustryTemplate: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/admin/industry-templates`, body, auth()).then((r) => r.data),
  updateIndustryTemplate: (id: string, body: Record<string, unknown>) =>
    axios.patch(`${BASE}/admin/industry-templates/${id}`, body, auth()).then((r) => r.data),
  unmarkIndustryTemplate: (id: string) =>
    axios.post(`${BASE}/admin/industry-templates/${id}/unmark`, {}, auth()).then((r) => r.data),
  deleteIndustryTemplate: (id: string) =>
    axios.post(`${BASE}/admin/industry-templates/${id}/delete`, {}, auth()).then((r) => r.data),
  /** Starter use case document library (Phase D UI uses `createTaaibStarterDocumentAdminApi` for uploads). */
  listStarterUseCaseDocuments: (templateId: string) =>
    axios.get(`${BASE}/admin/starter-use-cases/${templateId}/documents`, auth()).then((r) => r.data),
  scanBasyxOrphans: () =>
    axios.get(`${BASE}/admin/basyx-orphans`, auth()).then((r) => r.data),
  deleteBasyxOrphans: (shellIds: string[]) =>
    axios.post(`${BASE}/admin/basyx-orphans/delete`, { shellIds, confirm: true }, auth()).then((r) => r.data),
  scanGatewayJobs: (params?: {
    minAgeDays?: number;
    onlyOrphaned?: boolean;
    allowStuckActive?: boolean;
  }) =>
    axios
      .get(`${BASE}/admin/gateway-jobs`, {
        ...auth(),
        params: {
          minAgeDays: params?.minAgeDays ?? 0,
          onlyOrphaned: params?.onlyOrphaned !== false,
          allowStuckActive: params?.allowStuckActive === true,
        },
      })
      .then((r) => r.data),
  purgeGatewayJobs: (
    jobIds: string[],
    opts?: { minAgeDays?: number; onlyOrphaned?: boolean; allowStuckActive?: boolean },
  ) =>
    axios
      .post(
        `${BASE}/admin/gateway-jobs/purge`,
        {
          jobIds,
          confirm: true,
          minAgeDays: opts?.minAgeDays ?? 0,
          onlyOrphaned: opts?.onlyOrphaned !== false,
          allowStuckActive: opts?.allowStuckActive === true,
        },
        auth(),
      )
      .then((r) => r.data),
};

// ─── Config (Platform Admin) ────────────────────────────────────────────────
export const configApi = {
  getByType: (configType: string) =>
    axios.get(`${BASE}/config`, { params: { configType }, ...auth() }).then((r) => r.data),
  setStripe: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/config/bulk/stripe`, body, auth()).then((r) => r.data),
  setSmtp: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/config/bulk/smtp`, body, auth()).then((r) => r.data),
  clearStripe: () =>
    axios.delete(`${BASE}/config/bulk/stripe`, auth()).then((r) => r.data),
  clearSmtp: () =>
    axios.delete(`${BASE}/config/bulk/smtp`, auth()).then((r) => r.data),
  set: (key: string, value: string, configType: string, description?: string) =>
    axios.put(`${BASE}/config/${key}`, { value, configType, description }, auth()).then((r) => r.data),
};

// ─── Tenant ──────────────────────────────────────────────────────────────
export const tenantApi = {
  getMe: (companyId: string) =>
    axios.get(`${BASE}/tenant/me`, { params: { companyId }, ...auth() }).then((r) => r.data),
  getContext: (companyId: string) =>
    axios.get(`${BASE}/tenant/context`, { params: { companyId }, ...auth() }).then((r) => r.data),
  getGrafana: (companyId: string) =>
    axios.get(`${BASE}/tenant/grafana`, { params: { companyId }, ...auth() }).then((r) => r.data),
  getTelemetryConsole: (companyId: string) =>
    axios.get(`${BASE}/tenant/telemetry-console`, { params: { companyId }, ...auth() }).then((r) => r.data),
  queryTelemetryConsole: (companyId: string, sql: string, vcppsId?: string) =>
    axios.post(`${BASE}/tenant/telemetry-console/query`, { companyId, sql, vcppsId: vcppsId || '' }, auth()).then((r) => r.data),
  getIndustryExplorer: (companyId: string) =>
    axios.get(`${BASE}/tenant/industry-explorer`, { params: { companyId }, ...auth() }).then((r) => r.data),
  getIndustryExplorerPrefill: (companyId: string, templateId?: string) =>
    axios.get(`${BASE}/tenant/industry-explorer/prefill`, { params: { companyId, templateId }, ...auth() }).then((r) => r.data),
  selectIndustryTemplate: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/tenant/industry-explorer/select`, body, auth()).then((r) => r.data),
  provisionIndustryStarter: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/tenant/industry-explorer/provision`, body, auth()).then((r) => r.data),
  startIndustryStarterRuntime: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/tenant/industry-explorer/start-runtime`, body, auth()).then((r) => r.data),
  copyCustomizeIndustryStarter: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/tenant/industry-explorer/copy-customize`, body, auth()).then((r) => r.data),
  listTenantIndustryTemplates: (companyId: string, status?: string) =>
    axios.get(`${BASE}/tenant/industry-templates`, { params: { companyId, status }, ...auth() }).then((r) => r.data),
  listTenantMarkableSimulations: (companyId: string, params?: Record<string, unknown>) =>
    axios.get(`${BASE}/tenant/industry-templates/simulations`, { params: { companyId, ...params }, ...auth() }).then((r) => r.data),
  markTenantIndustryTemplate: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/tenant/industry-templates`, body, auth()).then((r) => r.data),
  updateTenantIndustryTemplate: (id: string, body: Record<string, unknown>) =>
    axios.patch(`${BASE}/tenant/industry-templates/${id}`, body, auth()).then((r) => r.data),
  unmarkTenantIndustryTemplate: (id: string, companyId: string) =>
    axios.post(`${BASE}/tenant/industry-templates/${id}/unmark`, { companyId }, auth()).then((r) => r.data),
  deleteTenantIndustryTemplate: (id: string, companyId: string) =>
    axios.post(`${BASE}/tenant/industry-templates/${id}/delete`, { companyId }, auth()).then((r) => r.data),
  startCheckout: (companyId: string, successUrl: string, cancelUrl: string) =>
    axios.post(`${BASE}/tenant/checkout`, { companyId, successUrl, cancelUrl }, auth()).then((r) => r.data),
  getUsers: (companyId: string) =>
    axios.get(`${BASE}/tenant/users`, { params: { companyId }, ...auth() }).then((r) => r.data),
  inviteUser: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/tenant/invite`, body, auth()).then((r) => r.data),
  updateUserStatus: (userId: string, body: Record<string, unknown>) =>
    axios.patch(`${BASE}/tenant/users/${userId}/status`, body, auth()).then((r) => r.data),
  updateUserRole: (userId: string, body: Record<string, unknown>) =>
    axios.patch(`${BASE}/tenant/users/${userId}/role`, body, auth()).then((r) => r.data),
  resendInvitation: (userId: string, companyId: string) =>
    axios.post(`${BASE}/tenant/users/${userId}/resend-invitation`, { companyId }, auth()).then((r) => r.data),
  listDocuments: (companyId: string) =>
    axios.get(`${BASE}/tenant/documents`, { params: { companyId }, ...auth() }).then((r) => r.data),
  uploadDocument: (formData: FormData) =>
    axios.post(`${BASE}/tenant/documents`, formData, {
      headers: { Authorization: `Bearer ${keycloak.token}` },
    }).then((r) => r.data),
  getProfile: (companyId: string) =>
    axios.get(`${BASE}/tenant/profile`, { params: { companyId }, ...auth() }).then((r) => r.data),
  updateProfile: (body: Record<string, unknown>) =>
    axios.patch(`${BASE}/tenant/profile`, body, auth()).then((r) => r.data),
  listAccessRequests: (companyId: string) =>
    axios.get(`${BASE}/tenant/access-requests`, { params: { companyId }, ...auth() }).then((r) => r.data),
  requestAdditionalAccess: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/tenant/access-requests`, body, auth()).then((r) => r.data),
  reviewAccessRequest: (requestId: string, body: Record<string, unknown>) =>
    axios.post(`${BASE}/tenant/access-requests/${requestId}/review`, body, auth()).then((r) => r.data),
  updateTenantProfile: (body: Record<string, unknown>) =>
    axios.patch(`${BASE}/tenant/tenant-profile`, body, auth()).then((r) => r.data),
  uploadTenantLogo: (formData: FormData) =>
    axios.post(`${BASE}/tenant/tenant-profile/logo`, formData, {
      headers: { Authorization: `Bearer ${keycloak.token}` },
    }).then((r) => r.data),
  requestUpgrade: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/tenant/upgrade-request`, body, auth()).then((r) => r.data),
  canAccess: (companyId: string, featureKey: string, scope?: string) =>
    axios.post(`${BASE}/tenant/enforcement/can-access`, { companyId, featureKey, scope }, auth()).then((r) => r.data),
  checkQuota: (companyId: string) =>
    axios.post(`${BASE}/tenant/enforcement/simulation-quota`, { companyId }, auth()).then((r) => r.data),
  getConsultationHours: (companyId: string) =>
    axios.get(`${BASE}/tenant/consultation-hours`, { params: { companyId }, ...auth() }).then((r) => r.data),
  recordConsultationHours: (body: Record<string, unknown>) =>
    axios.post(`${BASE}/tenant/consultation-hours/record`, body, auth()).then((r) => r.data),
};

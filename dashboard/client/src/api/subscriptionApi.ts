import axios from 'axios';
import keycloak from '../auth/keycloak';

const baseURL = import.meta.env.VITE_SUBSCRIPTION_API_URL || '/api/subscription';

function authHeaders() {
  return {
    Authorization: `Bearer ${keycloak.token}`,
    'Content-Type': 'application/json',
  };
}

export const subscriptionApi = {
  async getContext(companyId: string) {
    const { data } = await axios.get(`${baseURL}/me/context`, {
      params: { companyId },
      headers: authHeaders(),
    });
    return data;
  },

  async checkCanAccess(companyId: string, featureKey: string, scope?: string) {
    const { data } = await axios.post(
      `${baseURL}/enforcement/can-access`,
      { companyId, featureKey, scope },
      { headers: authHeaders() }
    );
    return data;
  },

  async registerTenant(payload: {
    companyName: string;
    primaryContactEmail: string;
    contactName?: string;
    keycloakUserId?: string;
  }) {
    const { data } = await axios.post(`${baseURL}/public/register`, payload);
    return data;
  },

  async listTenants(status?: string) {
    const { data } = await axios.get(`${baseURL}/admin/tenants`, {
      params: { status },
      headers: authHeaders(),
    });
    return data;
  },

  async reviewTenant(tenantId: string, body: { action: string; notes?: string; planId?: string }) {
    const { data } = await axios.post(`${baseURL}/admin/tenants/${tenantId}/review`, body, {
      headers: authHeaders(),
    });
    return data;
  },

  async startCheckout(tenantId: string, successUrl: string, cancelUrl: string) {
    const { data } = await axios.post(
      `${baseURL}/admin/tenants/${tenantId}/checkout`,
      { successUrl, cancelUrl },
      { headers: authHeaders() }
    );
    return data;
  },

  async resendVerification(tenantId: string) {
    const { data } = await axios.post(
      `${baseURL}/admin/tenants/${tenantId}/resend-verification`,
      {},
      { headers: authHeaders() }
    );
    return data;
  },

  async listPlans() {
    const { data } = await axios.get(`${baseURL}/admin/plans`, { headers: authHeaders() });
    return data;
  },

  async updatePlan(planId: string, body: Record<string, unknown>) {
    const { data } = await axios.put(`${baseURL}/admin/plans/${planId}`, body, {
      headers: authHeaders(),
    });
    return data;
  },

  async listAccessMappings() {
    const { data } = await axios.get(`${baseURL}/admin/access-mappings`, { headers: authHeaders() });
    return data;
  },

  async upsertAccessMapping(featureKey: string, body: Record<string, unknown>) {
    const { data } = await axios.put(`${baseURL}/admin/access-mappings/${featureKey}`, body, {
      headers: authHeaders(),
    });
    return data;
  },

  async listPlanMappings() {
    const { data } = await axios.get(`${baseURL}/admin/payment/plan-mappings`, { headers: authHeaders() });
    return data;
  },

  async listPaymentConfigurations(providerType?: string) {
    const { data } = await axios.get(`${baseURL}/admin/payment/configurations`, {
      params: { providerType },
      headers: authHeaders(),
    });
    return data;
  },

  async connectPaymentProvider(body: Record<string, unknown>) {
    const { data } = await axios.post(`${baseURL}/admin/payment/connect`, body, {
      headers: authHeaders(),
    });
    return data;
  },

  async activatePaymentConfig(configurationId: string) {
    const { data } = await axios.post(
      `${baseURL}/admin/payment/configurations/${configurationId}/activate`,
      {},
      { headers: authHeaders() }
    );
    return data;
  },

  async disconnectPaymentConfig(configurationId: string) {
    const { data } = await axios.post(
      `${baseURL}/admin/payment/configurations/${configurationId}/disconnect`,
      {},
      { headers: authHeaders() }
    );
    return data;
  },

  async upsertPlanMapping(body: Record<string, unknown>) {
    const { data } = await axios.put(`${baseURL}/admin/payment/plan-mappings`, body, {
      headers: authHeaders(),
    });
    return data;
  },

  async seedPlans() {
    const { data } = await axios.post(`${baseURL}/admin/seed-plans`, {}, { headers: authHeaders() });
    return data;
  },

  async getAuditLogs() {
    const { data } = await axios.get(`${baseURL}/admin/audit-logs`, { headers: authHeaders() });
    return data;
  },

  async getTenantDashboard(companyId: string) {
    const { data } = await axios.get(`${baseURL}/tenant/dashboard`, {
      params: { companyId },
      headers: authHeaders(),
    });
    return data;
  },

  async listTenantUsers(companyId: string) {
    const { data } = await axios.get(`${baseURL}/tenant/users`, {
      params: { companyId },
      headers: authHeaders(),
    });
    return data;
  },

  async inviteUser(body: { companyId: string; email: string; role?: string }) {
    const { data } = await axios.post(`${baseURL}/tenant/invitations`, body, {
      headers: authHeaders(),
    });
    return data;
  },

  async startTenantCheckout(companyId: string, successUrl: string, cancelUrl: string) {
    const { data } = await axios.post(
      `${baseURL}/tenant/checkout`,
      { companyId, successUrl, cancelUrl },
      { headers: authHeaders() }
    );
    return data;
  },
};

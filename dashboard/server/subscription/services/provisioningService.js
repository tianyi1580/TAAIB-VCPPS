const axios = require('axios');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const TenantSubscription = require('../models/TenantSubscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const UsageCounter = require('../models/UsageCounter');
const Users = require('../../models/Users');
const { writeAudit } = require('./auditService');
const { TENANT_LIFECYCLE, USER_LIFECYCLE } = require('../config');
const { currentPeriodKey } = require('./entitlementService');

const KEYCLOAK_URL = process.env.KEYCLOAK_URL || 'https://keycloak.tiemac.com';
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM || 'TAAIBRealm';
const KEYCLOAK_ADMIN_CLIENT_ID = process.env.KEYCLOAK_ADMIN_CLIENT_ID || 'admin-cli';
const KEYCLOAK_ADMIN_CLIENT_SECRET = process.env.KEYCLOAK_ADMIN_CLIENT_SECRET;

async function getKeycloakAdminToken() {
  if (!KEYCLOAK_ADMIN_CLIENT_SECRET) return null;
  try {
    const resp = await axios.post(
      `${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token`,
      new URLSearchParams({ grant_type: 'client_credentials', client_id: KEYCLOAK_ADMIN_CLIENT_ID, client_secret: KEYCLOAK_ADMIN_CLIENT_SECRET }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 }
    );
    return resp.data.access_token;
  } catch (err) {
    console.warn('[provisioningService] KC admin token failed:', err.message);
    return null;
  }
}

async function ensureKeycloakUser(primaryUser, tenant, adminToken) {
  if (primaryUser?.keycloakUserId) {
    return { userId: primaryUser.keycloakUserId, created: false };
  }
  if (!adminToken || !primaryUser?.userEmail) {
    return { skipped: true, reason: 'no_admin_token_or_email' };
  }

  const baseUsername = primaryUser.userEmail.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '_') || 'tenant_user';
  let username = baseUsername;
  let userId = null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const resp = await axios.post(
        `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users`,
        {
          username: attempt === 0 ? username : `${username}_${attempt}`,
          email: primaryUser.userEmail,
          firstName: primaryUser.firstName || '',
          lastName: primaryUser.lastName || '',
          enabled: true,
          emailVerified: true,
        },
        { headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, timeout: 10000 }
      );
      const location = resp.headers.location || resp.headers.Location;
      userId = location ? String(location).split('/').pop() : null;
      if (userId) break;
    } catch (err) {
      if (attempt === 2) {
        console.warn('[provisioningService] KC user create error:', err.message);
        return { skipped: true, error: err.message };
      }
    }
  }

  if (!userId) return { skipped: true, reason: 'user_create_failed' };

  primaryUser.keycloakUserId = userId;
  await primaryUser.save();
  tenant.keycloakUserId = userId;
  await tenant.save();

  try {
    await axios.put(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${userId}/execute-actions-email`,
      ['UPDATE_PASSWORD'],
      {
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        params: { client_id: 'taaib-vcpps-public' },
        timeout: 10000,
      }
    );
  } catch (err) {
    console.warn('[provisioningService] KC password setup email failed (non-blocking):', err.message);
  }

  return { userId, created: true };
}

async function assignKeycloakRole(keycloakUserId, roleName, adminToken) {
  if (!adminToken || !keycloakUserId) return { skipped: true };
  try {
    const rolesResp = await axios.get(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/roles`,
      { headers: { Authorization: `Bearer ${adminToken}` }, timeout: 10000 }
    );
    const role = rolesResp.data.find((r) => r.name === roleName);
    if (!role) { console.warn(`[provisioningService] KC role not found: ${roleName}`); return { skipped: true, reason: 'role_not_found' }; }
    await axios.post(
      `${KEYCLOAK_URL}/admin/realms/${KEYCLOAK_REALM}/users/${keycloakUserId}/role-mappings/realm`,
      [{ id: role.id, name: role.name }],
      { headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, timeout: 10000 }
    );
    return { assigned: true, roleName };
  } catch (err) {
    console.warn('[provisioningService] KC role assign error:', err.message);
    return { skipped: true, error: err.message };
  }
}

async function provisionTenant(tenantId, actorEmail) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');

  const plan = await SubscriptionPlan.findById(tenant.approvedPlanId);
  const period = currentPeriodKey();
  const now = new Date();
  const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);

  await UsageCounter.findOneAndUpdate(
    { tenantId, periodKey: period },
    {
      $setOnInsert: {
        usagePeriodStart: periodStart,
        usagePeriodEnd: periodEnd,
        simulationsCreatedThisPeriod: 0,
        historicalUploadsCount: 0,
        runtimeConnectedMachineCount: 0,
      },
      $set: {
        maxAllowedUsers: plan?.unlimitedUsers ? 999999 : (plan?.maxUsers || 1),
        maxSimulationsAllowedThisPeriod: plan?.unlimitedSimulations ? 999999 : (plan?.maxSimulationsPerMonth || 1),
        runtimeMachineLimit: plan?.physicalMachineConnectivityLimit === 'unlimited' ? 999999 : plan?.physicalMachineConnectivityLimit === 'one' ? 1 : 0,
        lastUsageCounterResetAt: now,
      },
    },
    { upsert: true, new: true }
  );

  const primaryUser = await SubscriptionTenantUser.findOne({ tenantId, isPrimaryContact: true });
  const adminToken = await getKeycloakAdminToken();
  let kcResult = { skipped: true };

  if (primaryUser && adminToken) {
    const ensured = await ensureKeycloakUser(primaryUser, tenant, adminToken);
    if (ensured.userId && !primaryUser.keycloakUserId) {
      primaryUser.keycloakUserId = ensured.userId;
    }
  }

  if (plan && primaryUser?.keycloakUserId) {
    kcResult = await assignKeycloakRole(primaryUser.keycloakUserId, plan.keycloakRoleName, adminToken);
    if (kcResult.assigned) {
      tenant.syncStatus = tenant.syncStatus || {};
      tenant.syncStatus.keycloak = { lastSyncedAt: now, status: 'ok', provisionedAt: now };
    }
  }

  // Ensure Users record exists so the legacy verifyusernew lookup succeeds.
  // This is the bridge between the subscription module and the existing platform.
  if (primaryUser && tenant.companyId) {
    const Companies = require('../../models/Companies');
    let company = await Companies.findById(tenant.companyId);
    if (!company) {
      company = await Companies.create({ company_name: tenant.displayName });
    }
    await Users.findOneAndUpdate(
      { user_email: primaryUser.userEmail },
      {
        $setOnInsert: {
          user_email: primaryUser.userEmail,
          company_id: String(tenant.companyId),
          user_id: primaryUser.keycloakUserId || '',
          user_name: `${primaryUser.firstName || ''} ${primaryUser.lastName || ''}`.trim(),
          user_username: primaryUser.userEmail.split('@')[0],
        },
        $set: {
          user_plan: plan?.keycloakRoleName || 'level0',
        },
      },
      { upsert: true, new: true }
    );
  }

  if (plan && tenant.companyId) {
    await Users.updateMany(
      { company_id: String(tenant.companyId) },
      { $set: { user_plan: plan.keycloakRoleName } }
    );
  }

  await SubscriptionTenantUser.updateMany(
    { tenantId, isPrimaryContact: true },
    { status: USER_LIFECYCLE.ACTIVE, activatedAt: now }
  );

  tenant.lifecycleStatus = TENANT_LIFECYCLE.ACTIVE;
  await tenant.save();

  await TenantSubscription.findOneAndUpdate(
    { tenantId },
    {
      subscriptionStatus: 'active',
      provisioningStatus: 'complete',
      activatedAt: now,
      effectiveStartDate: now,
      planId: tenant.approvedPlanId,
      lastProvisionedAt: now,
    },
    { upsert: true }
  );

  await writeAudit({
    tenantId,
    actorEmail,
    actionType: 'tenant.provisioned',
    targetEntityType: 'subscription_tenant',
    targetEntityId: tenantId,
    summary: `Tenant provisioned. Plan: ${plan?.planCode}. KC role: ${kcResult.assigned ? 'assigned' : 'skipped'}`,
    details: { planCode: plan?.planCode, kcResult },
  });

  const { syncSubscriptionGovernanceSubmodel } = require('./basyxSyncService');
  try {
    await syncSubscriptionGovernanceSubmodel(tenantId);
  } catch (err) {
    console.warn('[provisioningService] BaSyx sync failed (non-blocking):', err.message);
  }

  const { createTenantOrg } = require('./grafanaService');
  try {
    await createTenantOrg(tenant, actorEmail);
  } catch (err) {
    console.warn('[provisioningService] Grafana provisioning failed (non-blocking):', err.message);
  }

  return { tenant, plan, kcResult };
}

module.exports = { provisionTenant };

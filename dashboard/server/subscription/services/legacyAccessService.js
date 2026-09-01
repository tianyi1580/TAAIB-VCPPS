const mongoose = require('mongoose');
const Users = require('../../models/Users');
const Companies = require('../../models/Companies');
const SimulationHistory = require('../../models/SimulationHistory');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const SubscriptionAccessExemption = require('../models/SubscriptionAccessExemption');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const TenantSubscription = require('../models/TenantSubscription');
const { TENANT_LIFECYCLE, TENANT_ROLES, USER_LIFECYCLE } = require('../config');
const { writeAudit } = require('./auditService');

function normalizeEmail(email) {
  return String(email || '').toLowerCase().trim();
}

function isValidObjectId(id) {
  if (!id) return false;
  const s = String(id);
  return mongoose.Types.ObjectId.isValid(s) && String(new mongoose.Types.ObjectId(s)) === s;
}

function toObjectIds(ids) {
  return [...new Set((ids || []).map((id) => String(id)).filter(isValidObjectId))]
    .map((id) => new mongoose.Types.ObjectId(id));
}

async function isCompanyExempt(companyId) {
  if (!companyId) return false;
  const hit = await SubscriptionAccessExemption.findOne({
    scope: 'company',
    companyId: String(companyId),
    active: true,
  }).lean();
  return Boolean(hit);
}

async function isUserExempt(userEmail) {
  const email = normalizeEmail(userEmail);
  if (!email) return false;
  const hit = await SubscriptionAccessExemption.findOne({
    scope: 'user',
    userEmail: email,
    active: true,
  }).lean();
  return Boolean(hit);
}

async function hasAccessExemption({ companyId, userEmail } = {}) {
  if (companyId && await isCompanyExempt(companyId)) {
    return { exempt: true, scope: 'company', companyId: String(companyId) };
  }
  if (userEmail && await isUserExempt(userEmail)) {
    return { exempt: true, scope: 'user', userEmail: normalizeEmail(userEmail) };
  }
  return { exempt: false };
}

async function grantBypass({
  companyId,
  userEmail,
  scope,
  reason = 'legacy_internal_user',
  grantedBy,
}) {
  if (!grantedBy) throw new Error('grantedBy required');
  if (!['company', 'user'].includes(scope)) throw new Error('scope must be company or user');

  const email = normalizeEmail(userEmail);
  if (scope === 'company') {
    if (!companyId) throw new Error('companyId required for company bypass');
  } else if (!email) {
    throw new Error('userEmail required for user bypass');
  }

  const filter = scope === 'company'
    ? { scope: 'company', companyId: String(companyId), active: true }
    : { scope: 'user', userEmail: email, active: true };

  let exemption = await SubscriptionAccessExemption.findOne(filter);
  if (exemption) {
    exemption.reason = reason;
    exemption.grantedBy = grantedBy;
    await exemption.save();
  } else {
    exemption = await SubscriptionAccessExemption.create({
      scope,
      companyId: companyId ? String(companyId) : undefined,
      userEmail: scope === 'user' ? email : undefined,
      reason,
      grantedBy,
      active: true,
    });
  }

  await writeAudit({
    actorEmail: grantedBy,
    actorRole: 'platform_admin',
    actionType: 'legacy_access.grant_bypass',
    targetEntityType: 'subscription_access_exemption',
    targetEntityId: String(exemption._id),
    summary: `Granted subscription bypass (${scope})`,
    details: { scope, companyId: companyId ? String(companyId) : null, userEmail: email || null, reason },
  });

  return exemption;
}

async function revokeBypass({ exemptionId, companyId, userEmail, scope, revokedBy }) {
  if (!revokedBy) throw new Error('revokedBy required');

  let exemption = null;
  if (exemptionId) {
    exemption = await SubscriptionAccessExemption.findById(exemptionId);
  } else if (scope === 'company' && companyId) {
    exemption = await SubscriptionAccessExemption.findOne({
      scope: 'company',
      companyId: String(companyId),
      active: true,
    });
  } else if (scope === 'user' && userEmail) {
    exemption = await SubscriptionAccessExemption.findOne({
      scope: 'user',
      userEmail: normalizeEmail(userEmail),
      active: true,
    });
  }

  if (!exemption || !exemption.active) throw new Error('Active exemption not found');

  exemption.active = false;
  exemption.revokedAt = new Date();
  exemption.revokedBy = revokedBy;
  await exemption.save();

  await writeAudit({
    actorEmail: revokedBy,
    actorRole: 'platform_admin',
    actionType: 'legacy_access.revoke_bypass',
    targetEntityType: 'subscription_access_exemption',
    targetEntityId: String(exemption._id),
    summary: `Revoked subscription bypass (${exemption.scope})`,
    details: {
      scope: exemption.scope,
      companyId: exemption.companyId,
      userEmail: exemption.userEmail,
    },
  });

  return exemption;
}

async function listLegacyUsers({ page = 1, limit = 50 } = {}) {
  const skip = (Math.max(1, page) - 1) * limit;
  const [users, total] = await Promise.all([
    Users.find({}).sort({ user_email: 1 }).skip(skip).limit(limit).lean(),
    Users.countDocuments({}),
  ]);

  const companyIdStrings = [...new Set(users.map((u) => String(u.company_id || '')).filter(Boolean))];
  const objectIds = toObjectIds(companyIdStrings);
  const emails = users.map((u) => normalizeEmail(u.user_email)).filter(Boolean);

  const [companies, tenants, tenantUsers, companyExemptions, userExemptions, simCounts] = await Promise.all([
    objectIds.length ? Companies.find({ _id: { $in: objectIds } }).lean() : Promise.resolve([]),
    objectIds.length ? SubscriptionTenant.find({ companyId: { $in: objectIds } }).lean() : Promise.resolve([]),
    emails.length ? SubscriptionTenantUser.find({ userEmail: { $in: emails } }).lean() : Promise.resolve([]),
    companyIdStrings.length
      ? SubscriptionAccessExemption.find({ scope: 'company', companyId: { $in: companyIdStrings }, active: true }).lean()
      : Promise.resolve([]),
    emails.length
      ? SubscriptionAccessExemption.find({ scope: 'user', userEmail: { $in: emails }, active: true }).lean()
      : Promise.resolve([]),
    companyIdStrings.length
      ? SimulationHistory.aggregate([
        { $match: { companyID: { $in: companyIdStrings } } },
        { $group: { _id: '$companyID', count: { $sum: 1 } } },
      ])
      : Promise.resolve([]),
  ]);

  const companyById = Object.fromEntries(companies.map((c) => [String(c._id), c]));
  const tenantByCompany = Object.fromEntries(tenants.map((t) => [String(t.companyId), t]));
  const tenantUserByEmail = Object.fromEntries(
    tenantUsers.map((u) => [normalizeEmail(u.userEmail), u])
  );
  const companyExemptSet = new Set(companyExemptions.map((e) => String(e.companyId)));
  const userExemptSet = new Set(userExemptions.map((e) => normalizeEmail(e.userEmail)));
  const simsByCompany = Object.fromEntries(simCounts.map((s) => [String(s._id), s.count]));

  const rows = users.map((u) => {
    const companyId = String(u.company_id || '');
    const email = normalizeEmail(u.user_email);
    const tenant = tenantByCompany[companyId] || null;
    const membership = tenantUserByEmail[email] || null;
    const companyExempt = companyExemptSet.has(companyId);
    const userExempt = userExemptSet.has(email);
    return {
      userId: String(u._id),
      userEmail: u.user_email,
      companyId,
      companyName: companyById[companyId]?.company_name || '—',
      simulationCount: simsByCompany[companyId] || 0,
      hasSubscriptionTenant: Boolean(tenant),
      tenantLifecycle: tenant?.lifecycleStatus || null,
      tenantUserRole: membership?.role || null,
      tenantUserStatus: membership?.status || null,
      bypassActive: companyExempt || userExempt,
      bypassScope: companyExempt ? 'company' : (userExempt ? 'user' : null),
      source: 'mongo_users',
    };
  });

  return { users: rows, total, page, limit, pages: Math.ceil(total / limit) || 1 };
}

async function listKeycloakUsersForAdmin({ max = 100 } = {}) {
  try {
    const {
      getKeycloakAdminToken,
      searchKeycloakUsers,
      describeAdminAuthConfig,
    } = require('./keycloakAdminService');

    if (typeof searchKeycloakUsers !== 'function') {
      return {
        users: [],
        available: false,
        message: 'Keycloak user listing is not available on this server build',
      };
    }

    const authConfig = describeAdminAuthConfig();
    const token = await getKeycloakAdminToken();
    if (!token) {
      return {
        users: [],
        available: false,
        message: authConfig.message || 'Keycloak admin credentials not configured on server',
      };
    }

    const kcUsers = await searchKeycloakUsers({ exact: false, max, first: 0 }, token);
    const emails = kcUsers.map((u) => normalizeEmail(u.email || u.username)).filter(Boolean);

    const mongoUsers = emails.length
      ? await Users.find({ user_email: { $in: emails } }).lean()
      : [];
    const mongoByEmail = Object.fromEntries(mongoUsers.map((u) => [normalizeEmail(u.user_email), u]));
    const tenantUsers = emails.length
      ? await SubscriptionTenantUser.find({ userEmail: { $in: emails } }).lean()
      : [];
    const tenantByEmail = Object.fromEntries(tenantUsers.map((u) => [normalizeEmail(u.userEmail), u]));
    const userExemptions = emails.length
      ? await SubscriptionAccessExemption.find({
        scope: 'user',
        userEmail: { $in: emails },
        active: true,
      }).lean()
      : [];
    const userExemptSet = new Set(userExemptions.map((e) => normalizeEmail(e.userEmail)));

    const companyIds = [...new Set(mongoUsers.map((u) => String(u.company_id)).filter(Boolean))];
    const companyExemptions = companyIds.length
      ? await SubscriptionAccessExemption.find({
        scope: 'company',
        companyId: { $in: companyIds },
        active: true,
      }).lean()
      : [];
    const companyExemptSet = new Set(companyExemptions.map((e) => String(e.companyId)));

    return {
      available: true,
      users: kcUsers.map((u) => {
        const email = normalizeEmail(u.email || u.username);
        const mongo = mongoByEmail[email];
        const companyId = mongo ? String(mongo.company_id) : null;
        return {
          keycloakId: u.id,
          username: u.username,
          email: u.email || null,
          firstName: u.firstName || null,
          lastName: u.lastName || null,
          enabled: u.enabled !== false,
          companyId,
          inMongoUsers: Boolean(mongo),
          hasSubscriptionMembership: Boolean(tenantByEmail[email]),
          bypassActive: userExemptSet.has(email) || (companyId && companyExemptSet.has(companyId)),
        };
      }),
    };
  } catch (err) {
    console.warn('[legacyAccessService] listKeycloakUsersForAdmin failed:', err.message);
    return {
      users: [],
      available: false,
      message: err.message || 'Failed to load Keycloak users',
    };
  }
}

/**
 * Create/activate an internal Active Full Scale tenant for a legacy company,
 * link existing Mongo Users as tenant members, and grant company bypass.
 */
async function activateInternalTenantForCompany({ companyId, performedBy, reason = 'legacy_internal_access' }) {
  if (!companyId) throw new Error('companyId required');
  if (!performedBy) throw new Error('performedBy required');
  if (!isValidObjectId(companyId)) throw new Error('Invalid companyId');

  const company = await Companies.findById(companyId);
  if (!company) throw new Error('Company not found');

  const plan = await SubscriptionPlan.findOne({ planCode: 'full_scale' })
    || await SubscriptionPlan.findOne({ unlimitedUsers: true }).sort({ level: -1 });
  if (!plan) throw new Error('Full Scale / unlimited plan not found — run Seed plans first');

  let tenant = await SubscriptionTenant.findOne({ companyId: company._id });
  if (!tenant) {
    const users = await Users.find({ company_id: String(companyId) }).sort({ _id: 1 });
    const primary = users[0];
    const primaryEmail = primary?.user_email || `${company.company_name}@internal.local`;
    tenant = await SubscriptionTenant.create({
      companyId: company._id,
      legalName: company.company_name,
      displayName: company.company_name,
      tenantType: 'enterprise',
      industrySector: 'internal',
      country: 'US',
      addressLine1: 'Internal',
      city: 'Internal',
      primaryContactFirstName: 'Internal',
      primaryContactLastName: 'Admin',
      primaryContactEmail: primaryEmail,
      requestedPlanCode: plan.planCode,
      approvedPlanId: plan._id,
      approvedAt: new Date(),
      approvedBy: performedBy,
      lifecycleStatus: TENANT_LIFECYCLE.ACTIVE,
      registrationSource: 'authenticated',
      fraudFlag: 'none',
      notesToAdmin: reason,
      tiemacInternal: true,
    });
  } else {
    tenant.approvedPlanId = plan._id;
    tenant.lifecycleStatus = TENANT_LIFECYCLE.ACTIVE;
    tenant.approvedAt = tenant.approvedAt || new Date();
    tenant.approvedBy = tenant.approvedBy || performedBy;
    tenant.tiemacInternal = true;
    await tenant.save();
  }

  await TenantSubscription.findOneAndUpdate(
    { tenantId: tenant._id },
    {
      $set: {
        planId: plan._id,
        subscriptionStatus: 'active',
        paymentStatus: 'bypassed',
        provisioningStatus: 'complete',
        activatedAt: new Date(),
      },
    },
    { upsert: true, new: true }
  );

  const mongoUsers = await Users.find({ company_id: String(companyId) });
  for (let i = 0; i < mongoUsers.length; i += 1) {
    const u = mongoUsers[i];
    const email = normalizeEmail(u.user_email);
    if (!email) continue;
    await SubscriptionTenantUser.findOneAndUpdate(
      { tenantId: tenant._id, userEmail: email },
      {
        $set: {
          companyId: company._id,
          userEmail: email,
          role: i === 0 ? TENANT_ROLES.TENANT_ADMIN : TENANT_ROLES.SIMULATION_ADMIN,
          status: USER_LIFECYCLE.ACTIVE,
          isPrimaryContact: i === 0,
          firstName: u.user_name || email.split('@')[0],
        },
        $setOnInsert: {
          tenantId: tenant._id,
        },
      },
      { upsert: true, new: true }
    );
  }

  const exemption = await grantBypass({
    scope: 'company',
    companyId: String(company._id),
    reason,
    grantedBy: performedBy,
  });

  try {
    const { provisionTenant } = require('./provisioningService');
    await provisionTenant(tenant._id, performedBy);
  } catch (err) {
    console.warn('[legacyAccessService] provision after internal activate failed (non-blocking):', err.message);
  }

  await writeAudit({
    tenantId: tenant._id,
    actorEmail: performedBy,
    actorRole: 'platform_admin',
    actionType: 'legacy_access.activate_internal_tenant',
    targetEntityType: 'subscription_tenant',
    targetEntityId: String(tenant._id),
    summary: `Activated internal Active tenant for legacy company ${company.company_name}`,
    details: { companyId: String(companyId), planCode: plan.planCode, reason },
  });

  return { tenant, exemption, plan, userCount: mongoUsers.length };
}

module.exports = {
  normalizeEmail,
  isCompanyExempt,
  isUserExempt,
  hasAccessExemption,
  grantBypass,
  revokeBypass,
  listLegacyUsers,
  listKeycloakUsersForAdmin,
  activateInternalTenantForCompany,
};

const express = require('express');
const {
  requirePlatformAdmin,
  requireWriteAdmin,
  requireBillingAdmin,
  requireAccessAdmin,
  requirePlatformPermission,
} = require('../middleware/subscriptionAuth');
const { resolvePrimaryPlatformRole } = require('../services/platformAdminPermissions');
const tenantService = require('../services/tenantService');
const paymentService = require('../services/paymentService');
const { writeAudit } = require('../services/auditService');
const configService = require('../services/configService');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const PlanEntitlement = require('../models/PlanEntitlement');
const KeycloakResourceMapping = require('../models/KeycloakResourceMapping');
const AuditLog = require('../models/AuditLog');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const accountSignupService = require('../services/accountSignupService');

const router = express.Router();
// All admin routes require at minimum a platform admin role; individual routes
// apply more specific guards (billing, access, write) as appropriate.
router.use(requirePlatformAdmin);

// Current admin identity + slide-13 permission flags for UI gating
router.get('/me', (req, res) => {
  const perms = req.auth.platformPermissions;
  res.json({
    status: true,
    email: req.auth.email,
    roles: perms.roles,
    primaryRole: perms.primaryRole,
    roleLabel: perms.roleLabel,
    permissions: {
      canViewAdmin: perms.canViewAdmin,
      canManageTenants: perms.canManageTenants,
      canManagePlans: perms.canManagePlans,
      canManageUpgrades: perms.canManageUpgrades,
      canManageAccountRequests: perms.canManageAccountRequests,
      canManageBilling: perms.canManageBilling,
      canManageAccess: perms.canManageAccess,
      canAssistOnboarding: perms.canAssistOnboarding,
      canStartCheckout: perms.canStartCheckout,
      canDeleteTenants: perms.canDeleteTenants,
      canRunSeed: perms.canRunSeed,
      canManageContent: perms.canManageContent,
      canManageSmtp: perms.canManageSmtp,
      canInvitePlatformStaff: perms.canInvitePlatformStaff,
      supportOnly: perms.supportOnly,
    },
  });
});

// --- Tenants ---
router.get('/tenants', async (req, res) => {
  try {
    const { status, page, limit } = req.query;
    const result = await tenantService.listTenants({ status, page: Number(page) || 1, limit: Number(limit) || 20 });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.get('/tenants/:tenantId', async (req, res) => {
  try {
    const data = await tenantService.getTenantById(req.params.tenantId);
    res.json({ status: true, ...data });
  } catch (err) {
    res.status(404).json({ status: false, message: err.message });
  }
});

router.get('/tenants/:tenantId/consultation-hours', async (req, res) => {
  try {
    const consultationHoursService = require('../services/consultationHoursService');
    const consultationHours = await consultationHoursService.getSummary(req.params.tenantId);
    res.json({ status: true, consultationHours });
  } catch (err) {
    res.status(404).json({ status: false, message: err.message });
  }
});

router.post('/tenants/:tenantId/consultation-hours/record', requireWriteAdmin, async (req, res) => {
  try {
    const consultationHoursService = require('../services/consultationHoursService');
    const { resolvePrimaryPlatformRole } = require('../services/platformAdminPermissions');
    const result = await consultationHoursService.recordUsage({
      tenantId: req.params.tenantId,
      hours: req.body.hours,
      description: req.body.description,
      sessionDate: req.body.sessionDate,
      recordedBy: req.auth.email,
      recordedByRole: resolvePrimaryPlatformRole(req.auth.roles) || 'platform_admin',
      entryType: req.body.entryType === 'adjustment' ? 'adjustment' : 'consumption',
      allowOverage: !!req.body.allowOverage,
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/tenants/:tenantId/review', requireWriteAdmin, async (req, res) => {
  try {
    const tenant = await tenantService.reviewTenant({
      tenantId: req.params.tenantId,
      action: req.body.action,
      performedBy: req.auth.email,
      performedByRole: resolvePrimaryPlatformRole(req.auth.roles) || 'platform_admin',
      notes: req.body.notes,
      planId: req.body.planId,
      riskFlag: req.body.riskFlag,
    });
    res.json({ status: true, tenant });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/tenants/:tenantId/resend-verification', requirePlatformPermission('canAssistOnboarding', 'Support or Subscription Administrator access required'), async (req, res) => {
  try {
    const result = await tenantService.resendVerificationEmail(req.params.tenantId);
    res.json({ status: true, emailSent: result.sent, verifyUrl: result.verifyUrl });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/tenants/:tenantId/suspend', requireWriteAdmin, async (req, res) => {
  try {
    const tenant = await tenantService.suspendTenant(req.params.tenantId, req.body.reason, req.auth.email);
    res.json({ status: true, tenant });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/tenants/:tenantId/reactivate', requireWriteAdmin, async (req, res) => {
  try {
    const tenant = await tenantService.reactivateTenant(req.params.tenantId, req.auth.email);
    res.json({ status: true, tenant });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// Hard delete — Super Admin only
router.delete('/tenants/:tenantId', requireWriteAdmin, async (req, res) => {
  try {
    const result = await tenantService.deleteTenant(req.params.tenantId, req.auth.email);
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/tenants/:tenantId/checkout', requirePlatformPermission('canStartCheckout', 'Subscription or Billing Administrator access required'), async (req, res) => {
  try {
    const { tenantId } = req.params;
    const data = await tenantService.getTenantById(tenantId);
    const session = await paymentService.createCheckoutSession({
      tenantId,
      planId: data.tenant.approvedPlanId,
      successUrl: req.body.successUrl,
      cancelUrl: req.body.cancelUrl,
      actorEmail: req.auth.email,
    });
    res.json({ status: true, session });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// --- Account sign-up requests (public user access) ---
router.get('/account-requests', async (req, res) => {
  try {
    const { status, page, limit } = req.query;
    const result = await accountSignupService.listSignupRequests({
      status,
      page: Number(page) || 1,
      limit: Number(limit) || 20,
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/account-requests/:requestId/approve', requireWriteAdmin, async (req, res) => {
  try {
    const request = await accountSignupService.approveSignupRequest(req.params.requestId, {
      performedBy: req.auth.email,
      notes: req.body.notes,
    });
    res.json({ status: true, request });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/account-requests/:requestId/reject', requireWriteAdmin, async (req, res) => {
  try {
    const request = await accountSignupService.rejectSignupRequest(req.params.requestId, {
      performedBy: req.auth.email,
      notes: req.body.notes || req.body.reason,
    });
    res.json({ status: true, request });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.delete('/account-requests/:requestId', requireWriteAdmin, async (req, res) => {
  try {
    const result = await accountSignupService.deleteSignupRequest(req.params.requestId, req.auth.email);
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.get('/tenants/:tenantId/users', async (req, res) => {
  try {
    const users = await SubscriptionTenantUser.find({ tenantId: req.params.tenantId });
    res.json({ status: true, users });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.patch('/tenants/:tenantId/users/:userId/status', requireWriteAdmin, async (req, res) => {
  try {
    const user = await tenantService.updateTenantUserStatus({
      tenantId: req.params.tenantId,
      userId: req.params.userId,
      status: req.body.status,
      performedBy: req.auth.email,
    });
    res.json({ status: true, user });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.patch('/tenants/:tenantId/users/:userId/role', requireWriteAdmin, async (req, res) => {
  try {
    const user = await tenantService.changeTenantUserRole({
      tenantId: req.params.tenantId,
      userId: req.params.userId,
      role: req.body.role,
      performedBy: req.auth.email,
    });
    res.json({ status: true, user });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/tenants/:tenantId/users/:userId/resend-invitation', requireWriteAdmin, async (req, res) => {
  try {
    const result = await tenantService.resendTenantInvitation({
      tenantId: req.params.tenantId,
      userId: req.params.userId,
      performedBy: req.auth.email,
    });
    res.json({
      status: true,
      emailSent: result.emailResult?.sent === true,
      acceptUrl: result.emailResult?.acceptUrl,
      invitation: result.invitation,
    });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/tenants/:tenantId/users/invite', requireWriteAdmin, async (req, res) => {
  try {
    const tenant = await require('../models/SubscriptionTenant').findById(req.params.tenantId);
    if (!tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });

    const { createOrResendInvite } = require('../services/invitationService');
    const { invitation, emailResult, resent } = await createOrResendInvite({
      tenant,
      invitedBy: req.auth.email,
      fields: {
        email: req.body.email,
        role: req.body.role,
        firstName: req.body.firstName,
        lastName: req.body.lastName,
        jobTitle: req.body.jobTitle,
        department: req.body.department,
        country: req.body.country,
        timezone: req.body.timezone,
        phone: req.body.phone,
        phoneCountryCode: req.body.phoneCountryCode,
        mfaRequired: req.body.mfaRequired,
        requiresTenantApproval: req.body.requiresTenantApproval,
      },
    });
    res.json({
      status: true,
      resent,
      invitation,
      emailSent: emailResult.sent === true,
      acceptUrl: emailResult.acceptUrl,
    });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

// --- Plans ---
router.get('/plans', async (req, res) => {
  const plans = await SubscriptionPlan.find({}).sort({ sortOrder: 1 });
  res.json({ status: true, plans });
});

router.get('/plans/:planId', async (req, res) => {
  const plan = await SubscriptionPlan.findById(req.params.planId);
  if (!plan) return res.status(404).json({ status: false, message: 'Plan not found' });
  const entitlements = await PlanEntitlement.find({ planId: plan._id });
  res.json({ status: true, plan, entitlements });
});

// Plan edits require write admin (not support-only)
router.put('/plans/:planId', requireWriteAdmin, async (req, res) => {
  try {
    const updates = { ...req.body };
    if (Object.prototype.hasOwnProperty.call(updates, 'trialDurationDays')) {
      const raw = updates.trialDurationDays;
      if (raw === null || raw === '' || raw === undefined) {
        updates.trialDurationDays = null;
      } else {
        const days = Number(raw);
        if (!Number.isFinite(days) || !Number.isInteger(days) || days < 1) {
          return res.status(400).json({
            status: false,
            message: 'trialDurationDays must be a positive integer (days), or empty to disable expiry',
          });
        }
        updates.trialDurationDays = days;
      }
    }
    const plan = await SubscriptionPlan.findByIdAndUpdate(req.params.planId, { $set: updates }, { new: true });
    await writeAudit({ actorEmail: req.auth.email, actorRole: req.auth.roles[0], actionType: 'plan.update', targetEntityType: 'subscription_plan', targetEntityId: req.params.planId, summary: `Updated plan ${plan.planCode}` });
    res.json({ status: true, plan });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.put('/plans/:planId/entitlements/:featureKey', requireWriteAdmin, async (req, res) => {
  try {
    const ent = await PlanEntitlement.findOneAndUpdate(
      { planId: req.params.planId, featureKey: req.params.featureKey },
      { $set: req.body },
      { upsert: true, new: true }
    );
    await writeAudit({
      actorEmail: req.auth.email,
      actorRole: req.auth.roles[0],
      actionType: 'plan_entitlement.update',
      targetEntityType: 'plan_entitlement',
      targetEntityId: `${req.params.planId}:${req.params.featureKey}`,
      summary: `Updated entitlement ${req.params.featureKey} for plan ${req.params.planId}`,
    });
    res.json({ status: true, entitlement: ent });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// --- Access Mappings (Access Admin only for writes) ---
router.get('/access-mappings', async (req, res) => {
  const mappings = await KeycloakResourceMapping.find({}).sort({ featureKey: 1 });
  res.json({ status: true, mappings });
});

router.put('/access-mappings/:featureKey', requireAccessAdmin, async (req, res) => {
  try {
    const mapping = await KeycloakResourceMapping.findOneAndUpdate(
      { featureKey: req.params.featureKey },
      { $set: { ...req.body, syncStatus: 'pending' } },
      { upsert: true, new: true }
    );
    await writeAudit({ actorEmail: req.auth.email, actorRole: req.auth.roles[0], actionType: 'access_mapping.update', targetEntityType: 'keycloak_resource_mapping', targetEntityId: req.params.featureKey, summary: `Updated KC mapping: ${req.params.featureKey}` });
    res.json({ status: true, mapping });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// POST /admin/access-mappings/sync — push Mongo mappings into Keycloak AuthZ
router.post('/access-mappings/sync', requireAccessAdmin, async (req, res) => {
  try {
    const { syncAllKeycloakAuthzMappings } = require('../services/keycloakAuthzSyncService');
    const result = await syncAllKeycloakAuthzMappings({ actorEmail: req.auth.email });
    await writeAudit({
      actorEmail: req.auth.email,
      actorRole: req.auth.roles[0],
      actionType: 'access_mapping.sync_keycloak',
      targetEntityType: 'keycloak_resource_mapping',
      summary: `Synced AuthZ mappings to Keycloak (${result.synced || 0} ok, ${result.failed || 0} failed)`,
      details: { clientId: result.clientId, synced: result.synced, failed: result.failed, skipped: result.skipped },
    });
    res.status(result.ok || result.skipped ? 200 : 207).json({ status: true, ...result });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// --- Stripe plan mappings (Billing Admin only for writes) ---
router.get('/payment/plan-mappings', async (req, res) => {
  const mappings = await paymentService.getPlanMappings();
  res.json({ status: true, mappings });
});

router.put('/payment/plan-mappings', requireBillingAdmin, async (req, res) => {
  try {
    const mapping = await paymentService.upsertPlanMapping({ ...req.body, adminEmail: req.auth.email });
    res.json({ status: true, mapping });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// --- Audit logs ---
router.get('/audit-logs', async (req, res) => {
  try {
    const { page = 1, limit = 50, tenantId } = req.query;
    const query = tenantId ? { tenantId } : {};
    const [logs, total] = await Promise.all([
      AuditLog.find(query).sort({ eventTimestamp: -1 }).skip((page - 1) * limit).limit(Number(limit)),
      AuditLog.countDocuments(query),
    ]);
    res.json({ status: true, logs, total, page: Number(page), pages: Math.ceil(total / limit) });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// --- Dashboard stats ---
router.get('/stats', async (req, res) => {
  try {
    const SubscriptionTenant = require('../models/SubscriptionTenant');
    const { TENANT_LIFECYCLE } = require('../config');
    const [pending, underReview, active, suspended, rejected] = await Promise.all([
      SubscriptionTenant.countDocuments({ lifecycleStatus: TENANT_LIFECYCLE.EMAIL_VERIFICATION_PENDING }),
      SubscriptionTenant.countDocuments({ lifecycleStatus: TENANT_LIFECYCLE.UNDER_REVIEW }),
      SubscriptionTenant.countDocuments({ lifecycleStatus: TENANT_LIFECYCLE.ACTIVE }),
      SubscriptionTenant.countDocuments({ lifecycleStatus: TENANT_LIFECYCLE.SUSPENDED }),
      SubscriptionTenant.countDocuments({ lifecycleStatus: TENANT_LIFECYCLE.REJECTED }),
    ]);
    res.json({ status: true, stats: { pending, underReview, active, suspended, rejected } });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// --- Seed ---
router.post('/seed', requireWriteAdmin, async (req, res) => {
  try {
    const { seedSubscriptionPlans } = require('../seed/seedPlans');
    const { seedKeycloakMappings } = require('../seed/seedKeycloakMappings');
    await seedSubscriptionPlans();
    await seedKeycloakMappings();
    let authzSync = null;
    try {
      const { syncAllKeycloakAuthzMappings } = require('../services/keycloakAuthzSyncService');
      authzSync = await syncAllKeycloakAuthzMappings({ actorEmail: req.auth.email });
    } catch (err) {
      authzSync = { ok: false, error: err.message };
    }
    res.json({ status: true, message: 'Plans and mappings seeded', authzSync });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// --- Analytics ---
router.get('/analytics', async (req, res) => {
  try {
    const { getAdminAnalytics } = require('../services/analyticsService');
    const data = await getAdminAnalytics();
    res.json({ status: true, ...data });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// --- Upgrade requests ---
router.get('/upgrade-requests', async (req, res) => {
  try {
    const { listUpgradeRequests } = require('../services/upgradeService');
    const requests = await listUpgradeRequests(req.query.status);
    res.json({ status: true, requests });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// --- Platform staff invite (super / legacy platform_admin only) ---
router.get('/platform-staff', requirePlatformPermission('canInvitePlatformStaff', 'Super Administrator access required'), async (req, res) => {
  try {
    const platformStaffService = require('../services/platformStaffService');
    const data = await platformStaffService.listPlatformStaffInvites();
    res.json({ status: true, ...data });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/platform-staff/invite', requirePlatformPermission('canInvitePlatformStaff', 'Super Administrator access required'), async (req, res) => {
  try {
    const platformStaffService = require('../services/platformStaffService');
    const result = await platformStaffService.invitePlatformStaff({
      email: req.body.email,
      firstName: req.body.firstName,
      lastName: req.body.lastName,
      username: req.body.username,
      role: req.body.role,
      notes: req.body.notes,
      invitedBy: req.auth.email,
    });
    res.json({
      status: true,
      invite: result.invite,
      createdUser: result.createdUser,
      emailSent: result.emailSent,
      loginUrl: result.loginUrl,
      temporaryPassword: result.temporaryPassword,
    });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// --- Legacy / pre-subscription users (visible to Super Admin; grant subscription bypass) ---
router.get('/legacy-users', requireWriteAdmin, async (req, res) => {
  try {
    const legacyAccessService = require('../services/legacyAccessService');
    const result = await legacyAccessService.listLegacyUsers({
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 50,
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.get('/legacy-users/keycloak', requireWriteAdmin, async (req, res) => {
  try {
    const legacyAccessService = require('../services/legacyAccessService');
    const result = await legacyAccessService.listKeycloakUsersForAdmin({
      max: Number(req.query.max) || 100,
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/legacy-users/grant-bypass', requireWriteAdmin, async (req, res) => {
  try {
    const legacyAccessService = require('../services/legacyAccessService');
    const exemption = await legacyAccessService.grantBypass({
      scope: req.body.scope === 'user' ? 'user' : 'company',
      companyId: req.body.companyId,
      userEmail: req.body.userEmail,
      reason: req.body.reason || 'legacy_internal_user',
      grantedBy: req.auth.email,
    });
    res.json({ status: true, exemption });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/legacy-users/revoke-bypass', requireWriteAdmin, async (req, res) => {
  try {
    const legacyAccessService = require('../services/legacyAccessService');
    const exemption = await legacyAccessService.revokeBypass({
      exemptionId: req.body.exemptionId,
      scope: req.body.scope,
      companyId: req.body.companyId,
      userEmail: req.body.userEmail,
      revokedBy: req.auth.email,
    });
    res.json({ status: true, exemption });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/legacy-users/activate-internal-tenant', requireWriteAdmin, async (req, res) => {
  try {
    const legacyAccessService = require('../services/legacyAccessService');
    const result = await legacyAccessService.activateInternalTenantForCompany({
      companyId: req.body.companyId,
      performedBy: req.auth.email,
      reason: req.body.reason || 'legacy_internal_access',
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// --- Tenant supporting documents (Pilot/FSD review) ---
router.get('/tenants/:tenantId/documents', async (req, res) => {
  try {
    const tenantDocumentService = require('../services/tenantDocumentService');
    const documents = await tenantDocumentService.listDocuments(req.params.tenantId);
    res.json({ status: true, documents });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/tenants/:tenantId/documents', requireWriteAdmin, async (req, res) => {
  try {
    const multer = require('multer');
    const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }).single('file');
    upload(req, res, async (err) => {
      if (err) return res.status(400).json({ status: false, message: err.message });
      try {
        const tenantDocumentService = require('../services/tenantDocumentService');
        const doc = await tenantDocumentService.createDocument({
          tenantId: req.params.tenantId,
          documentType: req.body.documentType || 'support_document',
          documentName: req.body.documentName,
          uploadedBy: req.auth.email,
          file: req.file,
          visibility: req.body.visibility || 'platform_only',
        });
        res.json({ status: true, document: doc });
      } catch (e) {
        res.status(400).json({ status: false, message: e.message });
      }
    });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/documents/:documentId/review', requireWriteAdmin, async (req, res) => {
  try {
    const tenantDocumentService = require('../services/tenantDocumentService');
    const document = await tenantDocumentService.reviewDocument(req.params.documentId, {
      reviewStatus: req.body.reviewStatus,
      reviewedBy: req.auth.email,
      notes: req.body.notes,
    });
    res.json({ status: true, document });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// --- BaSyx orphan AAS cleanup (shells with no Mongo simulation / vCPPS) ---
router.get('/basyx-orphans', requireWriteAdmin, async (req, res) => {
  try {
    const { scanOrphanShells } = require('../../services/basyxOrphanService');
    const result = await scanOrphanShells();
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/basyx-orphans/delete', requireWriteAdmin, async (req, res) => {
  try {
    const shellIds = Array.isArray(req.body?.shellIds) ? req.body.shellIds : [];
    if (!shellIds.length) {
      return res.status(400).json({ status: false, message: 'shellIds[] required' });
    }
    if (req.body?.confirm !== true) {
      return res.status(400).json({
        status: false,
        message: 'Set confirm:true after reviewing the dry-run orphan list',
      });
    }
    const { deleteOrphanShells } = require('../../services/basyxOrphanService');
    const result = await deleteOrphanShells(shellIds);
    await writeAudit({
      actorEmail: req.auth.email,
      actionType: 'basyx_orphans_delete',
      targetEntityType: 'basyx_shell',
      targetEntityId: shellIds.slice(0, 5).join(','),
      summary: `Deleted ${result.deleted}/${result.requested} orphan BaSyx shells`,
      details: {
        requested: result.requested,
        deleted: result.deleted,
        failed: result.failed,
      },
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

// --- AAS gateway job purge (aas_gateway_* debris; never api_keys / never active jobs) ---
router.get('/gateway-jobs', requireWriteAdmin, async (req, res) => {
  try {
    const { scanGatewayJobs } = require('../../services/gatewayJobPurgeService');
    const minAgeDays = req.query.minAgeDays != null ? Number(req.query.minAgeDays) : 30;
    const onlyOrphaned = String(req.query.onlyOrphaned ?? 'true').toLowerCase() !== 'false';
    const allowStuckActive = String(req.query.allowStuckActive ?? 'false').toLowerCase() === 'true';
    const result = await scanGatewayJobs({ minAgeDays, onlyOrphaned, allowStuckActive });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/gateway-jobs/purge', requireWriteAdmin, async (req, res) => {
  try {
    const jobIds = Array.isArray(req.body?.jobIds) ? req.body.jobIds : [];
    if (!jobIds.length) {
      return res.status(400).json({ status: false, message: 'jobIds[] required' });
    }
    if (req.body?.confirm !== true) {
      return res.status(400).json({
        status: false,
        message: 'Set confirm:true after reviewing the scan list',
      });
    }
    const minAgeDays = req.body?.minAgeDays != null ? Number(req.body.minAgeDays) : 30;
    const onlyOrphaned = req.body?.onlyOrphaned !== false;
    const allowStuckActive = req.body?.allowStuckActive === true;
    const { purgeGatewayJobs } = require('../../services/gatewayJobPurgeService');
    const result = await purgeGatewayJobs(jobIds, { minAgeDays, onlyOrphaned, allowStuckActive });
    await writeAudit({
      actorEmail: req.auth.email,
      actionType: 'gateway_jobs_purge',
      targetEntityType: 'aas_gateway_job',
      targetEntityId: jobIds.slice(0, 5).join(','),
      summary: `Purged ${result.deleted}/${result.requested} AAS gateway job(s)`,
      details: {
        requested: result.requested,
        deleted: result.deleted,
        skipped: result.skipped,
        failed: result.failed,
        minAgeDays: result.minAgeDays,
        onlyOrphaned: result.onlyOrphaned,
        allowStuckActive: result.allowStuckActive,
      },
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

// --- Industry Explorer template registry (Tier 1 / Level 0) ---
router.get('/industry-templates', async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const templates = await industryTemplateService.listTemplates({ status: req.query.status });
    res.json({ status: true, templates });
  } catch (err) {
    res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

router.get('/industry-templates/simulations', async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const result = await industryTemplateService.listMarkableSimulations({
      companyId: req.query.companyId,
      q: req.query.q,
      page: req.query.page,
      limit: req.query.limit,
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

const starterDocumentAdminRoutes = require('./starterDocumentAdminRoutes');
const { PLATFORM_ROLES } = require('../config');
const {
  setUseCasePublication,
} = require('../services/starterDocuments/starterDocumentPublicService');
const { StarterDocumentDomainError } = require('../services/starterDocuments/starterDocumentErrors');

function requireSuperAdmin(req, res, next) {
  const roles = req.auth?.roles || [];
  if (!roles.includes(PLATFORM_ROLES.SUPER_ADMIN)) {
    return res.status(403).json({ status: false, message: 'Tiemac Super Administrator access required' });
  }
  return next();
}

const adminSimulationCopyService = require('../services/adminSimulationCopyService');

function copyActor(req) {
  return {
    email: req.auth?.email || '',
    userId: req.auth?.userId || '',
    role: resolvePrimaryPlatformRole(req.auth?.roles) || 'platform_super_admin',
  };
}

router.get('/scaffoldings', requireSuperAdmin, async (req, res) => {
  try {
    const result = await adminSimulationCopyService.searchScaffoldings({
      companyId: req.query.companyId,
      userId: req.query.userId,
      q: req.query.q,
      page: req.query.page,
      limit: req.query.limit,
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

router.post('/scaffoldings/copy/preview', requireSuperAdmin, async (req, res) => {
  try {
    const result = await adminSimulationCopyService.previewScaffoldingCopy({
      sourceSimulationIds: req.body?.sourceSimulationIds,
      targetTenantId: req.body?.targetTenantId,
      targetUserId: req.body?.targetUserId,
      actor: copyActor(req),
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

router.post('/scaffoldings/copy', requireSuperAdmin, async (req, res) => {
  try {
    const result = await adminSimulationCopyService.copyScaffoldings({
      sourceSimulationIds: req.body?.sourceSimulationIds,
      targetTenantId: req.body?.targetTenantId,
      targetUserId: req.body?.targetUserId,
      edited: req.body?.edited,
      actor: copyActor(req),
    });
    res.status(201).json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ status: false, message: err.message, details: err.details });
  }
});

/** Publish / unpublish a starter use case for the anonymous catalog (Phase E). Super Admin only. */
router.patch('/starter-use-cases/:templateId/publication', requireSuperAdmin, async (req, res) => {
  try {
    const target = req.body?.target;
    if (!target || !['draft', 'published', 'archived'].includes(String(target))) {
      return res.status(400).json({ status: false, message: 'target must be draft, published, or archived' });
    }
    const useCase = await setUseCasePublication({
      templateId: req.params.templateId,
      target: String(target),
      actorEmail: req.auth?.email || '',
    });
    await writeAudit({
      tenantId: useCase.ownerTenantId,
      actorEmail: req.auth?.email,
      actorUserId: req.auth?.userId,
      actorRole: req.auth?.roles?.[0],
      actionType: 'starter_use_case_publication',
      targetEntityType: 'industry_use_case_template',
      targetEntityId: useCase.id,
      summary: `Set starter publication to ${target} for ${useCase.id}`,
      details: { templateId: useCase.id, publication: target },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ status: true, useCase });
  } catch (err) {
    if (err instanceof StarterDocumentDomainError) {
      const code = err.code === 'NOT_FOUND' ? 404 : 400;
      return res.status(code).json({ status: false, code: err.code, message: err.message });
    }
    res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

router.use(
  '/starter-use-cases/:templateId/documents',
  starterDocumentAdminRoutes
);

router.get('/industry-templates/:id', async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const template = await industryTemplateService.getTemplateById(req.params.id);
    res.json({ status: true, template });
  } catch (err) {
    res.status(err.statusCode || 404).json({ status: false, message: err.message });
  }
});

router.post('/industry-templates', requireWriteAdmin, async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const result = await industryTemplateService.markSimulation({
      sourceSimulationId: req.body.sourceSimulationId,
      templateId: req.body.templateId,
      displayName: req.body.displayName,
      version: req.body.version,
      status: req.body.status,
      summary: req.body.summary,
      defaultStartRoute: req.body.defaultStartRoute,
      provisionedHtml: req.body.provisionedHtml,
      canDoHtml: req.body.canDoHtml,
      lockedHtml: req.body.lockedHtml,
      videoUrl: req.body.videoUrl,
      sortOrder: req.body.sortOrder,
      actorEmail: req.auth.email,
      actorRole: resolvePrimaryPlatformRole(req.auth.roles) || 'platform_admin',
    });
    res.status(result.created ? 201 : 200).json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

router.patch('/industry-templates/:id', requireWriteAdmin, async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const template = await industryTemplateService.updateTemplate(req.params.id, {
      templateId: req.body.templateId,
      displayName: req.body.displayName,
      version: req.body.version,
      status: req.body.status,
      summary: req.body.summary,
      defaultStartRoute: req.body.defaultStartRoute,
      provisionedHtml: req.body.provisionedHtml,
      canDoHtml: req.body.canDoHtml,
      lockedHtml: req.body.lockedHtml,
      videoUrl: req.body.videoUrl,
      sortOrder: req.body.sortOrder,
      actorEmail: req.auth.email,
      actorRole: resolvePrimaryPlatformRole(req.auth.roles) || 'platform_admin',
    });
    res.json({ status: true, template });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

router.post('/industry-templates/:id/unmark', requireWriteAdmin, async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const template = await industryTemplateService.unmarkTemplate(req.params.id, {
      actorEmail: req.auth.email,
      actorRole: resolvePrimaryPlatformRole(req.auth.roles) || 'platform_admin',
    });
    res.json({ status: true, template });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

router.post('/industry-templates/:id/delete', requireWriteAdmin, async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const template = await industryTemplateService.deleteTemplate(req.params.id, {
      actorEmail: req.auth.email,
      actorRole: resolvePrimaryPlatformRole(req.auth.roles) || 'platform_admin',
    });
    res.json({ status: true, deleted: true, template });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

// --- Platform Content CMS ---
const {
  pageUpdateSchema,
  navigationUpdateSchema,
  industryExplorerUpdateSchema,
  brandUpdateSchema,
  publishAllSchema,
  parseOrThrow,
} = require('../validation/contentSchemas');
const platformContentService = require('../services/platformContentService');

router.get('/platform-content', async (req, res) => {
  try {
    const bundle = await platformContentService.getAdminBundle();
    res.json({ status: true, ...bundle });
  } catch (err) {
    res.status(err.status || 500).json({ status: false, message: err.message });
  }
});

router.put('/platform-content/pages/:slug/draft', requireWriteAdmin, async (req, res) => {
  try {
    const parsed = parseOrThrow(pageUpdateSchema, req.body, 'Page update validation failed');
    const store = await platformContentService.updateDraftPage(
      req.params.slug,
      parsed.page,
      parsed.expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      draftVersion: store.draftVersion,
      page: store.draft.pages[req.params.slug],
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.post('/platform-content/pages/:slug/publish', requireWriteAdmin, async (req, res) => {
  try {
    const expectedDraftVersion = Number(req.body?.expectedDraftVersion);
    const store = await platformContentService.publishPage(
      req.params.slug,
      expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      publishedVersion: store.publishedVersion,
      draftVersion: store.draftVersion,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.post('/platform-content/pages/:slug/revert', requireWriteAdmin, async (req, res) => {
  try {
    const expectedDraftVersion = Number(req.body?.expectedDraftVersion);
    const store = await platformContentService.revertPageDraft(
      req.params.slug,
      expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      draftVersion: store.draftVersion,
      page: store.draft.pages[req.params.slug],
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.put('/platform-content/navigation/draft', requireWriteAdmin, async (req, res) => {
  try {
    const parsed = parseOrThrow(navigationUpdateSchema, req.body, 'Navigation update validation failed');
    const store = await platformContentService.updateDraftNavigation(
      parsed.navigation,
      parsed.expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      draftVersion: store.draftVersion,
      navigation: store.draft.navigation,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.post('/platform-content/navigation/publish', requireWriteAdmin, async (req, res) => {
  try {
    const expectedDraftVersion = Number(req.body?.expectedDraftVersion);
    const store = await platformContentService.publishNavigation(
      expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      publishedVersion: store.publishedVersion,
      draftVersion: store.draftVersion,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.post('/platform-content/navigation/revert', requireWriteAdmin, async (req, res) => {
  try {
    const expectedDraftVersion = Number(req.body?.expectedDraftVersion);
    const store = await platformContentService.revertNavigationDraft(
      expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      draftVersion: store.draftVersion,
      navigation: store.draft.navigation,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.put('/platform-content/industry-explorer/draft', requireWriteAdmin, async (req, res) => {
  try {
    const parsed = parseOrThrow(industryExplorerUpdateSchema, req.body, 'Industry Explorer update validation failed');
    const store = await platformContentService.updateDraftIndustryExplorer(
      parsed.industryExplorer,
      parsed.expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      draftVersion: store.draftVersion,
      industryExplorer: store.draft.industryExplorer,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.post('/platform-content/industry-explorer/publish', requireWriteAdmin, async (req, res) => {
  try {
    const expectedDraftVersion = Number(req.body?.expectedDraftVersion);
    const store = await platformContentService.publishIndustryExplorer(
      expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      publishedVersion: store.publishedVersion,
      draftVersion: store.draftVersion,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.post('/platform-content/industry-explorer/revert', requireWriteAdmin, async (req, res) => {
  try {
    const expectedDraftVersion = Number(req.body?.expectedDraftVersion);
    const store = await platformContentService.revertIndustryExplorerDraft(
      expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      draftVersion: store.draftVersion,
      industryExplorer: store.draft.industryExplorer,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.put('/platform-content/brand/draft', requireWriteAdmin, async (req, res) => {
  try {
    const parsed = parseOrThrow(brandUpdateSchema, req.body, 'Brand update validation failed');
    const store = await platformContentService.updateDraftBrand(
      parsed.brand,
      parsed.expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      draftVersion: store.draftVersion,
      brand: store.draft.brand,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.post('/platform-content/brand/publish', requireWriteAdmin, async (req, res) => {
  try {
    const expectedDraftVersion = Number(req.body?.expectedDraftVersion);
    const store = await platformContentService.publishBrand(
      expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      publishedVersion: store.publishedVersion,
      draftVersion: store.draftVersion,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.post('/platform-content/brand/revert', requireWriteAdmin, async (req, res) => {
  try {
    const expectedDraftVersion = Number(req.body?.expectedDraftVersion);
    const store = await platformContentService.revertBrandDraft(
      expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      draftVersion: store.draftVersion,
      brand: store.draft.brand,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.post('/platform-content/publish-all', requireWriteAdmin, async (req, res) => {
  try {
    const parsed = parseOrThrow(publishAllSchema, req.body, 'Publish-all validation failed');
    const store = await platformContentService.publishAllCoreContent(
      parsed.expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({
      status: true,
      publishedVersion: store.publishedVersion,
      draftVersion: store.draftVersion,
    });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

router.post('/platform-content/draft/reset-to-seed', requireWriteAdmin, async (req, res) => {
  try {
    const expectedDraftVersion = Number(req.body?.expectedDraftVersion);
    const store = await platformContentService.resetDraftToSeed(
      expectedDraftVersion,
      platformContentService.actorFromRequest(req),
      platformContentService.requestMeta(req),
    );
    res.json({ status: true, draftVersion: store.draftVersion });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentDraftVersion: err.currentDraftVersion,
    });
  }
});

const landingHomeService = require('../services/landingHomeService');
const { saveDraftRequestSchema, publishRequestSchema, parseOrThrow: parseLandingOrThrow } = require('../validation/landingHomeSchemas');

router.get('/landing-home', async (req, res) => {
  try {
    const bundle = await landingHomeService.getAdminHome();
    res.json({ status: true, ...bundle });
  } catch (err) {
    res.status(err.status || 500).json({ status: false, message: err.message });
  }
});

router.put('/landing-home/draft', requireWriteAdmin, async (req, res) => {
  try {
    const parsed = parseLandingOrThrow(saveDraftRequestSchema, req.body, 'Landing home draft validation failed');
    const result = await landingHomeService.saveDraft(parsed.page, parsed.expectedRevision, req);
    res.json({ status: true, ...result });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentRevision: err.currentRevision,
    });
  }
});

router.post('/landing-home/publish', requireWriteAdmin, async (req, res) => {
  try {
    const parsed = parseLandingOrThrow(publishRequestSchema, req.body, 'Landing home publish validation failed');
    const result = await landingHomeService.publish(parsed.expectedRevision, req);
    res.json({ status: true, ...result });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({
      status: false,
      error: err.code || 'SERVER_ERROR',
      message: err.message,
      currentRevision: err.currentRevision,
    });
  }
});

router.post('/landing-home/reset-draft', requireWriteAdmin, async (req, res) => {
  try {
    const result = await landingHomeService.resetDraftFromSeed(req);
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ status: false, message: err.message });
  }
});

router.get('/landing-home/assets', async (req, res) => {
  try {
    const assets = await landingHomeService.listAssets();
    res.json({ status: true, assets });
  } catch (err) {
    res.status(err.status || 500).json({ status: false, message: err.message });
  }
});

router.post('/landing-home/assets', requireWriteAdmin, async (req, res) => {
  try {
    const multer = require('multer');
    const allowed = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']);
    const upload = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => cb(null, allowed.has(file.mimetype)),
    }).single('file');

    upload(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res.status(400).json({ status: false, message: uploadErr.message });
      }
      if (!req.file) {
        return res.status(400).json({ status: false, message: 'Image file required.' });
      }
      try {
        const asset = await landingHomeService.saveUploadedAsset(req.file);
        res.status(201).json({ status: true, asset });
      } catch (err) {
        res.status(err.status || 500).json({ status: false, message: err.message });
      }
    });
  } catch (err) {
    res.status(err.status || 500).json({ status: false, message: err.message });
  }
});

module.exports = router;

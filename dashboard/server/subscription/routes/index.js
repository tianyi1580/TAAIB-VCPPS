const express = require('express');
const {
  requireSubscriptionModule,
  attachAuth,
  requirePlatformAdmin,
  requireTenantAdmin,
} = require('../middleware/subscriptionAuth');
const tenantService = require('../services/tenantService');
const paymentService = require('../services/paymentService');
const entitlementService = require('../services/entitlementService');
const { writeAudit } = require('../services/auditService');
const { listProviderTypes } = require('../payments/registry');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const PlanEntitlement = require('../models/PlanEntitlement');
const KeycloakResourceMapping = require('../models/KeycloakResourceMapping');
const PaymentPlanMapping = require('../models/PaymentPlanMapping');
const TenantUser = require('../models/TenantUser');
const TenantInvitation = require('../models/TenantInvitation');
const AuditLog = require('../models/AuditLog');
const Tenant = require('../models/Tenant');
const { PAYMENT_PROVIDER_TYPES } = require('../config');
const crypto = require('crypto');

const router = express.Router();

router.use(requireSubscriptionModule);

// --- Public ---
router.post('/public/register', async (req, res) => {
  try {
    const { companyName, primaryContactEmail, contactName, keycloakUserId } = req.body;
    if (!companyName || !primaryContactEmail) {
      return res.status(400).json({ status: false, message: 'companyName and primaryContactEmail required' });
    }
    const result = await tenantService.registerTenant({
      companyName,
      primaryContactEmail,
      contactName,
      keycloakUserId,
    });
    res.json({
      status: true,
      tenantId: result.tenant._id,
      lifecycleStatus: result.tenant.lifecycleStatus,
      emailSent: result.emailResult?.sent === true,
      verificationLink:
        !result.emailResult?.sent || process.env.NODE_ENV === 'development'
          ? result.emailResult?.verifyUrl
          : undefined,
      verificationToken: process.env.NODE_ENV === 'development' ? result.verificationToken : undefined,
    });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.get('/public/verify-email', async (req, res) => {
  try {
    const { token } = req.query;
    const tenant = await tenantService.verifyEmail(token);
    res.json({ status: true, tenantId: tenant._id, lifecycleStatus: tenant.lifecycleStatus });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// Webhooks mounted in server/index.js with raw body parser

// --- Authenticated ---
router.use(attachAuth);

router.get('/me/context', async (req, res) => {
  try {
    const { email } = req.auth;
    const companyId = req.query.companyId || req.body?.companyId;
    if (!companyId) return res.status(400).json({ status: false, message: 'companyId required' });
    const ctx = await tenantService.getTenantContext(companyId, email);
    res.json({ status: true, context: ctx });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/enforcement/can-access', async (req, res) => {
  try {
    const { companyId, featureKey, scope } = req.body;
    const result = await entitlementService.canAccess({
      companyId,
      featureKey,
      scope,
      keycloakRoles: req.auth.roles,
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/enforcement/simulation-quota', async (req, res) => {
  try {
    const { companyId } = req.body;
    const result = await entitlementService.checkSimulationQuota(companyId);
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// --- Platform Admin ---
router.get('/admin/tenants', requirePlatformAdmin, async (req, res) => {
  const tenants = await tenantService.listTenantsByStatus(req.query.status);
  res.json({ status: true, tenants });
});

router.post('/admin/tenants/:tenantId/review', requirePlatformAdmin, async (req, res) => {
  try {
    const tenant = await tenantService.reviewTenant({
      tenantId: req.params.tenantId,
      action: req.body.action,
      performedBy: req.auth.email,
      notes: req.body.notes,
      planId: req.body.planId,
    });
    res.json({ status: true, tenant });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/admin/tenants/:tenantId/resend-verification', requirePlatformAdmin, async (req, res) => {
  try {
    const result = await tenantService.resendVerificationEmail(req.params.tenantId);
    res.json({
      status: true,
      emailSent: result.emailResult?.sent === true,
      verificationLink: result.emailResult?.verifyUrl,
    });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/admin/tenants/:tenantId/checkout', requirePlatformAdmin, async (req, res) => {
  try {
    const session = await tenantService.startPayment(
      req.params.tenantId,
      req.body.successUrl,
      req.body.cancelUrl
    );
    res.json({ status: true, session });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.get('/admin/plans', requirePlatformAdmin, async (req, res) => {
  const plans = await SubscriptionPlan.find({}).sort({ level: 1 });
  res.json({ status: true, plans });
});

router.put('/admin/plans/:planId', requirePlatformAdmin, async (req, res) => {
  const plan = await SubscriptionPlan.findByIdAndUpdate(req.params.planId, req.body, { new: true });
  res.json({ status: true, plan });
});

router.get('/admin/plans/:planId/entitlements', requirePlatformAdmin, async (req, res) => {
  const entitlements = await PlanEntitlement.find({ planId: req.params.planId });
  res.json({ status: true, entitlements });
});

router.put('/admin/plans/:planId/entitlements/:featureKey', requirePlatformAdmin, async (req, res) => {
  const ent = await PlanEntitlement.findOneAndUpdate(
    { planId: req.params.planId, featureKey: req.params.featureKey },
    req.body,
    { upsert: true, new: true }
  );
  res.json({ status: true, entitlement: ent });
});

router.get('/admin/access-mappings', requirePlatformAdmin, async (req, res) => {
  const mappings = await KeycloakResourceMapping.find({});
  res.json({ status: true, mappings });
});

router.put('/admin/access-mappings/:featureKey', requirePlatformAdmin, async (req, res) => {
  const mapping = await KeycloakResourceMapping.findOneAndUpdate(
    { featureKey: req.params.featureKey },
    req.body,
    { upsert: true, new: true }
  );
  res.json({ status: true, mapping });
});

router.get('/admin/payment/providers', requirePlatformAdmin, async (req, res) => {
  res.json({ status: true, providerTypes: listProviderTypes() });
});

router.get('/admin/payment/configurations', requirePlatformAdmin, async (req, res) => {
  const configurations = await paymentService.listConfigurations(req.query.providerType);
  res.json({ status: true, configurations });
});

router.post('/admin/payment/connect', requirePlatformAdmin, async (req, res) => {
  try {
    const config = await paymentService.connectProvider({
      providerType: req.body.providerType || PAYMENT_PROVIDER_TYPES.STRIPE,
      label: req.body.label,
      mode: req.body.mode || 'test',
      publishableKey: req.body.publishableKey,
      credentials: req.body.credentials,
      actorEmail: req.auth.email,
      activate: req.body.activate !== false,
    });
    res.json({ status: true, configuration: config });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/admin/payment/configurations/:configurationId/activate', requirePlatformAdmin, async (req, res) => {
  try {
    const config = await paymentService.activateConfiguration(req.params.configurationId, req.auth.email);
    res.json({ status: true, configuration: config });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/admin/payment/configurations/:configurationId/disconnect', requirePlatformAdmin, async (req, res) => {
  try {
    const config = await paymentService.disconnectConfiguration(req.params.configurationId, req.auth.email);
    res.json({ status: true, configuration: config });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.put('/admin/payment/plan-mappings', requirePlatformAdmin, async (req, res) => {
  try {
    const mapping = await paymentService.upsertPlanMapping(req.body);
    res.json({ status: true, mapping });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.get('/admin/payment/plan-mappings', requirePlatformAdmin, async (req, res) => {
  const mappings = await PaymentPlanMapping.find({}).populate('planId');
  res.json({ status: true, mappings });
});

router.get('/admin/audit-logs', requirePlatformAdmin, async (req, res) => {
  const logs = await AuditLog.find({}).sort({ createdAt: -1 }).limit(200);
  res.json({ status: true, logs });
});

router.post('/admin/seed-plans', requirePlatformAdmin, async (req, res) => {
  const { seedSubscriptionPlans } = require('../seed/seedPlans');
  await seedSubscriptionPlans();
  res.json({ status: true, message: 'Plans seeded' });
});

// --- Tenant Admin ---
router.get('/tenant/dashboard', requireTenantAdmin, async (req, res) => {
  const companyId = req.query.companyId;
  const ctx = await tenantService.getTenantContext(companyId, req.auth.email);
  res.json({ status: true, context: ctx });
});

router.get('/tenant/users', requireTenantAdmin, async (req, res) => {
  const tenant = await Tenant.findOne({ companyId: req.query.companyId });
  if (!tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
  const users = await TenantUser.find({ tenantId: tenant._id });
  res.json({ status: true, users });
});

router.post('/tenant/invitations', requireTenantAdmin, async (req, res) => {
  try {
    const tenant = await Tenant.findOne({ companyId: req.body.companyId });
    if (!tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });

    const quota = await entitlementService.checkUserQuota(tenant._id);
    if (!quota.allowed) {
      return res.status(403).json({ status: false, message: 'User limit reached', ...quota });
    }

    const token = crypto.randomBytes(24).toString('hex');
    const invitation = await TenantInvitation.create({
      tenantId: tenant._id,
      email: req.body.email,
      role: req.body.role || 'tenant_user',
      token,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      invitedBy: req.auth.email,
    });

    await writeAudit({
      actorEmail: req.auth.email,
      action: 'tenant.invite_user',
      resourceType: 'invitation',
      resourceId: invitation._id,
      tenantId: tenant._id,
      details: { email: req.body.email },
    });

    res.json({ status: true, invitation: { email: invitation.email, expiresAt: invitation.expiresAt } });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/tenant/checkout', requireTenantAdmin, async (req, res) => {
  try {
    const tenant = await Tenant.findOne({ companyId: req.body.companyId });
    if (!tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const session = await tenantService.startPayment(
      tenant._id,
      req.body.successUrl,
      req.body.cancelUrl
    );
    res.json({ status: true, session });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/tenant/upgrade-request', requireTenantAdmin, async (req, res) => {
  const tenant = await Tenant.findOne({ companyId: req.body.companyId });
  if (!tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
  await writeAudit({
    actorEmail: req.auth.email,
    action: 'tenant.upgrade_request',
    resourceType: 'tenant',
    resourceId: tenant._id,
    tenantId: tenant._id,
    details: req.body,
  });
  res.json({ status: true, message: 'Upgrade request recorded' });
});

module.exports = router;

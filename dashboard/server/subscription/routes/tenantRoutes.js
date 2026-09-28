const express = require('express');
const { requireAuth, requireTenantAdmin, requireTenantBilling } = require('../middleware/subscriptionAuth');
const tenantService = require('../services/tenantService');
const paymentService = require('../services/paymentService');
const { writeAudit } = require('../services/auditService');
const { enforceUserInvite } = require('../enforcement/userLimits');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const TenantUpgradeRequest = require('../models/TenantUpgradeRequest');
const { createOrResendInvite } = require('../services/invitationService');
const { canAccess, checkSimulationQuota } = require('../services/entitlementService');
const { mapSimulationQuotaResult } = require('../services/industryExplorerService');
const { assertCompanyAccess } = require('../services/tenantIsolation');
const { TENANT_ROLES } = require('../config');

const INVITABLE_ROLES = [
  TENANT_ROLES.SIMULATION_ADMIN,
  TENANT_ROLES.SIMULATION_USER,
  TENANT_ROLES.SMART_MANUFACTURING_USER,
  TENANT_ROLES.INTELLIGENCE_LAYER_USER,
  TENANT_ROLES.DATA_UPLOAD_USER,
  TENANT_ROLES.DASHBOARD_VIEWER,
  TENANT_ROLES.READ_ONLY_USER,
  TENANT_ROLES.TENANT_BILLING_CONTACT,
];

const router = express.Router();

// GET /api/subscription/tenant/me — role + slide-14 permission flags
router.get('/me', requireAuth, async (req, res) => {
  try {
    const companyId = req.query.companyId;
    if (!companyId) return res.status(400).json({ status: false, message: 'companyId required' });

    const isolation = await assertCompanyAccess(req.auth, companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }

    const ctx = await tenantService.getTenantContext(isolation.companyId, req.auth.email, {
      tenantId: isolation.tenantId,
      roles: req.auth.roles,
    });
    if (!ctx?.tenantUser) {
      return res.status(404).json({ status: false, message: 'Tenant membership not found' });
    }

    res.json({
      status: true,
      email: req.auth.email,
      role: ctx.tenantUser.role,
      roleLabel: ctx.permissions?.roleLabel || ctx.tenantUser.role,
      permissions: ctx.permissions,
      isTiemac: ctx.isTiemac === true,
      canMarkIndustryTemplates: ctx.canMarkIndustryTemplates === true,
    });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// GET /api/subscription/tenant/context
router.get('/context', requireAuth, async (req, res) => {
  try {
    const companyId = req.query.companyId;
    if (!companyId) return res.status(400).json({ status: false, message: 'companyId required' });

    const isolation = await assertCompanyAccess(req.auth, companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }

    const ctx = await tenantService.getTenantContext(isolation.companyId, req.auth.email, {
      tenantId: isolation.tenantId,
      roles: req.auth.roles,
    });
    const requestedId = String(companyId);
    const resolvedId = isolation.companyId ? String(isolation.companyId) : requestedId;
    res.json({
      status: true,
      context: ctx,
      resolvedCompanyId: resolvedId !== requestedId || isolation.resolvedViaEmail ? isolation.companyId : undefined,
    });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

/**
 * GET /api/subscription/tenant/grafana?companyId=
 * Deck Phase 3: Tenant Admin READY deep link status.
 */
router.get('/grafana', requireAuth, async (req, res) => {
  try {
    const companyId = req.query.companyId;
    if (!companyId) return res.status(400).json({ status: false, message: 'companyId required' });

    const isolation = await assertCompanyAccess(req.auth, companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }

    const effectiveCompanyId = isolation.resolvedViaEmail ? isolation.companyId : companyId;
    const ctx = await tenantService.getTenantContext(effectiveCompanyId, req.auth.email);
    if (!ctx?.tenant) {
      return res.status(404).json({ status: false, message: 'No subscription tenant', ready: false });
    }

    const { getTenantGrafanaStatus } = require('../services/grafanaOutboxService');
    const grafana = await getTenantGrafanaStatus({
      tenant: ctx.tenant,
      companyId: effectiveCompanyId,
      createdByUserId: req.auth.userId,
      actorEmail: req.auth.email,
    });

    // Await membership sync so Open Grafana links land on a pre-created tenant-org user
    // (avoids first Keycloak login creating an empty Main Org session).
    if (grafana.ready && ctx.tenantUser?._id) {
      try {
        const { syncTenantUserGrafanaAccess } = require('../services/grafanaService');
        await syncTenantUserGrafanaAccess({
          tenantId: ctx.tenant._id,
          userId: ctx.tenantUser._id,
        });
      } catch (syncErr) {
        console.warn('[tenant/grafana] membership sync skipped:', syncErr.message);
      }
    }

    return res.json({
      status: true,
      ...grafana,
    });
  } catch (err) {
    console.error('[subscription/tenant/grafana]', err);
    res.status(500).json({ status: false, message: err.message });
  }
});

const TELEMETRY_CONSOLE_MIN_LEVEL = 3;

async function loadTelemetryConsoleContext(req, res) {
  const companyId = req.query.companyId || req.body?.companyId;
  if (!companyId) {
    res.status(400).json({ status: false, message: 'companyId required', reason: 'missing_company_id' });
    return null;
  }
  const isolation = await assertCompanyAccess(req.auth, companyId);
  if (!isolation.ok) {
    res.status(isolation.statusCode).json({
      status: false,
      message: isolation.message,
      reason: isolation.reason,
    });
    return null;
  }
  const effectiveCompanyId = isolation.resolvedViaEmail ? isolation.companyId : companyId;
  const ctx = await tenantService.getTenantContext(effectiveCompanyId, req.auth.email, {
    tenantId: isolation.tenantId,
    roles: req.auth.roles,
  });
  if (!ctx?.tenant) {
    res.status(404).json({ status: false, message: 'No subscription tenant', reason: 'no_tenant' });
    return null;
  }
  const planLevel = Number(ctx.plan?.level);
  if (!Number.isFinite(planLevel) || planLevel < TELEMETRY_CONSOLE_MIN_LEVEL) {
    res.status(403).json({
      status: false,
      reason: 'plan_level',
      planLevel: Number.isFinite(planLevel) ? planLevel : null,
      planCode: ctx.plan?.planCode || null,
      message: 'Telemetry console is included from Level 3. This login does not use the database superuser.',
    });
    return null;
  }
  return { ctx, platformAdmin: isolation.platformAdmin === true };
}

router.get('/telemetry-console', requireAuth, async (req, res) => {
  try {
    const loaded = await loadTelemetryConsoleContext(req, res);
    if (!loaded) return;
    const { listTenantConsoleTables } = require('../services/timescaleTenantService');
    const listed = await listTenantConsoleTables(loaded.ctx.tenant._id);
    if (listed.skipped) {
      return res.status(409).json({
        status: false,
        reason: listed.reason,
        role: listed.role || null,
        message: listed.reason === 'role_not_ready'
          ? 'Tenant read role is not ready yet. It is created with the Grafana Timescale datasource.'
          : (listed.error || listed.reason),
      });
    }
    return res.json({
      status: true,
      planLevel: loaded.ctx.plan.level,
      planCode: loaded.ctx.plan.planCode,
      platformAdmin: loaded.platformAdmin,
      schema: listed.schema,
      role: listed.role,
      tables: listed.tables,
      simulations: listed.simulations || [],
    });
  } catch (err) {
    console.error('[subscription/tenant/telemetry-console]', err);
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/telemetry-console/query', requireAuth, async (req, res) => {
  try {
    const loaded = await loadTelemetryConsoleContext(req, res);
    if (!loaded) return;
    const { queryTenantConsole } = require('../services/timescaleTenantService');
    const result = await queryTenantConsole(loaded.ctx.tenant._id, req.body?.sql, req.body?.vcppsId);
    if (result.skipped) {
      const status = result.reason === 'select_only' || result.reason === 'single_statement_only' || result.reason === 'empty_sql' || result.reason === 'foreign_schema' || result.reason === 'invalid_vcpps' || result.reason === 'vcpps_filter_select_only'
        ? 400
        : 409;
      const message = result.reason === 'foreign_schema'
        ? 'This query can only read the current tenant schema.'
        : result.reason === 'vcpps_filter_select_only'
          ? 'Pick All simulations, or use a plain SELECT when a simulation is selected.'
          : (result.error || result.reason);
      return res.status(status).json({
        status: false,
        reason: result.reason,
        message,
      });
    }
    return res.json({ status: true, ...result });
  } catch (err) {
    console.error('[subscription/tenant/telemetry-console/query]', err);
    res.status(500).json({ status: false, message: err.message });
  }
});

async function loadTenantForExplorer(req, companyId) {
  if (!companyId) {
    const err = new Error('companyId required');
    err.statusCode = 400;
    throw err;
  }
  const isolation = await assertCompanyAccess(req.auth, companyId);
  if (!isolation.ok) {
    const err = new Error(isolation.message);
    err.statusCode = isolation.statusCode;
    throw err;
  }
  const effectiveCompanyId = isolation.resolvedViaEmail ? isolation.companyId : companyId;
  const ctx = await tenantService.getTenantContext(effectiveCompanyId, req.auth.email);
  if (!ctx?.tenant) {
    const err = new Error('No subscription tenant');
    err.statusCode = 404;
    throw err;
  }
  return { ctx, effectiveCompanyId };
}

// GET /api/subscription/tenant/industry-explorer?companyId=
router.get('/industry-explorer', requireAuth, async (req, res) => {
  try {
    const industryExplorerService = require('../services/industryExplorerService');
    const { ctx, effectiveCompanyId } = await loadTenantForExplorer(req, req.query.companyId);
    const explorer = await industryExplorerService.buildExplorer({
      ctx,
      companyId: effectiveCompanyId,
      userEmail: req.auth.email,
    });
    res.json({ status: true, explorer });
  } catch (err) {
    res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

// GET /api/subscription/tenant/industry-explorer/prefill — golden plant for Create Simulation (no save)
router.get('/industry-explorer/prefill', requireAuth, async (req, res) => {
  try {
    const industryExplorerService = require('../services/industryExplorerService');
    const { ctx } = await loadTenantForExplorer(req, req.query.companyId);
    const prefill = await industryExplorerService.getStarterPrefill({
      tenant: ctx.tenant,
      templateId: req.query.templateId || req.query.industryTemplate,
    });
    res.json({ status: true, prefill });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/tenant/industry-explorer/select — remember starter only (no Create Simulation)
router.post('/industry-explorer/select', requireAuth, async (req, res) => {
  try {
    const industryExplorerService = require('../services/industryExplorerService');
    const { ctx, effectiveCompanyId } = await loadTenantForExplorer(req, req.body.companyId);
    await industryExplorerService.selectTemplate({
      tenant: ctx.tenant,
      templateId: req.body.templateId || req.body.industryTemplateId,
      areaOfInterest: req.body.areaOfInterest || req.body.industryAreaOfInterest,
      explorerRole: req.body.role || req.body.industryExplorerRole,
      actorEmail: req.auth.email,
    });
    const explorer = await industryExplorerService.buildExplorer({
      ctx: await tenantService.getTenantContext(effectiveCompanyId, req.auth.email),
      companyId: effectiveCompanyId,
      userEmail: req.auth.email,
    });
    res.json({ status: true, explorer });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/tenant/industry-explorer/provision — kick Create Simulation from golden
router.post('/industry-explorer/provision', requireAuth, async (req, res) => {
  try {
    const { scheduleStarterCreateIfActive } = require('../services/industryStarterCopyService');
    const industryExplorerService = require('../services/industryExplorerService');
    const { TENANT_LIFECYCLE } = require('../config');
    const { ctx, effectiveCompanyId } = await loadTenantForExplorer(req, req.body.companyId);
    const tenant = ctx.tenant;
    let result = { skipped: true, reason: 'no_template_selected' };
    if (tenant.industryTemplateId) {
      if (tenant.lifecycleStatus !== TENANT_LIFECYCLE.ACTIVE) {
        result = { skipped: true, reason: 'tenant_not_active' };
      } else if (tenant.industryProvisioningStatus === 'ready' && tenant.provisionedSimulationId) {
        result = { skipped: true, reason: 'already_copied' };
      } else {
        tenant.industryProvisioningStatus = 'provisioning';
        await tenant.save();
        scheduleStarterCreateIfActive(tenant._id, req.auth.email);
        result = { skipped: false, started: true, status: 'provisioning' };
      }
    }
    const explorer = await industryExplorerService.buildExplorer({
      ctx: await tenantService.getTenantContext(effectiveCompanyId, req.auth.email),
      companyId: effectiveCompanyId,
      userEmail: req.auth.email,
    });
    res.json({ status: true, result, explorer });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/tenant/industry-explorer/start-runtime — Run baseline: status running
router.post('/industry-explorer/start-runtime', requireAuth, async (req, res) => {
  try {
    const industryExplorerService = require('../services/industryExplorerService');
    const { startStarterVcppsRuntime } = require('../services/industryStarterSmService');
    const { ctx, effectiveCompanyId } = await loadTenantForExplorer(req, req.body.companyId);
    const tenant = ctx.tenant;
    if (tenant.industryProvisioningStatus !== 'ready' || !tenant.provisionedSimulationId) {
      const err = new Error('Starter plant is not ready yet. Create the starter plant first.');
      err.statusCode = 409;
      throw err;
    }
    const SimulationHistory = require('../../models/SimulationHistory');
    const starter = await SimulationHistory.findById(tenant.provisionedSimulationId)
      .select('simulationSMID companyID')
      .lean();
    if (!starter?.simulationSMID || String(starter.companyID) !== String(effectiveCompanyId)) {
      const err = new Error('Starter simulation was not found for this tenant.');
      err.statusCode = 404;
      throw err;
    }
    const runtime = await startStarterVcppsRuntime({
      simulationSMID: starter.simulationSMID,
      companyId: effectiveCompanyId,
    });
    await writeAudit({
      tenantId: tenant._id,
      actorEmail: req.auth.email,
      actionType: 'industry_explorer.starter_runtime_started',
      targetEntityType: 'vcpps',
      targetEntityId: runtime.vcppsId,
      summary: runtime.alreadyRunning
        ? `Starter vCPPS already running (${runtime.vcppsId})`
        : `Started starter vCPPS runtime (${runtime.vcppsId})`,
      details: runtime,
    }).catch(() => {});
    const explorer = await industryExplorerService.buildExplorer({
      ctx: await tenantService.getTenantContext(effectiveCompanyId, req.auth.email),
      companyId: effectiveCompanyId,
      userEmail: req.auth.email,
    });
    res.json({ status: true, runtime, explorer });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/tenant/industry-explorer/copy-customize
router.post('/industry-explorer/copy-customize', requireAuth, async (req, res) => {
  try {
    const industryExplorerService = require('../services/industryExplorerService');
    const { ctx, effectiveCompanyId } = await loadTenantForExplorer(req, req.body.companyId);
    const result = await industryExplorerService.checkCopyCustomize({
      ctx,
      companyId: effectiveCompanyId,
      userEmail: req.auth.email,
    });
    if (!result.allowed) {
      return res.status(403).json({
        status: false,
        allowed: false,
        reason: result.reason,
        message: result.message,
        upgrade: { existingEndpoint: '/api/subscription/tenant/upgrade-request' },
      });
    }
    res.json({ status: true, allowed: true });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

function assertCanMarkIndustryTemplates(ctx, auth) {
  const industryTemplateService = require('../services/industryTemplateService');
  const identity = industryTemplateService.resolveIsTiemac({
    tenant: ctx.tenant,
    email: auth.email,
    roles: auth.roles,
  });
  if (!identity.canMarkIndustryTemplates) {
    const err = new Error('Tiemac internal tenant required to mark industry templates');
    err.statusCode = 403;
    throw err;
  }
  return identity;
}

// GET /api/subscription/tenant/industry-templates?companyId=
router.get('/industry-templates', requireAuth, async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const { ctx } = await loadTenantForExplorer(req, req.query.companyId);
    assertCanMarkIndustryTemplates(ctx, req.auth);
    const templates = await industryTemplateService.listTemplates({ status: req.query.status });
    const companyId = String(ctx.tenant.companyId);
    res.json({
      status: true,
      isTiemac: true,
      canMarkIndustryTemplates: true,
      templates: templates.filter((t) => String(t.sourceCompanyId) === companyId),
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

router.get('/industry-templates/simulations', requireAuth, async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const { ctx, effectiveCompanyId } = await loadTenantForExplorer(req, req.query.companyId);
    assertCanMarkIndustryTemplates(ctx, req.auth);
    const result = await industryTemplateService.listMarkableSimulations({
      companyId: effectiveCompanyId,
      q: req.query.q,
      page: req.query.page,
      limit: req.query.limit,
    });
    res.json({ status: true, isTiemac: true, canMarkIndustryTemplates: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

router.post('/industry-templates', requireAuth, async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const { ctx } = await loadTenantForExplorer(req, req.body.companyId);
    assertCanMarkIndustryTemplates(ctx, req.auth);
    const result = await industryTemplateService.markSimulation({
      sourceSimulationId: req.body.sourceSimulationId,
      allowedCompanyId: String(ctx.tenant.companyId),
      templateId: req.body.templateId,
      displayName: req.body.displayName,
      version: req.body.version,
      status: req.body.status,
      summary: req.body.summary,
      defaultStartRoute: req.body.defaultStartRoute,
      sortOrder: req.body.sortOrder,
      actorEmail: req.auth.email,
      actorRole: 'tiemac_internal',
    });
    res.status(result.created ? 201 : 200).json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

router.patch('/industry-templates/:id', requireAuth, async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const { ctx } = await loadTenantForExplorer(req, req.body.companyId || req.query.companyId);
    assertCanMarkIndustryTemplates(ctx, req.auth);
    const existing = await industryTemplateService.getTemplateById(req.params.id);
    if (String(existing.sourceCompanyId) !== String(ctx.tenant.companyId)) {
      return res.status(403).json({ status: false, message: 'Can only update templates from your company' });
    }
    const template = await industryTemplateService.updateTemplate(req.params.id, {
      templateId: req.body.templateId,
      displayName: req.body.displayName,
      version: req.body.version,
      status: req.body.status,
      summary: req.body.summary,
      defaultStartRoute: req.body.defaultStartRoute,
      sortOrder: req.body.sortOrder,
      actorEmail: req.auth.email,
      actorRole: 'tiemac_internal',
    });
    res.json({ status: true, template });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

router.post('/industry-templates/:id/unmark', requireAuth, async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const { ctx } = await loadTenantForExplorer(req, req.body.companyId || req.query.companyId);
    assertCanMarkIndustryTemplates(ctx, req.auth);
    const existing = await industryTemplateService.getTemplateById(req.params.id);
    if (String(existing.sourceCompanyId) !== String(ctx.tenant.companyId)) {
      return res.status(403).json({ status: false, message: 'Can only unmark templates from your company' });
    }
    const template = await industryTemplateService.unmarkTemplate(req.params.id, {
      actorEmail: req.auth.email,
      actorRole: 'tiemac_internal',
    });
    res.json({ status: true, template });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

router.post('/industry-templates/:id/delete', requireAuth, async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const { ctx } = await loadTenantForExplorer(req, req.body.companyId || req.query.companyId);
    assertCanMarkIndustryTemplates(ctx, req.auth);
    const existing = await industryTemplateService.getTemplateById(req.params.id);
    if (String(existing.sourceCompanyId) !== String(ctx.tenant.companyId)) {
      return res.status(403).json({ status: false, message: 'Can only delete templates from your company' });
    }
    const template = await industryTemplateService.deleteTemplate(req.params.id, {
      actorEmail: req.auth.email,
      actorRole: 'tiemac_internal',
    });
    res.json({ status: true, deleted: true, template });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/tenant/checkout — billing contact or tenant admin
router.post('/checkout', requireAuth, requireTenantBilling, async (req, res) => {
  try {
    const isolation = await assertCompanyAccess(req.auth, req.body.companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }

    const ctx = await tenantService.getTenantContext(req.body.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'No subscription found' });
    const session = await paymentService.createCheckoutSession({
      tenantId: ctx.tenant._id,
      planId: ctx.tenant.approvedPlanId,
      successUrl: req.body.successUrl,
      cancelUrl: req.body.cancelUrl,
      actorEmail: req.auth.email,
    });
    res.json({ status: true, session });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// GET /api/subscription/tenant/users
router.get('/users', requireTenantAdmin, async (req, res) => {
  try {
    const ctx = await tenantService.getTenantContext(req.query.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const users = await SubscriptionTenantUser.find({ tenantId: ctx.tenant._id });
    res.json({ status: true, users });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/tenant/invite
router.post('/invite', requireTenantAdmin, async (req, res) => {
  try {
    const ctx = await tenantService.getTenantContext(req.body.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });

    const block = await enforceUserInvite(ctx.tenant._id);
    if (block) return res.status(block.statusCode).json(block.body);

    if (ctx.tenant.lifecycleStatus !== 'Active') {
      return res.status(403).json({
        status: false,
        message: 'Users can only be invited after the tenant subscription is active',
      });
    }

    const invitedRole = req.body.role || TENANT_ROLES.SIMULATION_USER;
    if (!INVITABLE_ROLES.includes(invitedRole)) {
      return res.status(400).json({
        status: false,
        message: `Invalid invite role. Allowed: ${INVITABLE_ROLES.join(', ')}`,
      });
    }

    const invitedEmail = String(req.body.email || '').trim().toLowerCase();
    if (!invitedEmail) {
      return res.status(400).json({ status: false, message: 'Email is required' });
    }

    const { invitation, emailResult, resent } = await createOrResendInvite({
      tenant: ctx.tenant,
      invitedBy: req.auth.email,
      fields: {
        email: invitedEmail,
        role: invitedRole,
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
      invitation: { email: invitation.invitedEmail, expiresAt: invitation.expiresAt, emailSent: emailResult.sent },
    });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/tenant/upgrade-request
router.post('/upgrade-request', requireTenantAdmin, async (req, res) => {
  try {
    const ctx = await tenantService.getTenantContext(req.body.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });

    const request = await TenantUpgradeRequest.create({
      tenantId: ctx.tenant._id,
      currentPlanId: ctx.tenant.approvedPlanId,
      requestedPlanId: req.body.requestedPlanId,
      requestReason: req.body.requestReason,
      requestedUserCount: req.body.requestedUserCount,
      requestedSimulationVolume: req.body.requestedSimulationVolume,
      requiresPrivateCloud: req.body.requiresPrivateCloud,
      requiresMachineConnectivity: req.body.requiresMachineConnectivity || 'none',
      requestedBy: req.auth.email,
      requestStatus: 'submitted',
    });

    await writeAudit({
      tenantId: ctx.tenant._id,
      actorEmail: req.auth.email,
      actorRole: 'tenant_admin',
      actionType: 'tenant.upgrade_request',
      targetEntityType: 'tenant_upgrade_request',
      targetEntityId: String(request._id),
      summary: 'Upgrade request submitted',
    });

    res.json({ status: true, request });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/tenant/enforcement/can-access
router.post('/enforcement/can-access', requireAuth, async (req, res) => {
  try {
    const isolation = await assertCompanyAccess(req.auth, req.body.companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }
    const result = await canAccess({
      companyId: req.body.companyId,
      featureKey: req.body.featureKey,
      scope: req.body.scope,
    });
    res.json({
      status: true,
      allowed: result.allowed,
      reason: result.reason,
      tenantStatus: result.status,
    });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/tenant/enforcement/simulation-quota
router.post('/enforcement/simulation-quota', requireAuth, async (req, res) => {
  try {
    const isolation = await assertCompanyAccess(req.auth, req.body.companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }
    const result = mapSimulationQuotaResult(await checkSimulationQuota(req.body.companyId));
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// PATCH /api/subscription/tenant/users/:userId/status — deactivate / reactivate / lock
router.patch('/users/:userId/status', requireTenantAdmin, async (req, res) => {
  try {
    const ctx = await tenantService.getTenantContext(req.body.companyId || req.query.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const user = await tenantService.updateTenantUserStatus({
      tenantId: ctx.tenant._id,
      userId: req.params.userId,
      status: req.body.status,
      performedBy: req.auth.email,
    });
    res.json({ status: true, user });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.patch('/users/:userId/role', requireTenantAdmin, async (req, res) => {
  try {
    const ctx = await tenantService.getTenantContext(req.body.companyId || req.query.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const user = await tenantService.changeTenantUserRole({
      tenantId: ctx.tenant._id,
      userId: req.params.userId,
      role: req.body.role,
      performedBy: req.auth.email,
    });
    res.json({ status: true, user });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/users/:userId/resend-invitation', requireTenantAdmin, async (req, res) => {
  try {
    const ctx = await tenantService.getTenantContext(req.body.companyId || req.query.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const result = await tenantService.resendTenantInvitation({
      tenantId: ctx.tenant._id,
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

router.get('/profile', requireAuth, async (req, res) => {
  try {
    const isolation = await assertCompanyAccess(req.auth, req.query.companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }
    const ctx = await tenantService.getTenantContext(isolation.companyId, req.auth.email);
    if (!ctx?.tenantUser) return res.status(404).json({ status: false, message: 'Tenant membership not found' });
    res.json({ status: true, user: ctx.tenantUser, permissions: ctx.permissions, tenant: ctx.tenant });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.patch('/profile', requireAuth, async (req, res) => {
  try {
    const isolation = await assertCompanyAccess(req.auth, req.body.companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }
    const ctx = await tenantService.getTenantContext(isolation.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const user = await tenantService.updateTenantUserProfile({
      tenantId: ctx.tenant._id,
      userEmail: req.auth.email,
      performedBy: req.auth.email,
      fields: req.body,
    });
    res.json({ status: true, user });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.get('/access-requests', requireAuth, async (req, res) => {
  try {
    const isolation = await assertCompanyAccess(req.auth, req.query.companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }
    const ctx = await tenantService.getTenantContext(isolation.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const requests = await tenantService.listTenantAccessRequests(ctx.tenant._id);
    res.json({ status: true, requests });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/access-requests', requireAuth, async (req, res) => {
  try {
    const isolation = await assertCompanyAccess(req.auth, req.body.companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }
    const ctx = await tenantService.getTenantContext(isolation.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const request = await tenantService.createTenantAccessRequest({
      tenantId: ctx.tenant._id,
      userEmail: req.auth.email,
      requestedRole: req.body.requestedRole,
      requestReason: req.body.requestReason,
    });
    res.json({ status: true, request });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/access-requests/:requestId/review', requireTenantAdmin, async (req, res) => {
  try {
    const ctx = await tenantService.getTenantContext(req.body.companyId || req.query.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const request = await tenantService.reviewTenantAccessRequest({
      tenantId: ctx.tenant._id,
      requestId: req.params.requestId,
      decision: req.body.decision,
      reviewedBy: req.auth.email,
      reviewNotes: req.body.reviewNotes,
    });
    res.json({ status: true, request });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.patch('/tenant-profile', requireTenantAdmin, async (req, res) => {
  try {
    const ctx = await tenantService.getTenantContext(req.body.companyId || req.query.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const tenant = await tenantService.updateTenantProfile({
      tenantId: ctx.tenant._id,
      fields: req.body,
      performedBy: req.auth.email,
    });
    res.json({ status: true, tenant });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.post('/tenant-profile/logo', requireTenantAdmin, async (req, res) => {
  const multer = require('multer');
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }).single('file');
  upload(req, res, async (err) => {
    if (err) return res.status(400).json({ status: false, message: err.message });
    try {
      const ctx = await tenantService.getTenantContext(req.body.companyId, req.auth.email);
      if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
      const tenant = await tenantService.uploadTenantLogo({
        tenantId: ctx.tenant._id,
        file: req.file,
        performedBy: req.auth.email,
      });
      res.json({ status: true, tenant });
    } catch (e) {
      res.status(400).json({ status: false, message: e.message });
    }
  });
});

// GET/POST tenant supporting documents
router.get('/documents', requireTenantAdmin, async (req, res) => {
  try {
    const ctx = await tenantService.getTenantContext(req.query.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const tenantDocumentService = require('../services/tenantDocumentService');
    const documents = await tenantDocumentService.listDocuments(ctx.tenant._id, { visibility: undefined });
    res.json({ status: true, documents });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/documents', requireTenantAdmin, async (req, res) => {
  const multer = require('multer');
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }).single('file');
  upload(req, res, async (err) => {
    if (err) return res.status(400).json({ status: false, message: err.message });
    try {
      const ctx = await tenantService.getTenantContext(req.body.companyId, req.auth.email);
      if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
      const tenantDocumentService = require('../services/tenantDocumentService');
      const document = await tenantDocumentService.createDocument({
        tenantId: ctx.tenant._id,
        documentType: req.body.documentType || 'pilot_agreement',
        documentName: req.body.documentName,
        uploadedBy: req.auth.email,
        file: req.file,
        visibility: req.body.visibility || 'tenant_visible',
      });
      res.json({ status: true, document });
    } catch (e) {
      res.status(400).json({ status: false, message: e.message });
    }
  });
});

router.get('/consultation-hours', requireAuth, async (req, res) => {
  try {
    const companyId = req.query.companyId;
    if (!companyId) return res.status(400).json({ status: false, message: 'companyId required' });
    const isolation = await assertCompanyAccess(req.auth, companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }
    const ctx = await tenantService.getTenantContext(isolation.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const consultationHoursService = require('../services/consultationHoursService');
    const consultationHours = await consultationHoursService.getSummary(ctx.tenant._id);
    res.json({ status: true, consultationHours });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

router.post('/consultation-hours/record', requireTenantAdmin, async (req, res) => {
  try {
    const companyId = req.body.companyId;
    const isolation = await assertCompanyAccess(req.auth, companyId);
    if (!isolation.ok) {
      return res.status(isolation.statusCode).json({
        status: false,
        message: isolation.message,
        reason: isolation.reason,
      });
    }
    const ctx = await tenantService.getTenantContext(isolation.companyId, req.auth.email);
    if (!ctx?.tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    const consultationHoursService = require('../services/consultationHoursService');
    const result = await consultationHoursService.recordUsage({
      tenantId: ctx.tenant._id,
      hours: req.body.hours,
      description: req.body.description,
      sessionDate: req.body.sessionDate,
      recordedBy: req.auth.email,
      recordedByRole: ctx.tenantUser?.role || 'tenant_admin',
      entryType: 'consumption',
      allowOverage: false,
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

module.exports = router;

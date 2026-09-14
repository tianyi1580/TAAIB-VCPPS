/**
 * Tier 1 Industry Explorer — payload for the new front-door dashboard.
 * Links point at existing SPA routes / existing apps.
 * Select remembers the starter. Provision runs Create Simulation from the golden plant.
 */
const { KEYCLOAK_RESOURCES, PLAN_CODES } = require('../config');
const { canAccess, checkSimulationQuota } = require('./entitlementService');
const { getTenantPermissions } = require('./tenantPermissions');
const { getActiveTemplateByTemplateId, listActiveTemplates } = require('./industryTemplateService');
const { writeAudit } = require('./auditService');

const { INDUSTRY_EXPLORER_DEFAULTS } = require('../seed/platformContentDefaults');
const { normalizeIndustryExplorer } = require('../validation/contentSchemas');

const AREA_OF_INTEREST_OPTIONS = INDUSTRY_EXPLORER_DEFAULTS.areaOfInterestOptions;
const EXPLORER_ROLE_OPTIONS = INDUSTRY_EXPLORER_DEFAULTS.roleOptions;
const COPY_LOCKED_MESSAGE = INDUSTRY_EXPLORER_DEFAULTS.copyLockedMessage;
const PROVISIONING_MESSAGES = INDUSTRY_EXPLORER_DEFAULTS.provisioningMessages;

let cachedExplorerCopy = null;
let cachedExplorerCopyAt = 0;
const EXPLORER_COPY_TTL_MS = 30_000;

async function loadPublishedExplorerCopy(force = false) {
  const now = Date.now();
  if (!force && cachedExplorerCopy && now - cachedExplorerCopyAt < EXPLORER_COPY_TTL_MS) {
    return cachedExplorerCopy;
  }
  try {
    const platformContentService = require('./platformContentService');
    const result = await platformContentService.getPublishedIndustryExplorer();
    cachedExplorerCopy = normalizeIndustryExplorer(result.industryExplorer || INDUSTRY_EXPLORER_DEFAULTS);
    cachedExplorerCopyAt = now;
    return cachedExplorerCopy;
  } catch {
    cachedExplorerCopy = INDUSTRY_EXPLORER_DEFAULTS;
    cachedExplorerCopyAt = now;
    return cachedExplorerCopy;
  }
}

function htmlToPlainText(value) {
  if (!value) return '';
  return String(value)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<li>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function panelBodyFromCopy(copy, panelId) {
  const panel = copy?.summaryPanels?.find((entry) => entry.id === panelId);
  if (panel?.body) return panel.body;
  if (panelId === 'provisioned') return copy?.fallbackProvisioned || '';
  if (panelId === 'can_do') return copy?.fallbackCanDo || '';
  if (panelId === 'locked') return copy?.fallbackLocked || '';
  return '';
}

function resolveTemplatePresentation(template, copy) {
  if (!template) return template;
  const provisionedFallback = panelBodyFromCopy(copy, 'provisioned');
  const canDoFallback = panelBodyFromCopy(copy, 'can_do');
  const lockedFallback = panelBodyFromCopy(copy, 'locked');
  return {
    ...template,
    provisionedText: htmlToPlainText(template.provisionedHtml) || template.summary || provisionedFallback,
    canDoText: htmlToPlainText(template.canDoHtml) || canDoFallback,
    lockedText: htmlToPlainText(template.lockedHtml) || lockedFallback,
  };
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function optionLabel(options, id) {
  const match = options.find((o) => o.id === id);
  return match ? match.label : id || '';
}

function formatRemaining(endsAt, now = Date.now()) {
  if (!endsAt) {
    return { remainingMs: null, remainingLabel: null, expired: false };
  }
  const remainingMs = new Date(endsAt).getTime() - now;
  if (remainingMs <= 0) {
    return { remainingMs: 0, remainingLabel: 'Expired', expired: true };
  }
  const days = Math.floor(remainingMs / 86400000);
  const hours = Math.floor((remainingMs % 86400000) / 3600000);
  return { remainingMs, remainingLabel: `${days}d ${hours}h`, expired: false };
}

function isTier1Envelope({ planCode, planLevel } = {}) {
  const level = Number(planLevel);
  return planCode === PLAN_CODES.LEVEL_0
    || planCode === PLAN_CODES.LEVEL_1
    || (!Number.isNaN(level) && level >= 0 && level < 2);
}

function buildCopyGate({ planCode, planLevel, quotaAllowed } = {}) {
  if (!planCode) {
    return { canCopyCustomize: false, reason: 'no_plan', message: COPY_LOCKED_MESSAGE };
  }
  if (isTier1Envelope({ planCode, planLevel })) {
    return { canCopyCustomize: false, reason: 'upgrade_required', message: COPY_LOCKED_MESSAGE };
  }
  if (quotaAllowed === false) {
    return { canCopyCustomize: false, reason: 'quota_exceeded', message: COPY_LOCKED_MESSAGE };
  }
  return { canCopyCustomize: true, reason: null, message: null };
}

/**
 * Starters are not edited in place. A trial already used its 1 simulation,
 * so another create (including save-after-edit) is an upgrade, not a monthly-cap toast.
 */
function mapSimulationQuotaResult(quota = {}, plan) {
  if (!quota || quota.allowed) return quota;
  const planCode = quota.planCode || plan?.planCode;
  const planLevel = quota.planLevel ?? plan?.level;
  if (quota.reason === 'quota_exceeded' && isTier1Envelope({ planCode, planLevel })) {
    return {
      ...quota,
      planCode,
      planLevel,
      reason: 'upgrade_required',
      message: COPY_LOCKED_MESSAGE,
    };
  }
  return { ...quota, planCode, planLevel };
}

function simulationCreateQuotaBlock(quota, plan) {
  if (!quota || quota.allowed) return null;
  const mapped = mapSimulationQuotaResult(quota, plan);
  if (mapped.reason === 'upgrade_required') {
    return {
      blocked: true,
      statusCode: 403,
      body: {
        status: false,
        message: mapped.message || COPY_LOCKED_MESSAGE,
        reason: 'upgrade_required',
        limit: mapped.limit,
        used: mapped.used,
      },
    };
  }
  return {
    blocked: true,
    statusCode: 403,
    body: {
      status: false,
      message: mapped.reason === 'quota_exceeded'
        ? `Monthly simulation limit reached (${mapped.used || 0}/${mapped.limit || 0}).`
        : 'Simulation creation not allowed for your current subscription status.',
      reason: mapped.reason,
      limit: mapped.limit,
      used: mapped.used,
    },
  };
}

function buildModules({
  trialExpired,
  canViewSimulation,
  canUseSmartManufacturing,
  canUseIntelligenceLayer,
  grafanaReady,
  grafanaOpenUrl,
  startRoute,
  simulationSMID,
  templateId,
} = {}) {
  const enabled = (flag) => Boolean(flag) && !trialExpired;
  // This flow opens the customer clone. Prefill (?industryTemplate=) is wizard-only.
  const createQuery = simulationSMID ? { smid: simulationSMID } : {};
  return [
    {
      key: 'start_here',
      label: 'Start Here',
      kind: 'spa',
      href: startRoute || '/industry-explorer',
      enabled: true,
      lockedReason: null,
    },
    {
      key: 'simulation_front_end',
      label: 'Simulation Front End',
      kind: 'spa',
      href: '/create-simulation',
      query: createQuery,
      enabled: enabled(canViewSimulation),
      lockedReason: trialExpired ? 'trial_expired' : (canViewSimulation ? null : 'not_entitled'),
    },
    {
      key: 'smart_manufacturing',
      label: 'Smart Manufacturing – vCPPS',
      kind: 'spa',
      href: '/dashboard',
      enabled: enabled(canUseSmartManufacturing || canViewSimulation),
      lockedReason: trialExpired ? 'trial_expired' : null,
    },
    {
      key: 'intelligence_layer',
      label: 'Intelligence Layer',
      kind: 'external',
      href: 'https://intelligence.tiemac.com/',
      enabled: enabled(canUseIntelligenceLayer),
      lockedReason: trialExpired ? 'trial_expired' : (canUseIntelligenceLayer ? null : 'not_entitled'),
    },
    {
      key: 'grafana',
      label: 'Visualization (Grafana)',
      kind: 'spa',
      href: '/visualizations',
      externalHref: grafanaOpenUrl || 'https://grafana.tiemac.com',
      enabled: !trialExpired,
      lockedReason: trialExpired ? 'trial_expired' : null,
    },
    {
      key: 'trial_status',
      label: 'Trial Status',
      kind: 'spa',
      href: '/industry-explorer',
      query: { section: 'trial' },
      enabled: true,
      lockedReason: null,
    },
    {
      key: 'upgrade_plan',
      label: 'Upgrade plan',
      kind: 'spa',
      href: '/industry-explorer',
      query: { section: 'upgrade' },
      enabled: true,
      lockedReason: null,
    },
  ];
}

function resolveProvisioningStatus(tenant = {}) {
  if (tenant.industryProvisioningStatus === 'ready' || tenant.provisionedSimulationId) {
    return 'ready';
  }
  if (tenant.industryProvisioningStatus === 'failed') {
    return 'failed';
  }
  if (tenant.industryProvisioningStatus === 'provisioning') {
    return 'provisioning';
  }
  if (tenant.industryTemplateId) {
    return 'selected';
  }
  return 'not_selected';
}

async function getDropdownCatalogExtras() {
  const copy = await loadPublishedExplorerCopy();
  return {
    areaOfInterestOptions: copy.areaOfInterestOptions || AREA_OF_INTEREST_OPTIONS,
    roleOptions: copy.roleOptions || EXPLORER_ROLE_OPTIONS,
    content: copy,
  };
}

async function getDropdownCatalog() {
  const templates = await listActiveTemplates();
  const extras = await getDropdownCatalogExtras();
  return { templates, ...extras };
}

async function loadGrafana(tenant) {
  try {
    const { getTenantGrafanaStatus } = require('./grafanaOutboxService');
    return getTenantGrafanaStatus({ tenant, companyId: tenant.companyId });
  } catch (err) {
    return { ready: false, openUrl: 'https://grafana.tiemac.com', provisioningStatus: 'UNKNOWN' };
  }
}

function applySelectionFields(tenant, { templateId, areaOfInterest, explorerRole }) {
  tenant.industryTemplateId = templateId;
  tenant.industryAreaOfInterest = areaOfInterest || '';
  tenant.industryExplorerRole = explorerRole || '';
  if (tenant.industryProvisioningStatus !== 'ready') {
    tenant.industryProvisioningStatus = 'selected';
  }
  return tenant;
}

async function selectTemplate({ tenant, templateId, areaOfInterest, explorerRole, actorEmail }) {
  const template = await getActiveTemplateByTemplateId(templateId);
  applySelectionFields(tenant, {
    templateId: template.templateId,
    areaOfInterest,
    explorerRole,
  });
  await tenant.save();
  await writeAudit({
    tenantId: tenant._id,
    actorEmail,
    actionType: 'industry_explorer.selected',
    targetEntityType: 'subscription_tenant',
    targetEntityId: tenant._id,
    summary: `Selected industry starter ${template.templateId}`,
    details: { templateId: template.templateId, areaOfInterest, explorerRole },
  });
  return template;
}

async function getStarterPrefill({ tenant, templateId }) {
  const id = String(templateId || tenant?.industryTemplateId || '').trim();
  if (!id) {
    throw httpError(400, 'Select an industry starter first.');
  }
  const { loadStarterPrefill } = require('./industryStarterCopyService');
  return loadStarterPrefill(id);
}

async function buildExplorer({ ctx, companyId, userEmail }) {
  const { tenant, tenantUser, subscription, plan, permissions } = ctx;
  const explorerCopy = await loadPublishedExplorerCopy();
  const provisioningStatus = resolveProvisioningStatus(tenant);
  let template = null;
  if (tenant.industryTemplateId) {
    try {
      template = await getActiveTemplateByTemplateId(tenant.industryTemplateId);
    } catch (err) {
      template = {
        templateId: tenant.industryTemplateId,
        displayName: tenant.industryTemplateId,
        status: 'inactive',
        summary: '',
        defaultStartRoute: '/industry-explorer',
      };
    }
  }

  const companyIdStr = String(tenant.companyId || companyId);
  const [simAccess, smAccess, ilAccess, grafanaAccess, quota, grafana] = await Promise.all([
    canAccess({ companyId: companyIdStr, featureKey: KEYCLOAK_RESOURCES.SIMULATION_MODULE, scope: 'view', userEmail }),
    canAccess({ companyId: companyIdStr, featureKey: KEYCLOAK_RESOURCES.SMART_MANUFACTURING_MODULE, scope: 'view', userEmail }),
    canAccess({ companyId: companyIdStr, featureKey: KEYCLOAK_RESOURCES.INTELLIGENCE_LAYER_MODULE, scope: 'view', userEmail }),
    canAccess({ companyId: companyIdStr, featureKey: KEYCLOAK_RESOURCES.GRAFANA_VISUAL_ACCESS, scope: 'view', userEmail }),
    checkSimulationQuota(companyIdStr, userEmail),
    loadGrafana(tenant),
  ]);

  const trial = formatRemaining(subscription?.effectiveEndDate);
  const copy = buildCopyGate({
    planCode: plan?.planCode,
    planLevel: plan?.level,
    quotaAllowed: quota.allowed,
  });
  if (!copy.canCopyCustomize && copy.message == null) {
    copy.message = explorerCopy.copyLockedMessage || COPY_LOCKED_MESSAGE;
  }
  const perms = permissions || getTenantPermissions(tenantUser?.role);

  let starterSimulationSMID = null;
  let starterSimulationName = null;
  if (tenant.provisionedSimulationId) {
    const SimulationHistory = require('../../models/SimulationHistory');
    const starter = await SimulationHistory.findById(tenant.provisionedSimulationId)
      .select('simulationSMID simulationName companyID')
      .lean();
    if (starter && String(starter.companyID) === companyIdStr) {
      starterSimulationSMID = starter.simulationSMID || null;
      starterSimulationName = starter.simulationName || null;
    }
  }

  const modules = buildModules({
    trialExpired: trial.expired,
    canViewSimulation: simAccess.allowed && perms.canViewSimulation,
    canUseSmartManufacturing: smAccess.allowed && perms.canUseSmartManufacturing,
    canUseIntelligenceLayer: ilAccess.allowed && perms.canUseIntelligenceLayer,
    grafanaReady: grafanaAccess.allowed && grafana.ready,
    grafanaOpenUrl: grafana.openUrl,
    startRoute: template?.defaultStartRoute || '/industry-explorer',
    simulationSMID: starterSimulationSMID,
    templateId: tenant.industryTemplateId || template?.templateId || null,
  });

  return {
    accessLevel: plan?.planCode === PLAN_CODES.LEVEL_0 ? 'Level 1 trial envelope' : (plan?.planDisplayName || plan?.planCode || null),
    planCode: plan?.planCode || null,
    content: explorerCopy,
    template: resolveTemplatePresentation(template, explorerCopy),
    selection: {
      templateId: tenant.industryTemplateId || null,
      areaOfInterest: tenant.industryAreaOfInterest || null,
      areaOfInterestLabel: optionLabel(AREA_OF_INTEREST_OPTIONS, tenant.industryAreaOfInterest),
      role: tenant.industryExplorerRole || null,
      roleLabel: optionLabel(EXPLORER_ROLE_OPTIONS, tenant.industryExplorerRole),
    },
    provisioning: {
      status: provisioningStatus,
      userMessage: explorerCopy.provisioningMessages?.[provisioningStatus]
        || PROVISIONING_MESSAGES[provisioningStatus],
      starterSimulationId: tenant.provisionedSimulationId || null,
      starterSimulationSMID,
      starterSimulationName,
    },
    trial: {
      startsAt: subscription?.effectiveStartDate || subscription?.activatedAt || null,
      endsAt: subscription?.effectiveEndDate || null,
      ...trial,
    },
    modules,
    copy,
    isTiemac: ctx.isTiemac === true,
    canMarkIndustryTemplates: ctx.canMarkIndustryTemplates === true,
    upgrade: {
      required: !copy.canCopyCustomize,
      existingEndpoint: '/api/subscription/tenant/upgrade-request',
    },
    areaOfInterestOptions: explorerCopy.areaOfInterestOptions || AREA_OF_INTEREST_OPTIONS,
    roleOptions: explorerCopy.roleOptions || EXPLORER_ROLE_OPTIONS,
  };
}

async function checkCopyCustomize({ ctx, companyId, userEmail }) {
  const quota = await checkSimulationQuota(String(ctx.tenant.companyId || companyId), userEmail);
  const copy = buildCopyGate({
    planCode: ctx.plan?.planCode,
    planLevel: ctx.plan?.level,
    quotaAllowed: quota.allowed,
  });
  return { allowed: copy.canCopyCustomize, ...copy };
}

module.exports = {
  AREA_OF_INTEREST_OPTIONS,
  EXPLORER_ROLE_OPTIONS,
  COPY_LOCKED_MESSAGE,
  PROVISIONING_MESSAGES,
  loadPublishedExplorerCopy,
  htmlToPlainText,
  resolveTemplatePresentation,
  formatRemaining,
  isTier1Envelope,
  buildCopyGate,
  mapSimulationQuotaResult,
  simulationCreateQuotaBlock,
  buildModules,
  resolveProvisioningStatus,
  getDropdownCatalogExtras,
  getDropdownCatalog,
  applySelectionFields,
  selectTemplate,
  getStarterPrefill,
  buildExplorer,
  checkCopyCustomize,
};

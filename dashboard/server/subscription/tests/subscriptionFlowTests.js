/**
 * Subscription Module — end-to-end flow tests (no DB required).
 * Validates cross-module decision paths for approval, billing, and access control.
 * Run: node subscription/tests/subscriptionFlowTests.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.MASTER_ENCRYPTION_KEY = 'test-master-key-for-unit-tests-32c';
process.env.SUBSCRIPTION_JWT_VERIFY = 'false';
process.env.SUBSCRIPTION_LEGACY_BYPASS = 'false';

const { PLANS, PLAN_ENTITLEMENTS } = require('../seed/seedPlans');
const { PAYMENT_ACTIVATION_POLICIES } = require('../config');
const { getPlatformAdminPermissions } = require('../services/platformAdminPermissions');
const { getTenantPermissions } = require('../services/tenantPermissions');
const {
  resolvePostApprovalOutcome,
  resolvePlanActivationPolicy,
} = require('../services/billingPolicyService');

let passed = 0;
let failed = 0;

function test(name, fn) {
  return (async () => {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed++;
      console.error(`  ✗ ${name}: ${err.message}`);
    }
  })();
}

async function run() {
  console.log('\n=== Subscription Flow Tests ===\n');

  console.log('Flow 1 — Tenant approval outcomes by plan (manual approval policy):');
  await test('Level 0 approves to immediate provision (trial)', async () => {
    const plan = PLANS.find((p) => p.planCode === 'level0');
    const outcome = await resolvePostApprovalOutcome(plan, PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED);
    assert.strictEqual(outcome.provisionImmediately, true);
    assert.strictEqual(outcome.requiresCheckout, false);
    assert.ok(outcome.trialEndsAt);
  });

  await test('Level 1 free plan approves to immediate provision', async () => {
    const plan = PLANS.find((p) => p.planCode === 'level1');
    const outcome = await resolvePostApprovalOutcome(plan, PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED);
    assert.strictEqual(outcome.provisionImmediately, true);
    assert.strictEqual(outcome.requiresCheckout, false);
  });

  await test('Level 2 paid plan requires checkout', async () => {
    const plan = PLANS.find((p) => p.planCode === 'level2');
    const outcome = await resolvePostApprovalOutcome(plan, PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED);
    assert.strictEqual(outcome.requiresCheckout, true);
    assert.strictEqual(outcome.provisionImmediately, false);
    assert.strictEqual(outcome.autoStartCheckout, false);
  });

  await test('Pilot plan uses manual payment path', async () => {
    const plan = PLANS.find((p) => p.planCode === 'pilot');
    const outcome = await resolvePostApprovalOutcome(plan, PAYMENT_ACTIVATION_POLICIES.AUTO_ON_APPROVAL);
    assert.strictEqual(outcome.policy, PAYMENT_ACTIVATION_POLICIES.MANUAL_PAYMENT);
    assert.strictEqual(outcome.manualPayment, true);
  });

  await test('Full Scale paid enterprise uses manual payment path', async () => {
    const plan = PLANS.find((p) => p.planCode === 'full_scale');
    const policy = resolvePlanActivationPolicy(plan, PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED);
    assert.strictEqual(policy, PAYMENT_ACTIVATION_POLICIES.MANUAL_PAYMENT);
    const outcome = await resolvePostApprovalOutcome(plan, PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED);
    assert.strictEqual(outcome.requiresCheckout, true);
  });

  console.log('\nFlow 2 — Platform payment activation policy overrides:');
  await test('payment_bypass provisions Level 5 without checkout', async () => {
    const plan = PLANS.find((p) => p.planCode === 'level5');
    const outcome = await resolvePostApprovalOutcome(plan, PAYMENT_ACTIVATION_POLICIES.PAYMENT_BYPASS);
    assert.strictEqual(outcome.provisionImmediately, true);
    assert.strictEqual(outcome.requiresCheckout, false);
  });

  await test('auto_on_approval flags checkout for Level 3', async () => {
    const plan = PLANS.find((p) => p.planCode === 'level3');
    const outcome = await resolvePostApprovalOutcome(plan, PAYMENT_ACTIVATION_POLICIES.AUTO_ON_APPROVAL);
    assert.strictEqual(outcome.autoStartCheckout, true);
    assert.strictEqual(outcome.requiresCheckout, true);
  });

  await test('per-tenant approve_bypass forces provision without global policy change', async () => {
    const plan = PLANS.find((p) => p.planCode === 'level2');
    // Global policy stays manual_approval_required, but per-decision override uses payment_bypass
    const outcome = await resolvePostApprovalOutcome(plan, PAYMENT_ACTIVATION_POLICIES.PAYMENT_BYPASS);
    assert.strictEqual(outcome.provisionImmediately, true);
    assert.strictEqual(outcome.requiresCheckout, false);
    const src = fs.readFileSync(path.join(__dirname, '../services/tenantService.js'), 'utf8');
    assert.ok(src.includes('APPROVE_BYPASS'));
    assert.ok(src.includes('PAYMENT_ACTIVATION_POLICIES.PAYMENT_BYPASS'));
  });

  console.log('\nFlow 3 — Upgrade checkout decisions:');
  await test('upgrade to Level 2 requires checkout', async () => {
    const plan = PLANS.find((p) => p.planCode === 'level2');
    const outcome = await resolvePostApprovalOutcome(plan, PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED);
    assert.strictEqual(outcome.requiresCheckout, true);
  });

  await test('upgrade to Level 0 does not require checkout', async () => {
    const plan = PLANS.find((p) => p.planCode === 'level0');
    const outcome = await resolvePostApprovalOutcome(plan, PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED);
    assert.strictEqual(outcome.requiresCheckout, false);
  });

  await test('upgrade to Pilot does not require Stripe checkout', async () => {
    const plan = PLANS.find((p) => p.planCode === 'pilot');
    const outcome = await resolvePostApprovalOutcome(plan, PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED);
    assert.strictEqual(outcome.requiresCheckout, false);
    assert.strictEqual(outcome.manualPayment, true);
  });

  console.log('\nFlow 4 — Role separation (slides 13 + 14):');
  await test('support admin cannot manage tenants but can assist onboarding', () => {
    const p = getPlatformAdminPermissions(['platform_support_admin']);
    assert.strictEqual(p.canManageTenants, false);
    assert.strictEqual(p.canAssistOnboarding, true);
    assert.strictEqual(p.canManageBilling, false);
  });

  await test('billing admin can manage Stripe but tenant billing contact cannot manage users', () => {
    const platform = getPlatformAdminPermissions(['platform_billing_admin']);
    const tenant = getTenantPermissions('tenant_billing_contact');
    assert.strictEqual(platform.canManageBilling, true);
    assert.strictEqual(platform.canManageTenants, false);
    assert.strictEqual(tenant.canStartCheckout, true);
    assert.strictEqual(tenant.canManageUsers, false);
  });

  await test('tenant_admin has full tenant ops; read_only cannot mutate', () => {
    const admin = getTenantPermissions('tenant_admin');
    const readOnly = getTenantPermissions('read_only_user');
    assert.strictEqual(admin.canManageUsers, true);
    assert.strictEqual(admin.canDeleteSimulation, true);
    assert.strictEqual(readOnly.canCreateSimulation, false);
    assert.strictEqual(readOnly.canViewSimulation, true);
  });

  await test('simulation_admin can delete; simulation_user cannot', () => {
    const simAdmin = getTenantPermissions('simulation_admin');
    const simUser = getTenantPermissions('simulation_user');
    assert.strictEqual(simAdmin.canDeleteSimulation, true);
    assert.strictEqual(simUser.canDeleteSimulation, false);
    assert.strictEqual(simUser.canCreateSimulation, true);
  });

  await test('simulation_module plan entitlements include delete scope', () => {
    const sim = PLAN_ENTITLEMENTS.find((e) => e.featureKey === 'simulation_module');
    assert.ok(sim);
    assert.ok(sim.scopes.includes('delete'));
    assert.ok(sim.scopes.includes('edit'));
  });

  console.log('\nFlow 5 — Route guard wiring (static verification):');
  await test('adminRoutes protect tenant review with write admin', () => {
    const src = fs.readFileSync(path.join(__dirname, '../routes/adminRoutes.js'), 'utf8');
    assert.ok(src.includes("router.post('/tenants/:tenantId/review', requireWriteAdmin"));
    assert.ok(src.includes("router.get('/me'"));
  });

  await test('tenantRoutes protect checkout with billing role', () => {
    const src = fs.readFileSync(path.join(__dirname, '../routes/tenantRoutes.js'), 'utf8');
    assert.ok(src.includes('requireTenantBilling'));
    assert.ok(src.includes("router.get('/users', requireTenantAdmin"));
    assert.ok(src.includes("router.get('/me'"));
  });

  await test('upgrade routes require write admin for mutations', () => {
    const src = fs.readFileSync(path.join(__dirname, '../routes/upgradeRoutes.js'), 'utf8');
    assert.ok(src.includes("router.post('/:requestId/approve', requireWriteAdmin"));
    assert.ok(src.includes('bypassPayment'));
    assert.ok(src.includes("router.delete('/:requestId', requireWriteAdmin"));
  });

  await test('admin routes expose platform staff invite for super admin', () => {
    const src = fs.readFileSync(path.join(__dirname, '../routes/adminRoutes.js'), 'utf8');
    assert.ok(src.includes('/platform-staff/invite'));
    assert.ok(src.includes("canInvitePlatformStaff"));
  });

  await test('server index wires tenant role checks on simulation routes', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../index.js'), 'utf8');
    assert.ok(src.includes('requireSimulationCreateRole'));
    assert.ok(src.includes('requireUploadRole'));
    // Write paths keep entitlement/role middleware; read paths use soft company bind
    assert.ok(src.includes("app.post('/savesimulation', requireAuth, requireFeatureCompanyAccess, requireSimulationCreate, requireSimulationCreateRole"));
    assert.ok(src.includes("app.post('/getsimulation', requireAuth, attachCompanyForSimRead"));
    assert.ok(src.includes('simulationDeleteAuth'));
  });

  await test('simulation delete auth uses simulation delete role not tenant admin only', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../middleware/simulationDeleteAuth.js'), 'utf8');
    assert.ok(src.includes('requireSimulationDeleteRole'));
  });

  await test('simulation delete uses role auth without redundant plan delete scope gate', () => {
    const limits = fs.readFileSync(path.join(__dirname, '../enforcement/simulationLimits.js'), 'utf8');
    const idx = fs.readFileSync(path.join(__dirname, '../../index.js'), 'utf8');
    assert.ok(limits.includes('enforceSimulationDelete'));
    assert.ok(idx.includes('simulationDeleteAuth'));
    assert.ok(!idx.includes('enforceSimulationDelete(req.body'));
  });

  await test('Stripe webhook applies failed payment policy service', () => {
    const src = fs.readFileSync(path.join(__dirname, '../payments/stripe/StripePaymentProvider.js'), 'utf8');
    assert.ok(src.includes('applyFailedPaymentPolicy'));
    assert.ok(src.includes('applyChargeDisputePolicy'));
    assert.ok(src.includes('customer.subscription.created'));
    assert.ok(src.includes('customer.subscription.deleted'));
  });

  console.log('\nFlow 6 — Lifecycle constants used in checkout gate:');
  await test('paymentService restricts checkout to pending-payment statuses', () => {
    const src = fs.readFileSync(path.join(__dirname, '../services/paymentService.js'), 'utf8');
    assert.ok(src.includes('TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT'));
    assert.ok(src.includes('TENANT_LIFECYCLE.PAYMENT_PENDING'));
    assert.ok(src.includes('billingInterval'));
  });

  console.log('\nFlow 7 — Client routing and guard wiring:');
  await test('router guards create-simulation and user management by tenant permission', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/router/index.ts'), 'utf8');
    assert.ok(src.includes("tenantPermission: 'canCreateSimulation'"));
    assert.ok(src.includes("tenantPermission: 'canManageUsers'"));
  });

  await test('subscriptionGuard enforces tenantPermission meta', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/guards/subscriptionGuard.ts'), 'utf8');
    assert.ok(src.includes('tenantPermission'));
    assert.ok(src.includes('setTenantPermissions'));
  });

  await test('PlatformAdminSubscription loads admin permissions from /admin/me', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/PlatformAdminSubscription.vue'), 'utf8');
    assert.ok(src.includes('adminApi.getMe'));
    assert.ok(src.includes('perms?.canManageTenants'));
    assert.ok(src.includes("approve_bypass"));
    assert.ok(src.includes('invitePlatformStaff'));
    assert.ok(src.includes('canInvitePlatformStaff'));
  });

  await test('tenant review pre-fills plan assign from requestedPlanCode', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/PlatformAdminSubscription.vue'), 'utf8');
    assert.ok(src.includes('resolveReviewPlanId'));
    assert.ok(src.includes('reviewPlanId.value = resolveReviewPlanId'));
    assert.ok(src.includes('requestedPlanCode'));
    assert.ok(src.includes("p.planCode === code"));
  });

  await test('platform admin UI wires Industry Starters catalog tab', () => {
    const api = fs.readFileSync(path.join(__dirname, '../../../client/src/api/subscriptionApi.ts'), 'utf8');
    const admin = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/PlatformAdminSubscription.vue'), 'utf8');
    const tab = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/IndustryStartersAdminTab.vue'), 'utf8');
    assert.ok(api.includes('listIndustryTemplates'));
    assert.ok(api.includes('markIndustryTemplate'));
    assert.ok(admin.includes('industry_starters'));
    assert.ok(admin.includes('IndustryStartersAdminTab'));
    assert.ok(admin.includes('industryTemplateId'));
    assert.ok(tab.includes('adminApi.markIndustryTemplate'));
    assert.ok(tab.includes('adminApi.unmarkIndustryTemplate'));
    assert.ok(tab.includes('Save as industry starter'));
  });

  await test('tenant user management exposes role change, resend invite, and access requests', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/TenantUserManagement.vue'), 'utf8');
    assert.ok(src.includes('saveRole('));
    assert.ok(src.includes('resendInvitation('));
    assert.ok(src.includes('requestAdditionalAccess('));
    assert.ok(src.includes('saveProfile('));
  });

  await test('registration form loads public industry templates and posts optional explorer fields', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/PublicTenantRegistration.vue'), 'utf8');
    assert.ok(src.includes('getIndustryTemplates'));
    assert.ok(src.includes('industryTemplateId'));
    assert.ok(src.includes('industryAreaOfInterest'));
    assert.ok(src.includes('industryExplorerRole'));
  });

  await test('Industry Explorer page uses existing module routes and upgrade-request on 403', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/IndustryExplorer.vue'), 'utf8');
    assert.ok(src.includes('getIndustryExplorer'));
    assert.ok(src.includes('copyCustomizeIndustryStarter'));
    assert.ok(src.includes('requestUpgrade'));
    assert.ok(src.includes("reason === 'upgrade_required'"));
    assert.ok(src.includes('start-here-guide'));
    assert.ok(src.includes('provisionedText'));
    assert.ok(src.includes('id="trial-status"'));
    assert.ok(src.includes('id="copy-customize"'));
    assert.ok(src.includes("section === 'upgrade'"));
    assert.ok(src.includes('UpgradeRequiredModal'));
    assert.ok(src.includes('requestedPlanId'));
    assert.ok(src.includes('provisionIndustryStarter'));
    assert.ok(src.includes("path: '/create-simulation'"));
    assert.ok(src.includes('starterSimulationSMID'));
    assert.ok(!src.includes('getIndustryExplorerPrefill'));
    assert.ok(!src.includes('/api/tier1/content'));
    assert.ok(!src.includes('Starter workspace'));
  });

  await test('Create Simulation treats starter edits as a new simulation and uses upgrade-request', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/views/CreateSimulation.vue'), 'utf8');
    assert.ok(src.includes('blockIfTrialCreateUpgrade'));
    assert.ok(src.includes("reason === 'upgrade_required'"));
    assert.ok(src.includes('requestUpgrade'));
    assert.ok(src.includes('requestedPlanId'));
    assert.ok(src.includes('Industry starters are not updated in place'));
    assert.ok(src.includes('loadedFromExisting.value = true'));
  });

  await test('upgrade modal loads public plans and sends requestedPlanId', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/UpgradeRequiredModal.vue'), 'utf8');
    assert.ok(src.includes('getPlans'));
    assert.ok(src.includes('Plan you want to upgrade to'));
    assert.ok(src.includes('requestedPlanId'));
  });

  await test('first-login sends only Level 0/1 to Industry Explorer', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/App.vue'), 'utf8');
    assert.ok(src.includes("planCode === 'level0'"));
    assert.ok(src.includes("planCode === 'level1'"));
    assert.ok(src.includes('/industry-explorer'));
    assert.ok(src.includes('/subscription/dashboard'));
  });

  await test('Level 0/1 sidebar uses Start Here rail linked to existing screens', () => {
    const routerSrc = fs.readFileSync(path.join(__dirname, '../../../client/src/router/index.ts'), 'utf8');
    const layoutSrc = fs.readFileSync(path.join(__dirname, '../../../client/src/components/layout/Layout.vue'), 'utf8');
    const explorerSrc = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/IndustryExplorer.vue'), 'utf8');
    const navUtil = fs.readFileSync(path.join(__dirname, '../../../client/src/utils/industryExplorerNav.ts'), 'utf8');
    assert.ok(routerSrc.includes("path: '/industry-explorer'"));
    assert.ok(layoutSrc.includes('showIndustryExplorerNav'));
    assert.ok(layoutSrc.includes("label: 'Start Here'"));
    assert.ok(layoutSrc.includes("href: '/create-simulation'"));
    assert.ok(layoutSrc.includes("href: '/dashboard'"));
    assert.ok(layoutSrc.includes('https://intelligence.tiemac.com/'));
    assert.ok(layoutSrc.includes("href: '/visualizations'"));
    assert.ok(layoutSrc.includes("label: 'Trial Status'"));
    assert.ok(layoutSrc.includes("label: 'Upgrade plan'"));
    assert.ok(layoutSrc.includes("section: 'upgrade'"));
    assert.ok(layoutSrc.includes("provisioning?.status === 'ready'"));
    assert.ok(layoutSrc.includes('sharedExplorerPayload'));
    assert.ok(layoutSrc.includes('EXPLORER_NAV_UPDATED_EVENT'));
    assert.ok(explorerSrc.includes('setSharedExplorerPayload'));
    assert.ok(explorerSrc.includes('applyExplorer'));
    assert.ok(navUtil.includes('setSharedExplorerPayload'));
    assert.ok(!layoutSrc.includes('Scenario Runner'));
    assert.ok(!layoutSrc.includes('path: \'/reports\''));
    assert.ok(layoutSrc.includes('to="/main-modules"'));
  });

  await test('account request approve reuses an existing Keycloak user instead of 409', () => {
    const src = fs.readFileSync(path.join(__dirname, '../services/accountSignupService.js'), 'utf8');
    assert.ok(src.includes('resolveSignupKeycloakUser'));
    assert.ok(src.includes('findExistingKeycloakUser'));
    assert.ok(src.includes('setUserPassword'));
    assert.ok(src.includes('already exists'));
    assert.ok(!src.includes("throw new Error('Username or email already exists in Keycloak')"));
  });

  await test('account request delete keeps an existing tenant and only removes the list row', () => {
    const src = fs.readFileSync(path.join(__dirname, '../services/accountSignupService.js'), 'utf8');
    assert.ok(src.includes("reason: 'tenant_exists'"));
    assert.ok(src.includes('tenantKept'));
    assert.ok(!src.includes('This user already has an organization registration. Use Delete Tenant'));
  });

  await test('account request admin actions show the API error message, not Axios status text', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/PlatformAdminSubscription.vue'), 'utf8');
    assert.ok(src.includes("apiErr(e, 'Approve failed')"));
    assert.ok(src.includes("apiErr(e, 'Reject failed')"));
    assert.ok(src.includes("apiErr(e, 'Delete failed')"));
  });

  await test('tenant isolation falls back to the caller tenant when companyId is stale or shared', () => {
    const src = fs.readFileSync(path.join(__dirname, '../services/tenantIsolation.js'), 'utf8');
    assert.ok(src.includes('resolveTenantByEmail'));
    assert.ok(src.includes('findTenantMembership'));
    assert.ok(src.includes('Stale localStorage companyIDs'));
  });

  await test('org registration does not reuse another tenant Companies row by display name', () => {
    const src = fs.readFileSync(path.join(__dirname, '../services/tenantService.js'), 'utf8');
    assert.ok(src.includes("Never reuse another tenant's Companies row"));
    assert.ok(!src.includes('Companies.findOne({ company_name: displayName })'));
    assert.ok(src.includes('submittedByEmail'));
  });

  await test('My Plan shows API error text and public register returns companyId', () => {
    const plan = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/TenantSubscriptionPlan.vue'), 'utf8');
    const pub = fs.readFileSync(path.join(__dirname, '../routes/publicRoutes.js'), 'utf8');
    const form = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/PublicTenantRegistration.vue'), 'utf8');
    assert.ok(plan.includes("apiErr(e, 'Failed to load subscription details')"));
    assert.ok(pub.includes('companyId: result.tenant.companyId'));
    assert.ok(form.includes("localStorage.setItem('companyID'"));
  });

  console.log('\nFlow 12 — Platform Content CMS:');
  await test('platform content seed validates with industry explorer defaults', () => {
    const { readControlledSeed } = require('../services/platformContentService');
    const { PLATFORM_CTA_TARGETS } = require('../seed/platformContentDefaults');
    const seed = readControlledSeed();
    assert.strictEqual(seed.schemaVersion, 1);
    assert.ok(seed.pages.erp);
    assert.ok(seed.pages.isg);
    assert.ok(seed.pages['smart-manufacturing']);
    assert.strictEqual(seed.pages.erp.cards.length, 16);
    assert.strictEqual(seed.pages.isg.cards.length, 16);
    assert.strictEqual(seed.pages['smart-manufacturing'].cards.length, 7);
    assert.strictEqual(seed.pages.erp.cta.target, PLATFORM_CTA_TARGETS.erp);
    assert.strictEqual(seed.pages.isg.cta.target, PLATFORM_CTA_TARGETS.isg);
    assert.strictEqual(seed.pages['smart-manufacturing'].cta.target, PLATFORM_CTA_TARGETS.smartManufacturing);
    assert.strictEqual(seed.pages.erp.cards[0].iconSource, 'vector');
    assert.ok(seed.industryExplorer?.guide?.steps?.length >= 5);
    assert.strictEqual(seed.industryExplorer?.summaryPanels?.length, 3);
    assert.strictEqual(seed.industryExplorer.summaryPanels[0].tone, 'teal');
  });

  await test('industry explorer legacy copy normalizes into summary panels', () => {
    const { normalizeIndustryExplorer, industryExplorerSchema } = require('../validation/contentSchemas');
    const normalized = normalizeIndustryExplorer({
      pageKicker: 'Tier 1 Industry Explorer',
      defaultTitle: 'Choose your industry starter vCPPS',
      fallbackProvisioned: 'Provisioned body',
      fallbackCanDo: 'Can do body',
      fallbackLocked: 'Locked body',
      copyLockedMessage: 'Copy locked',
      trialExpiredMessage: 'Trial expired',
      noStartersMessage: 'No starters',
      provisioningMessages: {
        not_selected: 'Not selected',
        selected: 'Selected',
        provisioning: 'Provisioning',
        ready: 'Ready',
        failed: 'Failed',
      },
      areaOfInterestOptions: [{ id: 'a', label: 'A' }],
      roleOptions: [{ id: 'r', label: 'R' }],
      panels: {
        provisionedHeading: 'Provisioned heading',
        canDoHeading: 'Can do heading',
        lockedHeading: 'Locked heading',
      },
      guide: {
        title: 'Start Here',
        subtitle: 'Subtitle',
        upgradeHint: 'Upgrade hint',
        steps: [{ title: 'Step 1', body: 'Body' }],
      },
      actions: {
        saveSelection: 'Save',
        createStarterPlant: 'Create',
        runBaseline: 'Run',
        openIntelligence: 'Open',
        viewGuide: 'View',
        copyCustomize: 'Copy',
        copyHintActive: 'Active',
        copyHintExpired: 'Expired',
        retry: 'Retry',
        selectPlaceholder: 'Select',
        areaPlaceholder: 'Area',
        rolePlaceholder: 'Role',
        chooseStarterHeading: 'Choose',
      },
    });
    assert.strictEqual(normalized.summaryPanels.length, 3);
    assert.strictEqual(normalized.summaryPanels[0].title, 'Provisioned heading');
    assert.strictEqual(normalized.fallbackProvisioned, 'Provisioned body');
    assert.ok(normalized.guide.steps.every((step) => step.id));
    industryExplorerSchema.parse(normalized);
  });

  await test('platform content public and admin routes are wired', () => {
    const pub = fs.readFileSync(path.join(__dirname, '../routes/publicRoutes.js'), 'utf8');
    const admin = fs.readFileSync(path.join(__dirname, '../routes/adminRoutes.js'), 'utf8');
    assert.ok(pub.includes('/platform-content/navigation'));
    assert.ok(pub.includes('/platform-content/pages/:slug'));
    assert.ok(pub.includes('/platform-content/industry-explorer'));
    assert.ok(pub.includes('/landing-home'));
    assert.ok(admin.includes("router.get('/platform-content'"));
    assert.ok(admin.includes('/platform-content/pages/:slug/publish'));
    assert.ok(admin.includes('/platform-content/navigation/revert'));
    assert.ok(admin.includes('/platform-content/industry-explorer/publish'));
    assert.ok(admin.includes('/landing-home/publish'));
    assert.ok(admin.includes('canManageContent'));
  });

  await test('external CTA validation requires HTTPS and internal routes stay local', () => {
    const { pageSchema } = require('../validation/contentSchemas');
    assert.throws(() => pageSchema.parse({
      id: 'erp',
      slug: 'erp',
      title: 'ERP',
      subtitle: 'Sub',
      headerSloganLines: ['A'],
      headerMicroSlogan: '',
      layout: { columns: 4, centerLastRow: false, maxWidthPx: 1680 },
      theme: {
        primary: '#0B2A5B',
        secondary: '#2F6DB2',
        accent: '#F59E0B',
        surface: '#FFFFFF',
        surfaceAlt: '#F3F9FD',
        border: '#CDE4F5',
        text: '#183153',
        muted: '#5E7089',
      },
      cards: [{
        id: 'x',
        title: 'X',
        body: 'Body',
        iconSource: 'vector',
        iconKey: 'Box',
        iconAsset: '',
        tone: 'blue',
        order: 1,
        enabled: true,
      }],
      summary: { title: 'S', body: 'B', iconSource: 'vector', iconKey: 'Lightbulb', iconAsset: '' },
      cta: {
        label: 'Login',
        kind: 'external',
        target: 'http://insecure.example.com',
        openInNewTab: true,
        enabled: true,
        requiresSeparateLogin: true,
      },
      footer: { ownerText: 'T', versionText: '1', sloganText: 'S' },
    }));
    assert.doesNotThrow(() => pageSchema.parse({
      id: 'smart-manufacturing',
      slug: 'smart-manufacturing',
      title: 'Smart',
      subtitle: 'Sub',
      headerSloganLines: ['A'],
      headerMicroSlogan: '',
      layout: { columns: 4, centerLastRow: true, maxWidthPx: 1680 },
      theme: {
        primary: '#0B2A5B',
        secondary: '#2F6DB2',
        accent: '#F59E0B',
        surface: '#FFFFFF',
        surfaceAlt: '#F3F9FD',
        border: '#CDE4F5',
        text: '#183153',
        muted: '#5E7089',
      },
      cards: [{
        id: 'x',
        title: 'X',
        body: 'Body',
        iconSource: 'vector',
        iconKey: 'Box',
        iconAsset: '',
        tone: 'blue',
        order: 1,
        enabled: true,
      }],
      summary: { title: 'S', body: 'B', iconSource: 'vector', iconKey: 'Lightbulb', iconAsset: '' },
      cta: {
        label: 'Go',
        kind: 'internal',
        target: '/dashboard',
        openInNewTab: false,
        enabled: true,
        requiresSeparateLogin: false,
      },
      footer: { ownerText: 'T', versionText: '1', sloganText: 'S' },
    }));
  });

  await test('sidebar and router expose CMS overview routes after Main Modules', () => {
    const layout = fs.readFileSync(path.join(__dirname, '../../../client/src/components/layout/Layout.vue'), 'utf8');
    const routes = fs.readFileSync(path.join(__dirname, '../../../client/src/features/platform-content/integration/platformContentRoutes.ts'), 'utf8');
    const router = fs.readFileSync(path.join(__dirname, '../../../client/src/router/index.ts'), 'utf8');
    const adminUi = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/PlatformAdminSubscription.vue'), 'utf8');
    assert.ok(layout.includes('CmsMenuContribution'));
    assert.ok(routes.includes('/business-operating-layer/erp'));
    assert.ok(routes.includes('/smart-manufacturing'));
    assert.ok(router.includes('platformContentRoutes'));
    assert.ok(adminUi.includes('content_management'));
    assert.ok(adminUi.includes('ContentManagementAdminTab'));
  });

  await test('Industry Explorer consumes CMS copy instead of template v-html', () => {
    const explorer = fs.readFileSync(path.join(__dirname, '../../../client/src/views/subscription/IndustryExplorer.vue'), 'utf8');
    const service = fs.readFileSync(path.join(__dirname, '../services/industryExplorerService.js'), 'utf8');
    const moduleCard = fs.readFileSync(path.join(__dirname, '../../../client/src/features/platform-content/components/ModuleCard.vue'), 'utf8');
    assert.ok(explorer.includes('explorer.value?.content'));
    assert.ok(explorer.includes('provisionedText'));
    assert.ok(!explorer.includes('v-html'));
    assert.ok(service.includes('loadPublishedExplorerCopy'));
    assert.ok(service.includes('resolveTemplatePresentation'));
    assert.ok(moduleCard.includes('IconRenderer'));
    assert.ok(!moduleCard.includes('content-card-icon-asset'));
  });

  console.log(`\n=== ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exitCode = 1;
}

run();

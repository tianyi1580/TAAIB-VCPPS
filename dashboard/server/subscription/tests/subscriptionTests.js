/**
 * Subscription Module — static unit tests (no DB required).
 * Run: node subscription/tests/subscriptionTests.js
 */
const assert = require('assert');

process.env.MASTER_ENCRYPTION_KEY = 'test-master-key-for-unit-tests-32c';
process.env.SUBSCRIPTION_JWT_VERIFY = 'false';

const { encrypt, decrypt, maskSecret } = require('../crypto/encryption');
const { assessRisk, isFreeEmailDomain } = require('../services/riskService');
const { TENANT_LIFECYCLE, PLAN_CODES, KEYCLOAK_RESOURCES, CONFIG_KEYS } = require('../config');
const { getPlatformAdminPermissions, resolvePrimaryPlatformRole } = require('../services/platformAdminPermissions');
const { getTenantPermissions } = require('../services/tenantPermissions');
const {
  resolvePlanActivationPolicy,
  resolvePostApprovalOutcome,
  failedPaymentGraceDays,
  mapBillingTypeToInterval,
} = require('../services/billingPolicyService');
const { PAYMENT_ACTIVATION_POLICIES, FAILED_PAYMENT_POLICIES } = require('../config');
const { isLegacyBypassEnabled } = require('../services/entitlementService');
const { isJwtVerifyEnabled } = require('../services/jwtVerifyService');

let passed = 0;
let failed = 0;
const pending = [];

function test(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      pending.push(result.then(() => {
        passed++;
        console.log(`  ✓ ${name}`);
      }).catch((err) => {
        failed++;
        console.error(`  ✗ ${name}: ${err.message}`);
      }));
      return;
    }
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}: ${err.message}`);
  }
}

console.log('\n=== Subscription Module Tests ===\n');

// Encryption
console.log('Encryption:');
test('encrypt/decrypt round trip', () => {
  const blob = encrypt('sk_test_secretkey12345');
  const back = decrypt(blob);
  assert.strictEqual(back, 'sk_test_secretkey12345');
});

test('encrypt produces different ciphertext each time', () => {
  const a = encrypt('same');
  const b = encrypt('same');
  assert.notStrictEqual(a.ciphertext, b.ciphertext);
});

test('maskSecret masks correctly', () => {
  const m = maskSecret('sk_test_abcdef1234');
  assert.ok(m.endsWith('1234'));
  assert.ok(m.includes('*'));
  assert.ok(!m.includes('sk_test_'));
});

test('maskSecret handles short values', () => {
  assert.strictEqual(maskSecret('ab'), '****');
});

// Config constants
console.log('\nConfig constants:');
test('all lifecycle states defined', () => {
  const required = ['Draft', 'EmailVerificationPending', 'UnderReview', 'ApprovedPendingPayment', 'Active', 'Suspended', 'Rejected'];
  for (const s of required) assert.ok(Object.values(TENANT_LIFECYCLE).includes(s), `Missing: ${s}`);
});

test('all plan codes defined', () => {
  const codes = Object.values(PLAN_CODES);
  assert.ok(codes.includes('level0'));
  assert.ok(codes.includes('pilot'));
  assert.ok(codes.includes('full_scale'));
});

test('all 14 keycloak resources defined', () => {
  const resources = Object.values(KEYCLOAK_RESOURCES);
  assert.ok(resources.length >= 14);
});

test('all config keys defined', () => {
  assert.ok(CONFIG_KEYS.STRIPE_SECRET_KEY);
  assert.ok(CONFIG_KEYS.SMTP_HOST);
  assert.ok(CONFIG_KEYS.SMTP_ENVIRONMENT);
  assert.strictEqual(CONFIG_KEYS.SMTP_ENVIRONMENT, 'smtp_environment');
  assert.ok(CONFIG_KEYS.APP_PUBLIC_URL);
});

// Risk service
console.log('\nRisk assessment:');
test('free email flagged as low risk', () => {
  const { fraudFlag } = assessRisk({ primaryContactEmail: 'test@gmail.com', legalName: 'Test Corp', authorizedRepresentativeConfirmed: true });
  assert.strictEqual(fraudFlag, 'low');
});

test('business email gets no risk flag', () => {
  const { fraudFlag } = assessRisk({ primaryContactEmail: 'cto@tiemac.com', legalName: 'Tiemac Corp', authorizedRepresentativeConfirmed: true });
  assert.strictEqual(fraudFlag, 'none');
});

test('isFreeEmailDomain identifies gmail', () => {
  assert.strictEqual(isFreeEmailDomain('user@gmail.com'), true);
  assert.strictEqual(isFreeEmailDomain('user@company.io'), false);
});

test('short legal name flagged', () => {
  const { fraudFlag, riskNotes } = assessRisk({ primaryContactEmail: 'cto@corp.com', legalName: 'AB', authorizedRepresentativeConfirmed: true });
  assert.ok(fraudFlag !== 'none');
  assert.ok(riskNotes.some((n) => n.includes('legal name')));
});

console.log('\nTechnical acceptance defaults:');
test('legacy bypass is opt-in (default denied)', () => {
  delete process.env.SUBSCRIPTION_LEGACY_BYPASS;
  assert.strictEqual(isLegacyBypassEnabled(), false);
  process.env.SUBSCRIPTION_LEGACY_BYPASS = 'true';
  assert.strictEqual(isLegacyBypassEnabled(), true);
  process.env.SUBSCRIPTION_LEGACY_BYPASS = 'false';
});

test('JWT verify is enabled by default', () => {
  delete process.env.SUBSCRIPTION_JWT_VERIFY;
  assert.strictEqual(isJwtVerifyEnabled(), true);
  process.env.SUBSCRIPTION_JWT_VERIFY = 'false';
  assert.strictEqual(isJwtVerifyEnabled(), false);
  process.env.SUBSCRIPTION_JWT_VERIFY = 'false';
});

console.log('\nPlatform admin permissions (slide 13):');
test('legacy platform_admin retains full write access', () => {
  const p = getPlatformAdminPermissions(['platform_admin']);
  assert.strictEqual(p.canManageTenants, true);
  assert.strictEqual(p.canManageBilling, true);
  assert.strictEqual(p.canManageAccess, true);
  assert.strictEqual(p.canRunSeed, true);
  assert.strictEqual(p.canInvitePlatformStaff, true);
});

test('support admin is read-only except onboarding assist', () => {
  const p = getPlatformAdminPermissions(['platform_support_admin']);
  assert.strictEqual(p.supportOnly, true);
  assert.strictEqual(p.canManageTenants, false);
  assert.strictEqual(p.canManageBilling, false);
  assert.strictEqual(p.canManageAccess, false);
  assert.strictEqual(p.canAssistOnboarding, true);
  assert.strictEqual(p.canViewAdmin, true);
  assert.strictEqual(p.canInvitePlatformStaff, false);
});

test('super admin can invite platform staff', () => {
  const p = getPlatformAdminPermissions(['platform_super_admin']);
  assert.strictEqual(p.canInvitePlatformStaff, true);
  assert.strictEqual(p.canManageTenants, true);
});

test('billing admin can manage stripe but not tenants', () => {
  const p = getPlatformAdminPermissions(['platform_billing_admin']);
  assert.strictEqual(p.canManageBilling, true);
  assert.strictEqual(p.canStartCheckout, true);
  assert.strictEqual(p.canManageTenants, false);
  assert.strictEqual(p.canManagePlans, false);
});

test('access admin can manage KC mappings only', () => {
  const p = getPlatformAdminPermissions(['platform_access_admin']);
  assert.strictEqual(p.canManageAccess, true);
  assert.strictEqual(p.canManageTenants, false);
  assert.strictEqual(p.canManageBilling, false);
});

test('subscription admin manages tenants and plans not billing/access', () => {
  const p = getPlatformAdminPermissions(['platform_subscription_admin']);
  assert.strictEqual(p.canManageTenants, true);
  assert.strictEqual(p.canManagePlans, true);
  assert.strictEqual(p.canManageBilling, false);
  assert.strictEqual(p.canManageAccess, false);
});

test('resolvePrimaryPlatformRole prefers super over support', () => {
  assert.strictEqual(
    resolvePrimaryPlatformRole(['platform_support_admin', 'platform_super_admin']),
    'platform_super_admin',
  );
});

console.log('\nTenant role permissions (slide 14):');
test('tenant_admin has full tenant control', () => {
  const p = getTenantPermissions('tenant_admin');
  assert.strictEqual(p.canManageUsers, true);
  assert.strictEqual(p.canInviteUsers, true);
  assert.strictEqual(p.canStartCheckout, true);
  assert.strictEqual(p.canDeleteSimulation, true);
});

test('tenant_billing_contact is billing-only', () => {
  const p = getTenantPermissions('tenant_billing_contact');
  assert.strictEqual(p.canStartCheckout, true);
  assert.strictEqual(p.canManageUsers, false);
  assert.strictEqual(p.canCreateSimulation, false);
  assert.strictEqual(p.canDeleteSimulation, false);
});

test('simulation_admin can delete but not manage users', () => {
  const p = getTenantPermissions('simulation_admin');
  assert.strictEqual(p.canCreateSimulation, true);
  assert.strictEqual(p.canDeleteSimulation, true);
  assert.strictEqual(p.canManageUsers, false);
});

test('read_only_user cannot mutate', () => {
  const p = getTenantPermissions('read_only_user');
  assert.strictEqual(p.readOnly, true);
  assert.strictEqual(p.canCreateSimulation, false);
  assert.strictEqual(p.canUploadData, false);
  assert.strictEqual(p.canViewSimulation, true);
});

test('data_upload_user can upload only', () => {
  const p = getTenantPermissions('data_upload_user');
  assert.strictEqual(p.canUploadData, true);
  assert.strictEqual(p.canCreateSimulation, false);
});

console.log('\nBilling policies (slide 19):');
test('level0 resolves to trial_then_billing', () => {
  const policy = resolvePlanActivationPolicy(
    { planCode: 'level0', trialDurationDays: 3, requiresPayment: false },
    PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED,
  );
  assert.strictEqual(policy, PAYMENT_ACTIVATION_POLICIES.TRIAL_THEN_BILLING);
});

test('starter plan with admin-set duration uses trial_then_billing', () => {
  const policy = resolvePlanActivationPolicy(
    { planCode: 'level1', trialDurationDays: 5, requiresPayment: false },
    PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED,
  );
  assert.strictEqual(policy, PAYMENT_ACTIVATION_POLICIES.TRIAL_THEN_BILLING);
});

test('starter plan duration days come from plan config (not hardcoded 3)', async () => {
  const outcome = await resolvePostApprovalOutcome(
    { planCode: 'level1', trialDurationDays: 5, requiresPayment: false },
    PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED,
  );
  assert.strictEqual(outcome.policy, PAYMENT_ACTIVATION_POLICIES.TRIAL_THEN_BILLING);
  assert.ok(outcome.trialEndsAt instanceof Date);
  const deltaDays = (outcome.trialEndsAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000);
  assert.ok(deltaDays > 4.9 && deltaDays < 5.1, `expected ~5 days, got ${deltaDays}`);
});

test('starter plan without duration stays payment_bypass (no auto-expiry)', () => {
  const policy = resolvePlanActivationPolicy(
    { planCode: 'level1', trialDurationDays: null, requiresPayment: false },
    PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED,
  );
  assert.strictEqual(policy, PAYMENT_ACTIVATION_POLICIES.PAYMENT_BYPASS);
});

test('pilot resolves to manual_payment', () => {
  const policy = resolvePlanActivationPolicy(
    { planCode: 'pilot', requiresManualQuote: true, billingType: 'pilot_fixed_term', requiresPayment: false },
    PAYMENT_ACTIVATION_POLICIES.AUTO_ON_APPROVAL,
  );
  assert.strictEqual(policy, PAYMENT_ACTIVATION_POLICIES.MANUAL_PAYMENT);
});

test('platform payment_bypass provisions paid plans without checkout', async () => {
  const outcome = await resolvePostApprovalOutcome(
    { planCode: 'level2', requiresPayment: true, billingType: 'monthly' },
    PAYMENT_ACTIVATION_POLICIES.PAYMENT_BYPASS,
  );
  assert.strictEqual(outcome.provisionImmediately, true);
  assert.strictEqual(outcome.requiresCheckout, false);
});

test('paid plan with manual approval requires checkout', async () => {
  const outcome = await resolvePostApprovalOutcome(
    { planCode: 'level2', requiresPayment: true, billingType: 'monthly' },
    PAYMENT_ACTIVATION_POLICIES.MANUAL_APPROVAL_REQUIRED,
  );
  assert.strictEqual(outcome.requiresCheckout, true);
  assert.strictEqual(outcome.provisionImmediately, false);
});

test('auto_on_approval starts checkout automatically', async () => {
  const outcome = await resolvePostApprovalOutcome(
    { planCode: 'level3', requiresPayment: true, billingType: 'monthly' },
    PAYMENT_ACTIVATION_POLICIES.AUTO_ON_APPROVAL,
  );
  assert.strictEqual(outcome.autoStartCheckout, true);
});

test('mapBillingTypeToInterval maps monthly to month', () => {
  assert.strictEqual(mapBillingTypeToInterval('monthly'), 'month');
  assert.strictEqual(mapBillingTypeToInterval('annual'), 'year');
});

test('failed payment grace days', () => {
  assert.strictEqual(failedPaymentGraceDays(FAILED_PAYMENT_POLICIES.IMMEDIATE_SUSPEND), 0);
  assert.strictEqual(failedPaymentGraceDays(FAILED_PAYMENT_POLICIES.GRACE_14_DAYS), 14);
  assert.strictEqual(failedPaymentGraceDays(FAILED_PAYMENT_POLICIES.GRACE_7_DAYS), 7);
});

console.log('\nIndustry Explorer template registry:');
const {
  normalizeTemplateId,
  assertValidStatus,
  buildTemplateFields,
  filterActiveTemplates,
  toPublicDto,
  canManageIndustryTemplates,
} = require('../services/industryTemplateService');

test('normalizeTemplateId slugs display names', () => {
  assert.strictEqual(normalizeTemplateId('Grain & Cereal Manufacturing'), 'tpl_grain_and_cereal_manufacturing');
  assert.strictEqual(normalizeTemplateId('tpl_grain_cereal_v1'), 'tpl_grain_cereal_v1');
});

test('normalizeTemplateId rejects empty values', () => {
  assert.throws(() => normalizeTemplateId('   '), /templateId is required/);
});

test('assertValidStatus accepts active/inactive only', () => {
  assert.strictEqual(assertValidStatus('active'), 'active');
  assert.strictEqual(assertValidStatus('inactive'), 'inactive');
  assert.throws(() => assertValidStatus('validated'), /status must be one of/);
});

test('buildTemplateFields copies source simulation and rejects drafts', () => {
  const sim = {
    _id: 'sim-1',
    companyID: 'co-tiemac',
    simulationName: 'Grain & Cereal',
    simulationDescription: 'Starter plant',
    simulationSMID: 'smid-1',
    isDraft: false,
  };
  const fields = buildTemplateFields(sim, { status: 'active', provisionedHtml: '<p>Hi</p><script>alert(1)</script>' }, 'admin@tiemac.com');
  assert.strictEqual(fields.templateId, 'tpl_grain_and_cereal');
  assert.strictEqual(fields.sourceCompanyId, 'co-tiemac');
  assert.strictEqual(fields.sourceSimulationId, 'sim-1');
  assert.strictEqual(fields.displayName, 'Grain & Cereal');
  assert.strictEqual(fields.markedBy, 'admin@tiemac.com');
  assert.ok(fields.markedAt);
  assert.ok(fields.provisionedHtml.includes('<p>Hi</p>'));
  assert.ok(!fields.provisionedHtml.includes('<script>'));
  assert.throws(
    () => buildTemplateFields({ ...sim, isDraft: true }, {}),
    /Drafts cannot be marked/,
  );
});

test('smartManufacturingStatusFromPayload is ready only when plcLogic exists', () => {
  const { smartManufacturingStatusFromPayload } = require('../services/industryStarterSmService');
  assert.deepStrictEqual(smartManufacturingStatusFromPayload({ plcLogic: [{ id: 1 }] }).nodeRedStatus, 'ready');
  assert.strictEqual(smartManufacturingStatusFromPayload({ plcLogic: [] }).nodeRedConfigured, false);
  assert.strictEqual(smartManufacturingStatusFromPayload(null).nodeRedStatus, 'missing');
});

test('public dropdown hides inactive templates and omits source ids', () => {
  const publicList = filterActiveTemplates([
    { templateId: 'tpl_grain', displayName: 'Grain', status: 'active', version: '1.0', sourceSimulationId: 'secret' },
    { templateId: 'tpl_tire', displayName: 'Tire', status: 'inactive', version: '1.0', sourceSimulationId: 'secret2' },
  ]);
  assert.strictEqual(publicList.length, 1);
  assert.strictEqual(publicList[0].templateId, 'tpl_grain');
  assert.strictEqual(publicList[0].sourceSimulationId, undefined);
  const dto = toPublicDto({ templateId: 'tpl_x', displayName: 'X', status: 'active', sourceCompanyId: 'hidden' });
  assert.strictEqual(dto.sourceCompanyId, undefined);
});

test('only write platform admins can mark industry templates via platform role', () => {
  assert.strictEqual(canManageIndustryTemplates(['platform_super_admin']), true);
  assert.strictEqual(canManageIndustryTemplates(['platform_subscription_admin']), true);
  assert.strictEqual(canManageIndustryTemplates(['platform_support_admin']), false);
  assert.strictEqual(canManageIndustryTemplates(['level0']), false);
});

test('isTiemac uses tiemacInternal flag, not free-text industrySector', () => {
  const { resolveIsTiemac } = require('../services/industryTemplateService');
  const internal = resolveIsTiemac({
    tenant: { tiemacInternal: true, industrySector: 'internal' },
    email: 'developer@tiemac.com',
    roles: ['tenant_admin'],
  });
  assert.strictEqual(internal.isTiemac, true);
  assert.strictEqual(internal.canMarkIndustryTemplates, true);
  assert.strictEqual(internal.via.internalTenant, true);
  assert.strictEqual(internal.via.platformAdmin, false);

  const spoofed = resolveIsTiemac({
    tenant: { tiemacInternal: false, industrySector: 'internal' },
    email: 'bob@acme.com',
    roles: ['tenant_admin'],
  });
  assert.strictEqual(spoofed.isTiemac, false);
  assert.strictEqual(spoofed.canMarkIndustryTemplates, false);

  const customer = resolveIsTiemac({
    tenant: { industrySector: 'manufacturing' },
    email: 'bob@acme.com',
    roles: ['tenant_admin'],
  });
  assert.strictEqual(customer.isTiemac, false);
  assert.strictEqual(customer.canMarkIndustryTemplates, false);

  const tiemacEmailOnly = resolveIsTiemac({
    tenant: { industrySector: 'manufacturing' },
    email: 'staff@tiemac.com',
    roles: ['tenant_admin'],
  });
  assert.strictEqual(tiemacEmailOnly.isTiemac, true);
  assert.strictEqual(tiemacEmailOnly.canMarkIndustryTemplates, false);
});

console.log('\nIndustry Explorer dashboard payload:');
const {
  formatRemaining,
  buildCopyGate,
  buildModules,
  resolveProvisioningStatus,
  COPY_LOCKED_MESSAGE,
  simulationCreateQuotaBlock,
  mapSimulationQuotaResult,
} = require('../services/industryExplorerService');

test('formatRemaining shows days and hours', () => {
  const now = Date.parse('2026-08-21T00:00:00Z');
  const r = formatRemaining('2026-08-23T12:00:00Z', now);
  assert.strictEqual(r.expired, false);
  assert.strictEqual(r.remainingLabel, '2d 12h');
});

test('formatRemaining marks expired trials', () => {
  const r = formatRemaining('2020-01-01T00:00:00Z', Date.parse('2026-08-21T00:00:00Z'));
  assert.strictEqual(r.expired, true);
  assert.strictEqual(r.remainingLabel, 'Expired');
});

test('copy/customize is locked for Level 0 and Level 1', () => {
  const l0 = buildCopyGate({ planCode: 'level0', planLevel: 0, quotaAllowed: true });
  assert.strictEqual(l0.canCopyCustomize, false);
  assert.strictEqual(l0.reason, 'upgrade_required');
  assert.ok(l0.message.includes('Upgrade'));
  const l1 = buildCopyGate({ planCode: 'level1', planLevel: 1, quotaAllowed: true });
  assert.strictEqual(l1.canCopyCustomize, false);
  const l2 = buildCopyGate({ planCode: 'level2', planLevel: 2, quotaAllowed: true });
  assert.strictEqual(l2.canCopyCustomize, true);
});

test('modules point at existing routes, not new pages', () => {
  const modules = buildModules({
    trialExpired: false,
    canViewSimulation: true,
    canUseSmartManufacturing: true,
    canUseIntelligenceLayer: true,
    grafanaOpenUrl: 'https://grafana.tiemac.com/d/abc',
    startRoute: '/industry-explorer',
    templateId: 'tpl_grain_milling',
  });
  const byKey = Object.fromEntries(modules.map((m) => [m.key, m]));
  assert.strictEqual(byKey.simulation_front_end.href, '/create-simulation');
  assert.deepStrictEqual(byKey.simulation_front_end.query, {});
  assert.strictEqual(byKey.smart_manufacturing.href, '/dashboard');
  assert.strictEqual(byKey.intelligence_layer.href, 'https://intelligence.tiemac.com/');
  assert.strictEqual(byKey.grafana.href, '/visualizations');
  assert.strictEqual(byKey.trial_status.href, '/industry-explorer');
  assert.strictEqual(byKey.trial_status.query.section, 'trial');
  assert.strictEqual(byKey.upgrade_plan.href, '/industry-explorer');
  assert.strictEqual(byKey.upgrade_plan.query.section, 'upgrade');
  assert.strictEqual(byKey.upgrade_plan.label, 'Upgrade plan');
  assert.ok(!modules.some((m) => /scenario runner|reports/i.test(m.label)));
  assert.strictEqual(COPY_LOCKED_MESSAGE.includes('1 simulation'), true);
});

test('modules include simulation SMID query when starter is copied', () => {
  const modules = buildModules({
    trialExpired: false,
    canViewSimulation: true,
    canUseSmartManufacturing: true,
    canUseIntelligenceLayer: true,
    startRoute: '/industry-explorer',
    simulationSMID: 'https://tiemac.com/ids/sm/cloned-sim',
    templateId: 'tpl_grain_milling',
  });
  const sim = modules.find((m) => m.key === 'simulation_front_end');
  assert.strictEqual(sim.query.smid, 'https://tiemac.com/ids/sm/cloned-sim');
  assert.strictEqual(sim.query.industryTemplate, undefined);
});

test('provisioning status follows template selection', () => {
  assert.strictEqual(resolveProvisioningStatus({}), 'not_selected');
  assert.strictEqual(resolveProvisioningStatus({ industryTemplateId: 'tpl_grain' }), 'selected');
  assert.strictEqual(resolveProvisioningStatus({ industryProvisioningStatus: 'provisioning' }), 'provisioning');
  assert.strictEqual(resolveProvisioningStatus({ industryProvisioningStatus: 'ready', provisionedSimulationId: 'x' }), 'ready');
});

test('trial extra simulation create is upgrade_required because starters are not edited in place', () => {
  const l0 = simulationCreateQuotaBlock(
    { allowed: false, reason: 'quota_exceeded', used: 1, limit: 1 },
    { planCode: 'level0', level: 0 },
  );
  assert.ok(l0);
  assert.strictEqual(l0.statusCode, 403);
  assert.strictEqual(l0.body.reason, 'upgrade_required');
  assert.ok(String(l0.body.message).includes('1 simulation'));
  const mapped = mapSimulationQuotaResult(
    { allowed: false, reason: 'quota_exceeded', used: 1, limit: 1, planCode: 'level1', planLevel: 1 },
  );
  assert.strictEqual(mapped.reason, 'upgrade_required');
  const l2 = simulationCreateQuotaBlock(
    { allowed: false, reason: 'quota_exceeded', used: 2, limit: 2 },
    { planCode: 'level2', level: 2 },
  );
  assert.strictEqual(l2.body.reason, 'quota_exceeded');
  assert.strictEqual(simulationCreateQuotaBlock({ allowed: true, used: 0, limit: 1 }), null);
});

console.log('\nIndustry starter copy:');
const {
  remapString,
  remapDeep,
  buildClonePayload,
  tryProvisionIfActive,
} = require('../services/industryStarterCopyService');

test('remapString replaces company ids in SMID URIs', () => {
  const from = '69b0024381090138e37b8376';
  const to = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const uri = `https://tiemac.com/ids/sm/${from}/Sensors`;
  assert.strictEqual(remapString(uri, [[from, to]]), `https://tiemac.com/ids/sm/${to}/Sensors`);
});

test('remapDeep remaps nested payload strings and leaves unrelated values', () => {
  const from = 'src-company';
  const to = 'dst-company';
  const out = remapDeep({
    companyID: from,
    nested: { path: `/vcpps/${from}/A1` },
    list: [from, 12, true],
    keep: 'untouched',
  }, [[from, to]]);
  assert.strictEqual(out.companyID, to);
  assert.strictEqual(out.nested.path, '/vcpps/dst-company/A1');
  assert.strictEqual(out.list[0], to);
  assert.strictEqual(out.list[1], 12);
  assert.strictEqual(out.keep, 'untouched');
});

test('buildClonePayload strips identity, remaps company, and stamps provenance', () => {
  const cloned = buildClonePayload({
    _id: 'src-sim-id',
    __v: 3,
    createdAt: new Date('2020-01-01'),
    payloadFileId: 'gridfs-id',
    companyID: 'src-co',
    userID: 'src-user',
    simulationSMID: 'smid-src-co',
    simulationName: 'Grain mill',
    isDraft: true,
    draftName: 'wip',
    metadata: { plant: 'A', note: 'keep' },
  }, {
    targetCompanyId: 'dst-co',
    targetUserId: 'dst-user',
    templateId: 'tpl_grain',
  });
  assert.strictEqual(cloned._id, undefined);
  assert.strictEqual(cloned.payloadFileId, undefined);
  assert.strictEqual(cloned.companyID, 'dst-co');
  assert.strictEqual(cloned.userID, 'dst-user');
  assert.strictEqual(cloned.simulationSMID, 'smid-dst-co');
  assert.strictEqual(cloned.isDraft, false);
  assert.strictEqual(cloned.draftName, '');
  assert.strictEqual(cloned.metadata.plant, 'A');
  assert.strictEqual(cloned.metadata.industryExplorer.clonedFromTemplateId, 'tpl_grain');
  assert.strictEqual(cloned.metadata.industryExplorer.clonedFromSimulationId, 'src-sim-id');
});

test('toPublicDto includes optional presentation fields without source ids', () => {
  const dto = toPublicDto({
    templateId: 'tpl_x',
    displayName: 'X',
    status: 'active',
    sourceCompanyId: 'hidden',
    provisionedHtml: '<p>Ready</p><script>alert(1)</script>',
    videoUrl: 'https://www.youtube.com/watch?v=abcdefghijk',
  });
  assert.strictEqual(dto.sourceCompanyId, undefined);
  assert.ok(dto.provisionedHtml.includes('<p>Ready</p>'));
  assert.strictEqual(dto.videoUrl.includes('youtube'), true);
});

test('tryProvisionIfActive skips tenants that are not Active', async () => {
  const result = await tryProvisionIfActive({
    lifecycleStatus: 'Submitted',
    industryTemplateId: 'tpl_grain',
  }, 'dev@tiemac.com');
  assert.strictEqual(result.skipped, true);
  assert.strictEqual(result.reason, 'tenant_not_active');
});

console.log('\nIndustry starter Create Simulation content:');
const {
  toUrlSafeB64Always,
  buildSimulationIdUrls,
  buildCreateSimulationContent,
} = require('../services/industryStarterCreateService');

test('buildCreateSimulationContent rebuilds encoded SMIDs for the customer tenant', () => {
  const srcCompany = '69b0024381090138e37b8376';
  const dstCompany = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const srcUser = 'src-user-1';
  const dstUser = 'dst-user-1';
  const name = 'Grain Mill';
  const srcUrls = buildSimulationIdUrls(srcCompany, name, srcUser);
  const dstUrls = buildSimulationIdUrls(dstCompany, name, dstUser);
  const source = {
    _id: 'golden-id',
    isDraft: false,
    companyID: srcCompany,
    userID: srcUser,
    simulationName: name,
    simulationDescription: 'Golden grain',
    simulationSMID: toUrlSafeB64Always(srcUrls.simulation),
    sensorSMID: toUrlSafeB64Always(srcUrls.sensors),
    metadata: {
      assetAdministrationShells: [{ id: srcUrls.simulation, companyID: srcCompany }],
      nested: { path: `/vcpps/${srcCompany}/A1` },
    },
    simulationData: [{ id: 'SKU1', companyID: srcCompany }],
    plcs: [],
  };
  const content = buildCreateSimulationContent(source, {
    targetCompanyId: dstCompany,
    targetUserId: dstUser,
    templateId: 'tpl_grain',
  });
  assert.strictEqual(content.companyID, dstCompany);
  assert.strictEqual(content.userID, dstUser);
  assert.strictEqual(content.simulationSMID, toUrlSafeB64Always(dstUrls.simulation));
  assert.strictEqual(content.sensorSMID, toUrlSafeB64Always(dstUrls.sensors));
  assert.notStrictEqual(
    content.simulationSMID,
    source.simulationSMID.split(srcCompany).join(dstCompany),
  );
  assert.strictEqual(content.metadata.assetAdministrationShells[0].id, dstUrls.simulation);
  assert.strictEqual(content.metadata.nested.path, `/vcpps/${dstCompany}/A1`);
  assert.ok(!JSON.stringify(content.metadata).includes(srcCompany));
  assert.strictEqual(content.metadata.industryExplorer.clonedFromTemplateId, 'tpl_grain');
  assert.strictEqual(content.metadata.industryExplorer.createdVia, 'create-simulation-api');
  assert.strictEqual(content.simulationData[0].companyID, dstCompany);
});

test('buildCustomerVcppsPayload matches Node-RED Create vCPPS shape for Grafana', () => {
  const { buildCustomerVcppsPayload } = require('../services/industryStarterCreateService');
  const vcpps = buildCustomerVcppsPayload({
    userID: 'user-1',
    companyID: 'co-1',
    simulationSMID: 'smid-1',
    sensorSMID: 'sens-1',
    simulationName: 'Tire_Line',
    multiplier: 1,
    productionTime: 3,
    productionTarget: 100,
    simulationData: [{
      id: 'SKU1',
      name: 'Summer',
      volume: 1440,
      time: 1,
      productionAreas: [{
        id: 'P1',
        name: 'Mix',
        sensors: [{ name: 'Temp', machine: 'Mixer' }],
        actuators: [],
        machineries: [{ id: 'M1', name: 'Mixer' }],
      }],
    }],
    plcs: [{ protocol: 'MQTT' }],
  });
  assert.strictEqual(vcpps.companyId, 'co-1');
  assert.strictEqual(vcpps.simulationSMID, 'smid-1');
  assert.strictEqual(vcpps.userFriendlyName, 'Tire_Line');
  assert.strictEqual(vcpps.status, 'created');
  assert.ok(String(vcpps.vcppsId).startsWith('VCPPS-user-1-'));
  assert.strictEqual(vcpps.data.processAreas.SKU1[0].machineries[0].sensors[0].name, 'Temp');
  assert.deepStrictEqual(vcpps.plcLogic, []);
});

console.log('\nIndustry starter Smart Manufacturing overlay:');
const {
  overlaySmartManufacturing,
  overlayProcessAreas,
  unwrapVcppsPayload,
  findLatestVcppsBySimulationSMID,
  markPayloadRunning,
} = require('../services/industryStarterSmService');

test('findLatestVcppsBySimulationSMID is exported for starter vCPPS lookup', () => {
  assert.strictEqual(typeof findLatestVcppsBySimulationSMID, 'function');
});

test('overlaySmartManufacturing copies plcLogic and process extras onto the customer vCPPS', () => {
  const customer = {
    vcppsId: 'VCPPS-customer-1',
    simulationSMID: 'cust-smid',
    skuSwitchingMode: 'total',
    skuProduction: { SKU1: { total: 0, volume: 10 } },
    data: {
      processAreas: {
        SKU1: [{
          id: 'P1',
          name: 'Mixing & Building',
          machineries: [{
            name: 'Compound Mixer',
            sensors: [{ name: 'Batch Temperature', from: 85, to: 105 }],
            actuators: [{ name: 'Compound Feed Valve' }],
          }],
        }],
      },
    },
    plcLogic: [],
  };
  const golden = {
    vcppsId: 'VCPPS-golden-1',
    skuSwitchingMode: 'total',
    communicationProtocol: 'MQTT',
    skuProduction: { SKU1: { volume: 1440, dailyVolume: 1440, defaultPercentage: 50 } },
    data: {
      communicationProtocol: 'MQTT',
      processAreas: {
        SKU1: [{
          id: 'P1',
          name: 'Mixing & Building',
          wipBins: [{ name: 'Process Start', type: 'input', capacity: 1440 }],
          machineries: [{
            name: 'Compound Mixer',
            inputSources: [{ type: 'wipBin', name: 'Process Start', processArea: 'System' }],
            sensors: [{ name: 'Batch Temperature', behaviorType: 'time-based', timePattern: 'sinusoidal' }],
            actuators: [{ name: 'Compound Feed Valve', motionType: 'linear' }],
          }],
        }],
      },
    },
    plcLogic: [{
      sku: 'SKU1',
      conditions: [{ processArea: 'P1', machine: 'Compound Mixer', sensor: 'Batch Temperature' }],
      actions: [{ processArea: 'P1', machine: 'Compound Mixer', actuator: 'Compound Feed Valve', command: 'true' }],
    }],
  };
  overlaySmartManufacturing(customer, golden);
  assert.strictEqual(customer.plcLogic.length, 1);
  assert.strictEqual(customer.vcppsId, 'VCPPS-customer-1');
  assert.strictEqual(customer.data.communicationProtocol, 'MQTT');
  assert.strictEqual(customer.data.processAreas.SKU1[0].wipBins[0].name, 'Process Start');
  assert.strictEqual(customer.data.processAreas.SKU1[0].machineries[0].sensors[0].behaviorType, 'time-based');
  assert.strictEqual(customer.skuProduction.SKU1.volume, 1440);
  assert.strictEqual(customer.skuProduction.SKU1.total, 0);
});

test('overlaySmartManufacturing rejects a golden plant with empty plcLogic', () => {
  assert.throws(
    () => overlaySmartManufacturing({ data: {} }, { plcLogic: [] }),
    /no Smart Manufacturing config/,
  );
});

test('markPayloadRunning sets status running like Save Final / Handle Commit', () => {
  const payload = { status: 'created', actualTime: 12, plcLogic: [{ id: 1 }] };
  const first = markPayloadRunning(payload);
  assert.strictEqual(first.alreadyRunning, false);
  assert.strictEqual(payload.status, 'running');
  assert.strictEqual(payload.actualTime, 0);
  payload.actualTime = 40;
  const second = markPayloadRunning(payload);
  assert.strictEqual(second.alreadyRunning, true);
  assert.strictEqual(payload.actualTime, 40);
});

test('unwrapVcppsPayload accepts nested Node-RED payload wrappers', () => {
  const nested = unwrapVcppsPayload({ payload: { payload: { vcppsId: 'V1', plcLogic: [1] } } });
  assert.strictEqual(nested.vcppsId, 'V1');
  const flat = unwrapVcppsPayload({ payload: { vcppsId: 'V2', data: {} } });
  assert.strictEqual(flat.vcppsId, 'V2');
});

test('formatGrafanaStatus does not throw when provisioning state is missing', () => {
  const { formatGrafanaStatus } = require('../services/grafanaOutboxService');
  const missing = formatGrafanaStatus(null, 'https://grafana.tiemac.com');
  assert.strictEqual(missing.ready, false);
  assert.strictEqual(missing.provisioningStatus, 'NOT_PROVISIONED');
  assert.strictEqual(missing.openUrl, null);
  const ready = formatGrafanaStatus({
    status: 'READY',
    grafanaOrgId: '12',
    grafanaOrgName: 'Zain',
    grafanaDashboardUid: 'taaib-zain',
  }, 'https://grafana.tiemac.com');
  assert.strictEqual(ready.ready, true);
  assert.ok(ready.openUrl.includes('/d/taaib-zain?orgId=12'));
});

test('overlayProcessAreas matches machines by name and leaves unknown SKUs alone', () => {
  const live = {
    SKU1: [{ id: 'P1', name: 'Mix', machineries: [{ name: 'Mixer', sensors: [] }] }],
    SKU9: [{ id: 'P9', name: 'Other', machineries: [] }],
  };
  overlayProcessAreas(live, {
    SKU1: [{ id: 'P1', wipBinCapacity: 50, machineries: [{ name: 'Mixer', batchSize: 2 }] }],
  });
  assert.strictEqual(live.SKU1[0].wipBinCapacity, 50);
  assert.strictEqual(live.SKU1[0].machineries[0].batchSize, 2);
  assert.strictEqual(live.SKU9[0].id, 'P9');
});

Promise.all(pending).then(() => {
  console.log(`\n=== ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exitCode = 1;
});

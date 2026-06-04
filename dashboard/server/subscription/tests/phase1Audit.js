/**
 * Phase 1 completeness audit — static checks + optional Mongo integration.
 * Run: node subscription/tests/phase1Audit.js
 * With Mongo: set MONGO_URI and SUBSCRIPTION_ENCRYPTION_KEY
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let failed = 0;
let passed = 0;
let warnings = 0;

function ok(msg) {
  passed++;
  console.log(`✓ ${msg}`);
}

function fail(msg) {
  failed++;
  console.error(`✗ ${msg}`);
}

function warn(msg) {
  warnings++;
  console.warn(`⚠ ${msg}`);
}

function fileExists(rel) {
  return fs.existsSync(path.join(ROOT, rel));
}

function requireModule(rel) {
  return require(path.join(ROOT, rel));
}

// --- Static structure ---
const requiredModels = [
  'models/Tenant.js',
  'models/TenantUser.js',
  'models/SubscriptionPlan.js',
  'models/PlanEntitlement.js',
  'models/TenantSubscription.js',
  'models/PaymentProviderConfiguration.js',
  'models/PaymentPlanMapping.js',
  'models/KeycloakResourceMapping.js',
  'models/ApprovalReview.js',
  'models/TenantInvitation.js',
  'models/UsageCounter.js',
  'models/BillingEvent.js',
  'models/AuditLog.js',
];

console.log('\n=== Phase 1 structure audit ===\n');
for (const m of requiredModels) {
  if (fileExists(m)) ok(`Model: ${m}`);
  else fail(`Missing model: ${m}`);
}

const requiredServices = [
  'services/tenantService.js',
  'services/paymentService.js',
  'services/entitlementService.js',
  'services/auditService.js',
  'services/basyxSync.js',
  'payments/PaymentProvider.js',
  'payments/registry.js',
  'payments/stripe/StripePaymentProvider.js',
  'enforcement/simulationLimits.js',
  'routes/index.js',
  'routes/webhookHandler.js',
];

for (const s of requiredServices) {
  if (fileExists(s)) ok(`Service/route: ${s}`);
  else fail(`Missing: ${s}`);
}

// --- Config / lifecycle ---
const { TENANT_LIFECYCLE, PAYMENT_PROVIDER_TYPES, FEATURE_FLAG } = require('../config');
const lifecycleRequired = [
  'Draft',
  'EmailVerificationPending',
  'UnderReview',
  'ApprovedPendingPayment',
  'PaymentPending',
  'PaymentConfirmed',
  'Provisioning',
  'Active',
  'Suspended',
  'Rejected',
];
for (const s of lifecycleRequired) {
  if (Object.values(TENANT_LIFECYCLE).includes(s)) ok(`Lifecycle: ${s}`);
  else fail(`Missing lifecycle status: ${s}`);
}

if (PAYMENT_PROVIDER_TYPES.STRIPE === 'stripe') ok('Stripe provider type registered');

// --- Plans seed content ---
const { PLANS } = require('../seed/seedPlans');
const planCodes = PLANS.map((p) => p.planCode);
const expectedPlans = ['level0', 'level1', 'level2', 'level3', 'level4', 'level5', 'pilot', 'full_scale'];
for (const code of expectedPlans) {
  if (planCodes.includes(code)) ok(`Plan seed: ${code}`);
  else fail(`Missing plan in seed: ${code}`);
}

// --- Route handlers in index.js ---
const routesSrc = fs.readFileSync(path.join(ROOT, 'routes/index.js'), 'utf8');
const requiredRoutes = [
  '/public/register',
  '/public/verify-email',
  '/admin/tenants',
  '/admin/tenants/:tenantId/review',
  '/admin/tenants/:tenantId/checkout',
  '/admin/plans',
  '/admin/access-mappings',
  '/admin/payment/connect',
  '/admin/payment/plan-mappings',
  '/admin/audit-logs',
  '/tenant/dashboard',
  '/tenant/invitations',
  '/enforcement/can-access',
  '/enforcement/simulation-quota',
];
for (const r of requiredRoutes) {
  if (routesSrc.includes(r.replace(':tenantId', '')) || routesSrc.includes(r)) ok(`Route: ${r}`);
  else fail(`Missing route pattern: ${r}`);
}

// --- users.js hook ---
const usersSrc = fs.readFileSync(path.join(__dirname, '../../users/users.js'), 'utf8');
if (usersSrc.includes('enforceSimulationCreate')) ok('savesimulation quota hook wired');
else fail('savesimulation missing enforceSimulationCreate');

// --- Frontend files ---
const clientRoot = path.join(__dirname, '../../../client/src');
const clientFiles = [
  'api/subscriptionApi.ts',
  'views/subscription/PlatformAdminSubscription.vue',
  'views/subscription/TenantSubscriptionDashboard.vue',
  'views/subscription/TenantAccessSummary.vue',
  'views/subscription/PublicTenantRegistration.vue',
  'config/subscriptionFeature.ts',
];
for (const f of clientFiles) {
  if (fs.existsSync(path.join(clientRoot, f))) ok(`Client: ${f}`);
  else fail(`Missing client file: ${f}`);
}

const routerSrc = fs.readFileSync(path.join(clientRoot, 'router/index.ts'), 'utf8');
for (const route of ['/subscription/admin', '/subscription/tenant', '/subscription/access', '/subscription/register']) {
  if (routerSrc.includes(route)) ok(`Vue route: ${route}`);
  else fail(`Missing Vue route: ${route}`);
}

// --- Known Phase 1 gaps (document as warnings) ---
const adminVue = fs.readFileSync(path.join(clientRoot, 'views/subscription/PlatformAdminSubscription.vue'), 'utf8');
if (!adminVue.includes('request_info') && !adminVue.includes('Request more info')) {
  warn('UI: "Request more info" not in admin UI');
} else {
  ok('UI: Request more info action');
}
if (!adminVue.includes('Start Stripe checkout')) {
  warn('UI: Start checkout not in admin UI');
} else {
  ok('UI: Start Stripe checkout');
}
if (!adminVue.includes('Stripe mappings')) {
  warn('UI: Plan mapping tab missing');
} else {
  ok('UI: Plan mapping tab');
}
if (!adminVue.includes('Access mapping')) {
  warn('UI: Access mapping tab missing');
} else {
  ok('UI: Access mapping tab');
}

if (!routerSrc.includes('subscriptionRouteGuard')) {
  warn('Router: subscription guard not wired');
} else {
  ok('Router: subscription guard wired');
}
if (!routerSrc.includes('/subscription/verify-email')) {
  warn('Router: verify-email route missing');
} else {
  ok('Router: verify-email route');
}

if (!fs.existsSync(path.join(ROOT, 'services/emailService.js'))) {
  warn('Email: emailService missing');
} else {
  ok('Email: emailService present');
}

if (!usersSrc.includes('enforceSimulationCreate')) {
  warn('Enforcement: savesimulation quota hook missing');
}

// --- Optional Mongo integration test ---
async function runMongoTests() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    warn('MONGO_URI not set — skipping integration tests');
    return;
  }
  if (!process.env.SUBSCRIPTION_ENCRYPTION_KEY) {
    process.env.SUBSCRIPTION_ENCRYPTION_KEY = 'test-phase1-audit-key-32chars!!';
  }

  const mongoose = require('mongoose');
  await mongoose.connect(uri);
  console.log('✅ MongoDB connected (audit)');

  const { seedSubscriptionPlans } = require('../seed/seedPlans');
  const { seedKeycloakMappings } = require('../seed/seedKeycloakMappings');
  await seedSubscriptionPlans();
  await seedKeycloakMappings();

  const SubscriptionPlan = require('../models/SubscriptionPlan');
  const count = await SubscriptionPlan.countDocuments();
  if (count >= 8) ok(`Mongo: ${count} plans seeded`);
  else fail(`Mongo: expected >=8 plans, got ${count}`);

  const tenantService = require('../services/tenantService');
  const testCo = `Phase1Audit_${Date.now()}`;
  const { tenant, verificationToken } = await tenantService.registerTenant({
    companyName: testCo,
    primaryContactEmail: `audit_${Date.now()}@test.local`,
  });
  if (tenant.lifecycleStatus === 'EmailVerificationPending') ok('Mongo: register → EmailVerificationPending');

  const verified = await tenantService.verifyEmail(verificationToken);
  if (verified.lifecycleStatus === 'UnderReview') ok('Mongo: verify → UnderReview');

  const entitlementService = require('../services/entitlementService');
  const blocked = await entitlementService.canAccess({
    companyId: tenant.companyId,
    featureKey: 'create_simulation',
    scope: 'create',
  });
  if (!blocked.allowed) ok('Mongo: inactive tenant blocked from create_simulation');
  else fail('Mongo: tenant should be blocked before approval');

  const plan = await SubscriptionPlan.findOne({ planCode: 'level0' });
  await tenantService.reviewTenant({
    tenantId: tenant._id,
    action: 'approve',
    performedBy: 'audit@test.local',
    planId: plan._id,
  });
  const active = await tenantService.activateTenant(tenant._id, 'audit@test.local');
  if (active.lifecycleStatus === 'Active') ok('Mongo: approve level0 → Active (no payment)');

  const quotaBefore = await entitlementService.checkSimulationQuota(tenant.companyId);
  if (quotaBefore.allowed) ok(`Mongo: simulation quota allowed (${quotaBefore.remaining} remaining)`);

  const { encrypt, decrypt } = require('../crypto/encryption');
  const blob = encrypt('{"secretKey":"sk_test_x"}');
  const back = decrypt(blob);
  if (back.includes('sk_test')) ok('Mongo: encryption round-trip');

  await mongoose.disconnect();
}

(async () => {
  try {
    await runMongoTests();
  } catch (err) {
    const msg = err.message || String(err);
    if (msg.includes('Authentication failed') || msg.includes('ECONNREFUSED')) {
      warn(`Mongo integration skipped: ${msg}`);
    } else {
      fail(`Mongo integration: ${msg}`);
    }
  }

  console.log(`\n=== Summary: ${passed} passed, ${failed} failed, ${warnings} warnings ===\n`);
  if (failed > 0) process.exitCode = 1;
})();

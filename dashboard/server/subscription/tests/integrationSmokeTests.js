/**
 * Subscription Module — integration smoke tests (no DB required).
 * Validates module wiring, route exports, and client API coverage.
 * Run: node subscription/tests/integrationSmokeTests.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.MASTER_ENCRYPTION_KEY = 'test-master-key-for-unit-tests-32c';
process.env.SUBSCRIPTION_JWT_VERIFY = 'false';
process.env.SUBSCRIPTION_LEGACY_BYPASS = 'false';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}: ${err.message}`);
  }
}

console.log('\n=== Subscription Integration Smoke Tests ===\n');

// Module loading
console.log('Module loading:');
test('subscription index exports router', () => {
  const mod = require('../index');
  assert.ok(mod.subscriptionRouter);
  assert.strictEqual(typeof mod.initSubscriptionModule, 'function');
});

test('all route modules load', () => {
  const routes = ['publicRoutes', 'adminRoutes', 'tenantRoutes', 'webhookRoutes', 'configRoutes', 'upgradeRoutes'];
  for (const r of routes) {
    const mod = require(`../routes/${r}`);
    assert.ok(mod, `${r} failed to load`);
  }
});

test('all service modules load', () => {
  const services = [
    'tenantService', 'provisioningService', 'paymentService', 'entitlementService',
    'emailService', 'auditService', 'analyticsService', 'configService',
    'upgradeService', 'riskService', 'basyxSyncService', 'grafanaService',
    'jwtVerifyService', 'keycloakAuthzSyncService', 'tenantIsolation',
    'billingPolicyService', 'platformAdminPermissions', 'tenantPermissions', 'platformStaffService',
    'lifecycleCronService', 'runtimeIoService', 'tenantDocumentService', 'captchaService',
    'featureProvisioningService', 'industryTemplateService', 'industryExplorerService',
    'industryStarterCopyService', 'industryStarterCreateService', 'industryStarterSmService',
    'adminSimulationCopyService',
  ];
  for (const s of services) {
    require(`../services/${s}`);
  }
});

test('starterDocuments module loads', () => {
  const mod = require('../services/starterDocuments');
  assert.ok(mod.createAttachment);
  assert.ok(mod.LinuxManagedDocumentStorage);
});

test('starter document admin routes load', () => {
  const routes = require('../routes/starterDocumentAdminRoutes');
  assert.ok(routes);
  const worker = require('../services/starterDocuments/starterDocumentProcessingWorker');
  assert.ok(worker.startStarterDocumentProcessingWorker);
  const adminSrc = fs.readFileSync(path.join(__dirname, '../routes/adminRoutes.js'), 'utf8');
  assert.ok(adminSrc.includes("'/starter-use-cases/:templateId/documents'"));
  assert.ok(adminSrc.includes("'/starter-use-cases/:templateId/publication'"));
});

test('starter document public routes load (Phase E)', () => {
  const routes = require('../routes/starterDocumentPublicRoutes');
  assert.ok(routes);
  const flag = require('../services/starterDocuments/starterDocumentPublicFlag');
  assert.strictEqual(typeof flag.isStarterPublicPublishingEnabled, 'function');
});

test('all middleware modules load', () => {
  const auth = require('../middleware/subscriptionAuth');
  assert.ok(auth.requireAuth);
  assert.ok(auth.requirePlatformAdmin);
  assert.ok(auth.requireWriteAdmin);
  assert.ok(auth.requireBillingAdmin);
  assert.ok(auth.requireAccessAdmin);
  assert.ok(auth.requireTenantAdmin);
  require('../middleware/rateLimit');
});

test('enforcement modules load', () => {
  const sim = require('../enforcement/simulationLimits');
  assert.ok(sim.enforceSimulationCreate);
  assert.ok(sim.enforceSimulationRetrieval);
  assert.ok(sim.enforceSimulationDelete);
  assert.ok(sim.recordSimulationCreated);
  const feat = require('../enforcement/featureAccess');
  assert.ok(feat.requireFeatureAccess);
  assert.ok(feat.checkFeatureOrBlock);
  require('../enforcement/userLimits');
});

test('payment provider registry loads', () => {
  const registry = require('../payments/registry');
  assert.ok(registry.getProvider || registry.getPaymentProvider);
});

// Route coverage
console.log('\nRoute coverage:');
const routeFiles = {
  publicRoutes: ['POST /register', 'POST /registration-draft', 'GET /runtime-config', 'GET /verify-email', 'GET /plans', 'GET /invitation', 'POST /accept-invitation', 'GET /industry-templates', 'GET /industry-templates/source'],
  adminRoutes: [
    'GET /me', 'GET /tenants', 'POST /tenants/:tenantId/review', 'GET /plans', 'PUT /plans/:planId',
    'GET /access-mappings', 'POST /access-mappings/sync', 'POST /seed', 'GET /analytics', 'GET /upgrade-requests',
    'GET /platform-staff', 'POST /platform-staff/invite',
    'PATCH /tenants/:tenantId/users/:userId/status', 'PATCH /tenants/:tenantId/users/:userId/role',
    'POST /tenants/:tenantId/users/:userId/resend-invitation', 'POST /tenants/:tenantId/users/invite',
    'GET /industry-templates', 'GET /industry-templates/simulations', 'POST /industry-templates',
    'PATCH /industry-templates/:id', 'POST /industry-templates/:id/unmark', 'POST /industry-templates/:id/delete',
  ],
  tenantRoutes: [
    'GET /me', 'GET /context', 'POST /checkout', 'GET /users', 'POST /invite',
    'PATCH /users/:userId/status', 'PATCH /users/:userId/role', 'POST /users/:userId/resend-invitation',
    'GET /profile', 'PATCH /profile', 'GET /access-requests', 'POST /access-requests',
    'POST /access-requests/:requestId/review', 'PATCH /tenant-profile', 'POST /tenant-profile/logo',
    'GET /documents', 'POST /documents',
    'POST /upgrade-request', 'POST /enforcement/can-access', 'POST /enforcement/simulation-quota',
    'GET /industry-explorer', 'GET /industry-explorer/prefill', 'POST /industry-explorer/select', 'POST /industry-explorer/provision',
    'POST /industry-explorer/start-runtime',
    'POST /industry-explorer/copy-customize',
    'GET /industry-templates', 'GET /industry-templates/simulations', 'POST /industry-templates',
    'POST /industry-templates/:id/unmark', 'POST /industry-templates/:id/delete',
  ],
  configRoutes: ['GET /', 'POST /bulk/stripe', 'POST /bulk/smtp'],
  webhookRoutes: ['POST /stripe'],
};

for (const [file, endpoints] of Object.entries(routeFiles)) {
  test(`${file} defines expected endpoints`, () => {
    const src = fs.readFileSync(path.join(__dirname, `../routes/${file}.js`), 'utf8');
    for (const ep of endpoints) {
      const [method, route] = ep.split(' ');
      const pattern = `router.${method.toLowerCase()}('${route}'`;
      const altPattern = `router.${method.toLowerCase()}("/${route.slice(1)}"`;
      assert.ok(src.includes(pattern) || src.includes(altPattern), `Missing ${ep} in ${file}`);
    }
  });
}

// Client API coverage
console.log('\nClient API coverage:');
const clientApiPath = path.join(__dirname, '../../../client/src/api/subscriptionApi.ts');
test('subscriptionApi.ts exists and covers key endpoints', () => {
  assert.ok(fs.existsSync(clientApiPath), 'subscriptionApi.ts not found');
  const src = fs.readFileSync(clientApiPath, 'utf8');
  const required = [
    '/public/plans', '/public/register', '/public/verify-email', '/public/runtime-config',
    '/admin/me', '/admin/tenants', '/admin/plans', '/admin/seed', '/admin/analytics',
    '/admin/platform-staff',
    '/config/bulk/stripe', '/tenant/me', '/tenant/context', '/tenant/invite', '/tenant/checkout',
    '/tenant/profile', '/tenant/access-requests', '/tenant/tenant-profile/logo',
    '/upgrade-requests',
    '/public/industry-templates', '/public/industry-templates/source', '/admin/industry-templates',
    '/tenant/industry-explorer', '/tenant/industry-explorer/prefill', '/tenant/industry-explorer/provision',
    '/tenant/industry-explorer/start-runtime',
  ];
  for (const ep of required) {
    assert.ok(src.includes(ep), `Client API missing: ${ep}`);
  }
});

// Vue views exist
console.log('\nClient views:');
const views = [
  'PublicTenantRegistration.vue', 'VerifyEmail.vue', 'PlatformAdminSubscription.vue',
  'TenantDashboard.vue', 'TenantUserManagement.vue', 'TenantSubscriptionPlan.vue',
  'TenantAccessSummary.vue', 'AcceptInvitation.vue', 'IndustryExplorer.vue',
];
for (const v of views) {
  test(`${v} exists`, () => {
    const p = path.join(__dirname, `../../../client/src/views/subscription/${v}`);
    assert.ok(fs.existsSync(p), `${v} not found`);
  });
}

// Router paths
console.log('\nRouter paths:');
test('router defines all subscription paths', () => {
  const routerSrc = fs.readFileSync(path.join(__dirname, '../../../client/src/router/index.ts'), 'utf8');
  const paths = [
    '/subscription/register', '/subscription/verify-email', '/subscription/admin',
    '/subscription/dashboard', '/subscription/users', '/subscription/plan',
    '/subscription/access', '/subscription/accept-invitation', '/industry-explorer',
  ];
  for (const p of paths) {
    assert.ok(routerSrc.includes(p), `Router missing: ${p}`);
  }
});

// App.vue firstLogin redirect
console.log('\nOnboarding flow:');
test('App.vue redirects firstLogin to subscription register', () => {
  const appSrc = fs.readFileSync(path.join(__dirname, '../../../client/src/App.vue'), 'utf8');
  assert.ok(appSrc.includes('/subscription/register'), 'firstLogin should redirect to /subscription/register');
});

test('subscriptionGuard protects platform routes', () => {
  const guardSrc = fs.readFileSync(path.join(__dirname, '../../../client/src/guards/subscriptionGuard.ts'), 'utf8');
  assert.ok(guardSrc.includes('subscription'), 'subscriptionGuard should enforce subscription state');
  assert.ok(guardSrc.includes('/subscription/dashboard'));
});

// Main server enforcement wiring
console.log('\nServer enforcement wiring:');
test('index.js wires simulation + feature enforcement and dual API mount', () => {
  const idx = fs.readFileSync(path.join(__dirname, '../../index.js'), 'utf8');
  assert.ok(idx.includes('enforceSimulationCreate'));
  assert.ok(idx.includes('enforceSimulationRetrieval'));
  assert.ok(idx.includes('simulationDeleteAuth'));
  assert.ok(!idx.includes('enforceSimulationDelete(req.body'));
  assert.ok(idx.includes('registrationRateLimit'));
  assert.ok(idx.includes('requireFeatureAccess'));
  assert.ok(idx.includes('historical_data_upload'));
  assert.ok(idx.includes('private_cloud_tenancy'));
  assert.ok(idx.includes('oip_3d_visualization'));
  assert.ok(idx.includes('runtime_io_machine'));
  assert.ok(idx.includes('requireFeatureCompanyAccess'));
  assert.ok(idx.includes("app.get('/aas-gateway/health', requireAuth, requireFeatureCompanyAccess, requireBasyxVisual"));
  assert.ok(idx.includes("app.use('/api/subscription', subscriptionRouter)"));
  assert.ok(idx.includes("app.use('/subscription', subscriptionRouter)"));
  assert.ok(idx.includes("app.use('/api/public', starterDocumentPublicRoutes)"));
  // Phase G: dual mount so nginx /api strip still reaches public starter routes
  assert.ok(idx.includes("app.use('/public', starterDocumentPublicRoutes)"));
  assert.ok(idx.includes("app.use('/api/external/v1', externalV1Router)"));
  assert.ok(idx.includes("app.use('/external/v1', externalV1Router)"));
  assert.ok(idx.includes('mountSubscriptionApi'));
  assert.ok(idx.includes('webhookRoutes'));
  assert.ok(idx.includes('/aas-gateway/health'));
  assert.ok(idx.includes('gatewayProxy'));
});

test('subscription init starts lifecycle cron and background workers', () => {
  const src = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8');
  assert.ok(src.includes('startLifecycleCron'));
  assert.ok(src.includes('startGrafanaOutboxWorker'));
  assert.ok(src.includes('startStarterDocumentProcessingWorker'));
});

console.log(`\n=== ${passed} passed, ${failed} failed ===\n`);
process.exit(failed > 0 ? 1 : 0);

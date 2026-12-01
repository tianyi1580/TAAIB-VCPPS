/**
 * Partial-gaps flow verification (no DB).
 * Covers MFA invite, documents, Runtime I/O, historical upload scope,
 * private cloud / OIP middleware, Grafana worker, lifecycle cron,
 * export control, registration draft, downgrade feature keys,
 * user statuses, fraud auto-suspend, and admin analytics wiring.
 * Run: node subscription/tests/partialGapsFlowTests.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.MASTER_ENCRYPTION_KEY = 'test-master-key-for-unit-tests-32c';
process.env.SUBSCRIPTION_JWT_VERIFY = 'false';
process.env.SUBSCRIPTION_LEGACY_BYPASS = 'false';

const { KEYCLOAK_RESOURCES, USER_LIFECYCLE } = require('../config');
const { assessRisk } = require('../services/riskService');
const { PLANS } = require('../seed/seedPlans');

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

function read(rel) {
  return fs.readFileSync(path.join(__dirname, rel), 'utf8');
}

console.log('\n=== Partial Gaps Flow Tests ===\n');

console.log('1 — MFA invite persist + Keycloak enforce:');
test('TenantInvitation schema has mfaRequired + requiresTenantApproval', () => {
  const src = read('../models/TenantInvitation.js');
  assert.ok(src.includes('mfaRequired'));
  assert.ok(src.includes('requiresTenantApproval'));
});
test('invite route persists mfaRequired', () => {
  const src = read('../services/invitationService.js');
  assert.ok(src.includes('mfaRequired: !!fields.mfaRequired'));
});
test('accept-invitation sets CONFIGURE_TOTP when mfaRequired', () => {
  const src = read('../services/invitationService.js');
  assert.ok(src.includes("setRequiredActions"));
  assert.ok(src.includes("CONFIGURE_TOTP"));
  assert.ok(src.includes('inv.mfaRequired'));
});
test('accept-invitation is public and creates a password', () => {
  const route = read('../routes/publicRoutes.js');
  const svc = read('../services/invitationService.js');
  const paths = fs.readFileSync(path.join(__dirname, '../../../client/src/config/publicPaths.ts'), 'utf8');
  assert.ok(route.includes("router.post('/accept-invitation'"));
  assert.ok(!route.includes("router.post('/accept-invitation', requireAuth"));
  assert.ok(svc.includes('createUserWithPassword'));
  assert.ok(svc.includes('validatePassword'));
  assert.ok(paths.includes("'/subscription/accept-invitation'"));
  assert.ok(paths.includes('PUBLIC_NO_AUTH_PATHS'));
});
test('invite stores Invited member so Team Members shows them immediately', () => {
  const tenant = read('../routes/tenantRoutes.js');
  const svc = read('../services/invitationService.js');
  assert.ok(tenant.includes('createOrResendInvite'));
  assert.ok(svc.includes("USER_LIFECYCLE.INVITED"));
  assert.ok(svc.includes('createOrResendInvite'));
  assert.ok(svc.includes('resent'));
  assert.ok(svc.includes('already accepted the invitation'));
});
test('provisioning sets CONFIGURE_TOTP for primary MFA', () => {
  const src = read('../services/provisioningService.js');
  assert.ok(src.includes('primaryUser.mfaRequired'));
  assert.ok(src.includes('CONFIGURE_TOTP'));
});
test('keycloakAdminService exports setRequiredActions', () => {
  const { setRequiredActions } = require('../services/keycloakAdminService');
  assert.strictEqual(typeof setRequiredActions, 'function');
});

console.log('\n2 — Tenant documents upload/review:');
test('tenantDocumentService exports CRUD + review', () => {
  const svc = require('../services/tenantDocumentService');
  assert.strictEqual(typeof svc.createDocument, 'function');
  assert.strictEqual(typeof svc.listDocuments, 'function');
  assert.strictEqual(typeof svc.reviewDocument, 'function');
  assert.strictEqual(typeof svc.listPendingDocuments, 'function');
});
test('tenant document workflows trigger BaSyx sync', () => {
  const src = read('../services/tenantDocumentService.js');
  assert.ok(src.includes('syncGovernanceNonBlocking'));
  assert.ok(src.includes('tenant_document.uploaded'));
  assert.ok(src.includes('tenant_document.reviewed'));
});
test('tenant + admin document routes exist', () => {
  const tenant = read('../routes/tenantRoutes.js');
  const admin = read('../routes/adminRoutes.js');
  assert.ok(tenant.includes("router.get('/documents'"));
  assert.ok(tenant.includes("router.post('/documents'"));
  assert.ok(admin.includes('/tenants/:tenantId/documents'));
  assert.ok(admin.includes('/documents/:documentId/review'));
});
test('client API + dashboards wire document upload', () => {
  const api = read('../../../client/src/api/subscriptionApi.ts');
  const dash = read('../../../client/src/views/subscription/TenantDashboard.vue');
  const admin = read('../../../client/src/views/subscription/PlatformAdminSubscription.vue');
  assert.ok(api.includes('/tenant/documents'));
  assert.ok(api.includes('reviewTenantDocument'));
  assert.ok(dash.includes('uploadSupportingDoc'));
  assert.ok(admin.includes('Supporting documents'));
  assert.ok(admin.includes('reviewDocument'));
});

console.log('\n3 — Runtime I/O machine limit enforcement:');
test('runtimeIoService enforces connect limit from plan', () => {
  const src = read('../services/runtimeIoService.js');
  assert.ok(src.includes('connectRuntimeMachine'));
  assert.ok(src.includes('runtimeConnectedMachineCount'));
  assert.ok(src.includes('physicalMachineConnectivityLimit'));
  assert.ok(src.includes("=== 'one'"));
});
test('server mounts runtime-io connect/disconnect with middleware', () => {
  const idx = read('../../index.js');
  assert.ok(idx.includes("'/subscription-features/runtime-io/connect'"));
  assert.ok(idx.includes('requireRuntimeIoConnect'));
  assert.ok(idx.includes('requireFeatureCompanyAccess'));
  assert.ok(idx.includes('connectRuntimeMachine'));
});
test('Pilot plan has one-machine connectivity', () => {
  const pilot = PLANS.find((p) => p.planCode === 'pilot');
  assert.ok(pilot);
  assert.strictEqual(pilot.physicalMachineConnectivityLimit, 'one');
});

console.log('\n4 — Historical upload scope:');
test('uploaddocument uses scope upload not create', () => {
  const idx = read('../../index.js');
  assert.ok(idx.includes("featureKey: 'historical_data_upload'"));
  assert.ok(idx.includes("scope: 'upload'"));
  assert.ok(!idx.match(/historical_data_upload[\s\S]{0,80}scope:\s*'create'/));
});
test('historical upload increments usage and syncs governance', () => {
  const idx = read('../../index.js');
  const entitlement = read('../services/entitlementService.js');
  assert.ok(idx.includes('incrementHistoricalUploadUsage'));
  assert.ok(entitlement.includes('historicalUploadsCount'));
  assert.ok(entitlement.includes('usage.historical_upload'));
});

console.log('\n5 — Private cloud + OIP route middleware:');
test('private cloud and OIP status/session routes gated', () => {
  const idx = read('../../index.js');
  assert.ok(idx.includes('requireAuth'));
  assert.ok(idx.includes('requireFeatureCompanyAccess'));
  assert.ok(idx.includes('requirePrivateCloud'));
  assert.ok(idx.includes('requireOip3d'));
  assert.ok(idx.includes('requireOip3dExecute'));
  assert.ok(idx.includes("'/subscription-features/private-cloud/status'"));
  assert.ok(idx.includes("'/subscription-features/oip3d/status'"));
  assert.ok(idx.includes("'/subscription-features/oip3d/session'"));
});
test('getsimulation now uses the same view middleware chain', () => {
  const idx = read('../../index.js');
  const users = read('../../users/users.js');
  // Read/list APIs use soft company bind (auth + company resolve) to avoid entitlement CastError 500s
  assert.ok(idx.includes("app.post('/getsimulation', requireAuth, attachCompanyForSimRead"));
  assert.ok(idx.includes("app.post('/getsimulations-paged', requireAuth, attachCompanyForSimRead"));
  assert.ok(users.includes('resolveScopedUserId'));
  assert.ok(users.includes('companyID is required'));
  assert.ok(users.includes('simulationSMID: smid'));
});
test('legacy saveuser path is authenticated and registration sends bearer token', () => {
  const idx = read('../../index.js');
  const users = read('../../users/users.js');
  const registration = read('../../../client/src/views/Registration.vue');
  assert.ok(idx.includes("app.post('/saveuser', registrationRateLimit, requireAuth"));
  assert.ok(users.includes('auth.userId !== providedUserId'));
  assert.ok(users.includes('Authenticated user context required'));
  assert.ok(registration.includes('Authorization: `Bearer ${keycloak.token}`'));
});

console.log('\n6 — Grafana worker / team / folder / suspend:');
test('grafanaService exports worker + suspend + batch', () => {
  const g = require('../services/grafanaService');
  assert.strictEqual(typeof g.startGrafanaOutboxWorker, 'function');
  assert.strictEqual(typeof g.processGrafanaOutboxBatch, 'function');
  assert.strictEqual(typeof g.suspendTenantGrafanaAccess, 'function');
  assert.strictEqual(typeof g.createTenantOrg, 'function');
  assert.strictEqual(typeof g.ensureTenantServiceAccount, 'function');
});
test('grafana worker creates team + folder/dashboard mapping', () => {
  const src = read('../services/grafanaService.js');
  assert.ok(src.includes('ensureTenantTeam'));
  assert.ok(src.includes('ensureTenantFolderAndDashboard'));
  assert.ok(src.includes('grafanaFolderUid'));
  assert.ok(src.includes('grafanaDashboardUid'));
  assert.ok(src.includes('setGrafanaUserCurrentOrg'));
  assert.ok(src.includes('/using/'));
  assert.ok(src.includes('suspendTenantGrafanaAccess'));
});
test('grafana worker creates org-scoped service account and stores encrypted token ref', () => {
  const src = read('../services/grafanaService.js');
  const model = read('../models/GrafanaTenantProvisioning.js');
  assert.ok(src.includes('taaib-provisioner-'));
  assert.ok(src.includes('grafana_sa_token_'));
  assert.ok(src.includes('api/serviceaccounts'));
  assert.ok(src.includes('ensureTenantServiceAccount'));
  assert.ok(model.includes('grafanaServiceAccountId'));
  assert.ok(model.includes('grafanaServiceAccountName'));
});
test('grafana worker provisions per-tenant Influx datasource', () => {
  const g = require('../services/grafanaService');
  const src = read('../services/grafanaService.js');
  const model = read('../models/GrafanaTenantProvisioning.js');
  assert.strictEqual(typeof g.ensureTenantInfluxDataSource, 'function');
  assert.ok(src.includes('ensureTenantInfluxDataSource'));
  assert.ok(src.includes('taaib_influx_'));
  assert.ok(src.includes('influx_read_token_'));
  assert.ok(src.includes('/api/datasources'));
  assert.ok(model.includes('grafanaInfluxDatasourceUid'));
});
test('Phase 4 Overview dashboard has vCPPS selectors and template version upgrades', () => {
  const tmpl = require('../services/grafanaDashboardTemplate');
  const src = read('../services/grafanaService.js');
  assert.strictEqual(tmpl.DASHBOARD_TEMPLATE_VERSION, 6);
  const dash = tmpl.buildTenantOverviewDashboard({ title: 'test name Overview', datasourceUid: 'taaib_influx_6a843066' });
  const varNames = dash.templating.list.map((v) => v.name);
  assert.deepStrictEqual(varNames, ['vcpps', 'pa', 'sensor', 'actuator']);
  assert.ok(dash.templating.list[0].query.includes('vcppsId'));
  assert.ok(dash.panels.some((p) => p.title === 'Sensors' && p.targets[0].query.includes('$vcpps')));
  assert.ok(dash.panels.some((p) => p.title === 'Actuators'));
  const ts = tmpl.buildTenantOverviewDashboard({
    title: 'test name Overview',
    datasourceUid: 'taaib_influx_6a843066',
    timescaleDatasourceUid: 'taaib_ts_6a843066',
    timescaleSchema: 'taaib_tenant_6a843066',
  });
  assert.strictEqual(ts.panels.length, 2);
  assert.ok(ts.panels.every((p) => p.datasource.type === 'postgres' && p.datasource.uid === 'taaib_ts_6a843066'));
  assert.ok(ts.panels.some((p) => p.title === 'Sensors' && p.targets[0].rawSql.includes('taaib_tenant_6a843066.sensor_telemetry')));
  assert.ok(ts.panels.every((p) => !p.targets[0].rawSql.includes("'%'")));
  assert.ok(ts.panels[0].targets[0].rawSql.includes("'__all__'"));
  assert.ok(ts.panels.some((p) => p.title === 'Actuators' && p.targets[0].rawSql.includes("signal_type = 'actuator'")));
  assert.ok(ts.templating.list.every((v) => v.datasource.type === 'postgres'));
  assert.ok(ts.description.includes('taaib_tenant_6a843066'));
  assert.ok(src.includes('dashboardTemplateVersion'));
  assert.ok(src.includes('DASHBOARD_TEMPLATE_VERSION'));
  assert.ok(src.includes('buildTenantOverviewDashboard'));
});
test('Timescale Grafana login is a per-tenant read role, not the admin user', () => {
  const ts = require('../services/timescaleTenantService');
  const src = read('../services/grafanaService.js');
  const sameSecond = '6aa3d233a8f78668f024ab55';
  const alsoSameSecond = '6aa3d233ffffffffffffff';
  const nextSecond = '6aa3d2340000000000000001';
  assert.strictEqual(ts.timescaleRoleName(sameSecond), 'taaib_ro_6aa3d233');
  assert.strictEqual(ts.tenantPrefixBounds(sameSecond).seconds, ts.tenantPrefixBounds(alsoSameSecond).seconds);
  assert.notStrictEqual(ts.tenantPrefixBounds(sameSecond).seconds, ts.tenantPrefixBounds(nextSecond).seconds);
  assert.strictEqual(ts.TIMESCALE_DS_CONFIG_VERSION, 7);
  assert.strictEqual(typeof ts.verifyTenantTimescaleAccess, 'function');
  assert.ok(src.includes('schemaResult.readRole'));
  assert.ok(src.includes('schemaResult.readPassword'));
  assert.ok(read('../services/timescaleTenantService.js').includes('NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT'));
  assert.ok(read('../services/timescaleTenantService.js').includes('tenant_id_prefix_collision'));
  assert.strictEqual(ts.assertConsoleSelect('SELECT 1').ok, true);
  assert.strictEqual(ts.assertConsoleSelect('DELETE FROM sensor_telemetry').ok, false);
  assert.strictEqual(ts.assertConsoleSchema('SELECT * FROM sensor_telemetry', 'taaib_tenant_aaaaaaaa').ok, true);
  assert.strictEqual(ts.assertConsoleSchema('SELECT * FROM taaib_tenant_bbbbbbbb.sensor_telemetry', 'taaib_tenant_aaaaaaaa').ok, false);
  assert.strictEqual(ts.assertConsoleSchema('SELECT * FROM public.sensor_telemetry', 'taaib_tenant_aaaaaaaa').ok, false);
  assert.ok(read('../routes/tenantRoutes.js').includes("router.get('/telemetry-console'"));
  assert.ok(read('../routes/tenantRoutes.js').includes('TELEMETRY_CONSOLE_MIN_LEVEL = 3'));
});
test('Phase 5 maps tenant roles to Grafana admin/editor/viewer and reconciles all active users', () => {
  const mapping = require('../services/grafanaRoleMapping');
  const g = require('../services/grafanaService');
  const kc = read('../services/keycloakAdminService.js');
  const tenantSvc = read('../services/tenantService.js');
  const invitationSvc = read('../services/invitationService.js');
  const src = read('../services/grafanaService.js');
  assert.strictEqual(typeof mapping.mapTenantRoleToGrafanaAccess, 'function');
  assert.strictEqual(mapping.mapTenantRoleToGrafanaAccess('dashboard_viewer').orgRole, 'Viewer');
  assert.strictEqual(mapping.mapTenantRoleToGrafanaAccess('simulation_admin').orgRole, 'Editor');
  assert.strictEqual(typeof g.syncTenantUserGrafanaAccess, 'function');
  assert.strictEqual(typeof g.revokeTenantUserGrafanaAccess, 'function');
  assert.ok(src.includes('reconcileTenantUserMembership'));
  assert.ok(src.includes('tenantUserEligibleForGrafana'));
  assert.ok(kc.includes('syncTenantGrafanaIdentity'));
  assert.ok(kc.includes('removeUserFromTenantGrafanaGroups'));
  assert.ok(tenantSvc.includes('syncTenantUserGrafanaAccessNonBlocking'));
  assert.ok(invitationSvc.includes("reason: 'invitation_accepted'"));
});
test('initSubscriptionModule starts grafana worker', () => {
  const src = read('../index.js');
  assert.ok(src.includes('startGrafanaOutboxWorker'));
});
test('suspendTenant revokes runtime access (Grafana + pause sims)', () => {
  const src = read('../services/tenantService.js');
  assert.ok(src.includes('revokeTenantRuntimeAccess'));
});
test('lifecycle cron + expire revoke runtime access', () => {
  const cron = read('../services/lifecycleCronService.js');
  const tenant = read('../services/tenantService.js');
  assert.ok(cron.includes('revokeTenantRuntimeAccess'));
  assert.ok(tenant.includes('revokeTenantRuntimeAccess'));
  assert.ok(read('../services/tenantAccessRevocationService.js').includes('pauseTenantSimulations'));
  assert.ok(read('../routes/edgeAccessRoutes.js').includes('edge-access'));
});
test('deleteTenant also removes Grafana, Node-RED simulations, Influx, and Timescale', () => {
  const src = read('../services/tenantService.js');
  assert.ok(src.includes('deleteTenantGrafanaOrg'));
  assert.ok(src.includes('deleteTenantInfluxDatabase'));
  assert.ok(src.includes('dropTenantTimescale'));
  assert.ok(src.includes('deleteSimulation'));
  assert.ok(read('../services/grafanaService.js').includes('refuse_main_org'));
  assert.ok(read('../services/timescaleTenantService.js').includes('DROP SCHEMA IF EXISTS %I CASCADE'));
});
test('feature provisioning service covers OIP, Runtime I/O, BaSyx, and InfluxDB', () => {
  const svc = require('../services/featureProvisioningService');
  const src = read('../services/featureProvisioningService.js');
  const tenantSvc = read('../services/tenantService.js');
  assert.strictEqual(typeof svc.provisionTenantFeatureSystems, 'function');
  assert.strictEqual(typeof svc.setTenantFeatureSystemsStatus, 'function');
  assert.ok(src.includes('oip_3d_visualization'));
  assert.ok(src.includes('runtime_io_machine'));
  assert.ok(src.includes('basyx_visual_access'));
  assert.ok(src.includes('influxdb_visual_access'));
  assert.ok(tenantSvc.includes('featureProvisioning'));
});

console.log('\n7 — Grace / trial / fraud lifecycle cron:');
test('lifecycleCronService exports maintenance + start', () => {
  const cron = require('../services/lifecycleCronService');
  assert.strictEqual(typeof cron.runLifecycleMaintenance, 'function');
  assert.strictEqual(typeof cron.startLifecycleCron, 'function');
});
test('cron covers payment grace, trial expiry, fraud suspend', () => {
  const src = read('../services/lifecycleCronService.js');
  assert.ok(src.includes('checkFailedPaymentAccess'));
  assert.ok(src.includes('checkTrialBillingStatus'));
  assert.ok(src.includes("fraudFlag: { $in: ['high', 'manual_review'] }"));
  assert.ok(src.includes('suspendTenant'));
});
test('init starts lifecycle cron', () => {
  assert.ok(read('../index.js').includes('startLifecycleCron'));
});

console.log('\n8 — Export control required:');
test('register rejects missing exportControlConfirmed', () => {
  const src = read('../routes/publicRoutes.js');
  assert.ok(src.includes('exportControlConfirmed !== true'));
});
test('registration UI requires export control', () => {
  const src = read('../../../client/src/views/subscription/PublicTenantRegistration.vue');
  assert.ok(src.includes('exportControlConfirmed'));
  assert.ok(src.includes('Export control confirmation is required'));
});
test('risk: exportControlConfirmed false raises medium+', () => {
  const { fraudFlag } = assessRisk({
    primaryContactEmail: 'cto@corp.com',
    legalName: 'Acme Corp',
    authorizedRepresentativeConfirmed: true,
    exportControlConfirmed: false,
  });
  assert.ok(['medium', 'high', 'manual_review'].includes(fraudFlag));
});

console.log('\n9 — Registration completeness (tax, MFA, draft):');
test('registration-draft route + saveRegistrationDraft exist', () => {
  assert.ok(read('../routes/publicRoutes.js').includes("'/registration-draft'"));
  assert.strictEqual(typeof require('../services/tenantService').saveRegistrationDraft, 'function');
});
test('registration form has taxId + MFA enrollment note + server draft', () => {
  const src = read('../../../client/src/views/subscription/PublicTenantRegistration.vue');
  assert.ok(src.includes('taxId'));
  assert.ok(src.includes('mfaEnrolled'));
  assert.ok(src.includes('saveRegistrationDraft'));
});

console.log('\n10 — Downgrade checks (sims, OIP, machines, custom setup):');
test('preCheckDowngrade uses KEYCLOAK resource names', () => {
  const src = read('../services/upgradeService.js');
  assert.ok(src.includes('KEYCLOAK_RESOURCES'));
  assert.ok(src.includes('HISTORICAL_DATA_UPLOAD'));
  assert.ok(src.includes('OIP_3D_VISUALIZATION'));
  assert.ok(src.includes('RUNTIME_IO_MACHINE'));
  assert.ok(src.includes('PRIVATE_CLOUD_TENANCY'));
  assert.ok(src.includes('customSetupIncluded'));
  assert.ok(src.includes('simulationsCreatedThisPeriod'));
  assert.ok(src.includes('runtimeConnectedMachineCount'));
});
test('KEYCLOAK OIP resource is module-suffixed (matches plan allowedFeatures)', () => {
  assert.strictEqual(KEYCLOAK_RESOURCES.OIP_3D_VISUALIZATION, 'oip_3d_visualization_module');
  assert.strictEqual(KEYCLOAK_RESOURCES.RUNTIME_IO_MACHINE, 'runtime_io_machine_module');
  const fsd = PLANS.find((p) => p.planCode === 'full_scale' || p.planCode === 'fsd');
  const pilot = PLANS.find((p) => p.planCode === 'pilot');
  assert.ok(pilot?.allowedFeatures?.includes(KEYCLOAK_RESOURCES.HISTORICAL_DATA_UPLOAD)
    || pilot?.allowedFeatures?.includes('historical_data_upload'));
});

console.log('\n11 — User statuses PendingTenantApproval / Locked / Deactivated:');
test('USER_LIFECYCLE defines all required statuses', () => {
  assert.strictEqual(USER_LIFECYCLE.PENDING_TENANT_APPROVAL, 'PendingTenantApproval');
  assert.strictEqual(USER_LIFECYCLE.LOCKED, 'Locked');
  assert.strictEqual(USER_LIFECYCLE.DEACTIVATED, 'Deactivated');
});
test('accept-invitation assigns PendingTenantApproval by default', () => {
  const src = read('../services/invitationService.js');
  assert.ok(src.includes('USER_LIFECYCLE.PENDING_TENANT_APPROVAL'));
  assert.ok(src.includes('requiresTenantApproval'));
});
test('updateTenantUserStatus allows Active/Suspended/Deactivated/Locked/PendingTenantApproval', () => {
  const src = read('../services/tenantService.js');
  assert.ok(src.includes('updateTenantUserStatus'));
  assert.ok(src.includes('USER_LIFECYCLE.LOCKED'));
  assert.ok(src.includes('USER_LIFECYCLE.DEACTIVATED'));
  assert.ok(src.includes('USER_LIFECYCLE.PENDING_TENANT_APPROVAL'));
  assert.ok(src.includes('tenant_user.status_changed'));
  assert.ok(src.includes('syncGovernanceNonBlocking'));
});
test('User Management UI exposes Approve / Lock / Deactivate', () => {
  const src = read('../../../client/src/views/subscription/TenantUserManagement.vue');
  assert.ok(src.includes("setUserStatus(u._id, 'Active')"));
  assert.ok(src.includes("setUserStatus(u._id, 'Locked')"));
  assert.ok(src.includes("setUserStatus(u._id, 'Deactivated')"));
  assert.ok(src.includes('PendingTenantApproval'));
  assert.ok(src.includes('requiresTenantApproval'));
});
test('only Active membership loads for tenant admin APIs', () => {
  const src = read('../middleware/subscriptionAuth.js');
  assert.ok(src.includes("status: 'Active'"));
});

console.log('\n12 — Fraud auto-suspend:');
test('high fraud sets shouldAutoSuspend', () => {
  const r = assessRisk({
    primaryContactEmail: 'a@gmail.com',
    legalName: 'AB',
    authorizedRepresentativeConfirmed: false,
    exportControlConfirmed: false,
  });
  assert.ok(['high', 'manual_review'].includes(r.fraudFlag));
  if (r.fraudFlag === 'high') assert.strictEqual(r.shouldAutoSuspend, true);
});
test('tenant review auto-suspends Active on high/manual_review fraud', () => {
  const src = read('../services/tenantService.js');
  assert.ok(src.includes("['high', 'manual_review'].includes(tenant.fraudFlag)"));
  assert.ok(src.includes('suspendTenant'));
});

console.log('\n13 — Admin analytics detail lists:');
test('analyticsService returns failed payments, renewals, pending docs', () => {
  const src = read('../services/analyticsService.js');
  assert.ok(src.includes('failedPaymentEvents'));
  assert.ok(src.includes('upcomingRenewalList'));
  assert.ok(src.includes('pendingDocuments'));
});
test('admin dashboard renders actionable lists', () => {
  const src = read('../../../client/src/views/subscription/PlatformAdminSubscription.vue');
  assert.ok(src.includes('failedPaymentEvents'));
  assert.ok(src.includes('upcomingRenewalList'));
  assert.ok(src.includes('pendingDocuments'));
});

console.log('\n14 — Module load / export sanity:');
test('all new partial-gap services load without throw', () => {
  require('../services/lifecycleCronService');
  require('../services/runtimeIoService');
  require('../services/tenantDocumentService');
  require('../services/grafanaService');
  require('../services/upgradeService');
  require('../index');
});

console.log('\n15 — Remaining missing workflow closure:');
test('tenant routes expose resend invite, role change, profile, access request, and tenant profile endpoints', () => {
  const src = read('../routes/tenantRoutes.js');
  assert.ok(src.includes("/users/:userId/role"));
  assert.ok(src.includes("/users/:userId/resend-invitation"));
  assert.ok(src.includes("router.get('/profile'"));
  assert.ok(src.includes("router.patch('/profile'"));
  assert.ok(src.includes("router.get('/access-requests'"));
  assert.ok(src.includes("router.post('/access-requests'"));
  assert.ok(src.includes("router.patch('/tenant-profile'"));
  assert.ok(src.includes("router.post('/tenant-profile/logo'"));
});
test('tenant service exports resend invite, role change, profile edit, access request, and logo upload', () => {
  const svc = require('../services/tenantService');
  assert.strictEqual(typeof svc.changeTenantUserRole, 'function');
  assert.strictEqual(typeof svc.resendTenantInvitation, 'function');
  assert.strictEqual(typeof svc.updateTenantUserProfile, 'function');
  assert.strictEqual(typeof svc.createTenantAccessRequest, 'function');
  assert.strictEqual(typeof svc.reviewTenantAccessRequest, 'function');
  assert.strictEqual(typeof svc.updateTenantProfile, 'function');
  assert.strictEqual(typeof svc.uploadTenantLogo, 'function');
});
test('governance submodel includes tenant users and access requests', () => {
  const src = read('../services/basyxSyncService.js');
  assert.ok(src.includes('TenantUserState'));
  assert.ok(src.includes('AccessRequestHistory'));
  assert.ok(src.includes('FeatureProvisioningState'));
  assert.ok(src.includes('SubscriptionTenantUser'));
  assert.ok(src.includes('TenantAccessRequest'));
});
test('tenant service mutating workflows trigger governance sync', () => {
  const src = read('../services/tenantService.js');
  assert.ok(src.includes('tenant_user.role_changed'));
  assert.ok(src.includes('tenant_user.invitation_resent'));
  assert.ok(src.includes('tenant_user.profile_updated'));
  assert.ok(src.includes('tenant_user.access_request_created'));
  assert.ok(src.includes('tenant.profile_updated'));
  assert.ok(src.includes('tenant.logo_uploaded'));
  assert.ok(src.includes('syncGovernanceNonBlocking'));
});
test('tenant user UI wires role changes, resend invite, self profile, and access requests', () => {
  const src = read('../../../client/src/views/subscription/TenantUserManagement.vue');
  assert.ok(src.includes('saveRole('));
  assert.ok(src.includes('resendInvitation('));
  assert.ok(src.includes('saveProfile('));
  assert.ok(src.includes('requestAdditionalAccess('));
  assert.ok(src.includes('reviewAccessRequest('));
});

console.log('\n16 — Tenant profile and logo:');
test('tenant schema stores logo metadata', () => {
  const src = read('../models/SubscriptionTenant.js');
  assert.ok(src.includes('companyLogoStorageReference'));
  assert.ok(src.includes('companyLogoFileName'));
});
test('tenant dashboard wires tenant profile save and logo upload', () => {
  const src = read('../../../client/src/views/subscription/TenantDashboard.vue');
  assert.ok(src.includes('saveTenantProfile('));
  assert.ok(src.includes('uploadCompanyLogo('));
  assert.ok(src.includes('Tax / VAT / GST ID'));
  assert.ok(src.includes('Provisioned feature systems'));
});

console.log('\n17 — CAPTCHA on registration:');
test('public routes expose runtime config and CAPTCHA verification', () => {
  const src = read('../routes/publicRoutes.js');
  assert.ok(src.includes("router.get('/runtime-config'"));
  assert.ok(src.includes('verifyTurnstileToken'));
  assert.ok(src.includes('turnstileToken'));
});
test('captcha service exports site key and verification helpers', () => {
  const svc = require('../services/captchaService');
  assert.strictEqual(typeof svc.getTurnstileSiteKey, 'function');
  assert.strictEqual(typeof svc.verifyTurnstileToken, 'function');
});
test('registration UI wires Turnstile', () => {
  const src = read('../../../client/src/views/subscription/PublicTenantRegistration.vue');
  assert.ok(src.includes('turnstileSiteKey'));
  assert.ok(src.includes('getRuntimeConfig'));
  assert.ok(src.includes('turnstile-container'));
});

console.log('\n18 — Dispute and cancel lifecycle:');
test('stripe provider handles disputes and cancellation lifecycle', () => {
  const src = read('../payments/stripe/StripePaymentProvider.js');
  assert.ok(src.includes('customer.subscription.created'));
  assert.ok(src.includes('charge.dispute.created'));
  assert.ok(src.includes('charge.dispute.funds_withdrawn'));
  assert.ok(src.includes('applyChargeDisputePolicy'));
  assert.ok(src.includes('cancelTenant'));
});
test('billing policy service exports dispute handling', () => {
  const svc = require('../services/billingPolicyService');
  assert.strictEqual(typeof svc.applyChargeDisputePolicy, 'function');
});
test('lifecycle cron now covers end-of-term expiry/cancel transitions', () => {
  const src = read('../services/lifecycleCronService.js');
  assert.ok(src.includes('termExpired'));
  assert.ok(src.includes('cancel_scheduled'));
  assert.ok(src.includes('Auto-expired after subscription term ended'));
});
test('usage, billing, and lifecycle paths sync governance', () => {
  const runtime = read('../services/runtimeIoService.js');
  const entitlement = read('../services/entitlementService.js');
  const billing = read('../services/billingPolicyService.js');
  const cron = read('../services/lifecycleCronService.js');
  assert.ok(runtime.includes('usage.runtime_machine_connected'));
  assert.ok(runtime.includes('usage.runtime_machine_disconnected'));
  assert.ok(runtime.includes('usage.oip3d_session'));
  assert.ok(entitlement.includes('usage.simulation_created'));
  assert.ok(billing.includes('tenant.payment_failed_grace'));
  assert.ok(billing.includes('tenant.payment_failed_suspend'));
  assert.ok(billing.includes('tenant.payment_dispute.'));
  assert.ok(cron.includes('tenant.auto_suspend_payment_grace'));
  assert.ok(cron.includes('tenant.auto_term_transition'));
  assert.ok(cron.includes('tenant.auto_expire_trial'));
});
test('tenant lifecycle transitions update feature-system provisioning state', () => {
  const tenantService = read('../services/tenantService.js');
  const provisioning = read('../services/provisioningService.js');
  assert.ok(tenantService.includes('setTenantFeatureSystemsStatus'));
  assert.ok(tenantService.includes('provisionTenantFeatureSystems'));
  assert.ok(provisioning.includes('provisionTenantFeatureSystems'));
});

console.log('\n19 — Platform admin tenant-user override:');
test('admin routes expose tenant-user override endpoints', () => {
  const src = read('../routes/adminRoutes.js');
  assert.ok(src.includes('/tenants/:tenantId/users/:userId/status'));
  assert.ok(src.includes('/tenants/:tenantId/users/:userId/role'));
  assert.ok(src.includes('/tenants/:tenantId/users/:userId/resend-invitation'));
  assert.ok(src.includes('/tenants/:tenantId/users/invite'));
});
test('platform admin UI exposes tenant-user override actions', () => {
  const src = read('../../../client/src/views/subscription/PlatformAdminSubscription.vue');
  assert.ok(src.includes('adminSetTenantUserStatus('));
  assert.ok(src.includes('adminSaveTenantUserRole('));
  assert.ok(src.includes('adminResendTenantInvitation('));
  assert.ok(src.includes('adminInviteTenantUser('));
  assert.ok(src.includes('Feature-system provisioning'));
});

console.log('\n20 — Consultation hours workflow:');
test('consultationHoursService exports summary + recordUsage', () => {
  const svc = require('../services/consultationHoursService');
  assert.strictEqual(typeof svc.getSummary, 'function');
  assert.strictEqual(typeof svc.recordUsage, 'function');
  assert.strictEqual(typeof svc.buildSummaryForTenant, 'function');
});
test('consultation hour entry model + tenant subscription field exist', () => {
  const model = read('../models/ConsultationHourEntry.js');
  const sub = read('../models/TenantSubscription.js');
  assert.ok(model.includes('consumption'));
  assert.ok(model.includes('adjustment'));
  assert.ok(sub.includes('consultationHoursUsed'));
});
test('admin + tenant consultation-hours routes exist', () => {
  const admin = read('../routes/adminRoutes.js');
  const tenant = read('../routes/tenantRoutes.js');
  assert.ok(admin.includes('/tenants/:tenantId/consultation-hours'));
  assert.ok(admin.includes('/consultation-hours/record'));
  assert.ok(tenant.includes("router.get('/consultation-hours'"));
  assert.ok(tenant.includes("router.post('/consultation-hours/record'"));
});
test('tenant context + BaSyx sync include consultation hours', () => {
  const tenantSvc = read('../services/tenantService.js');
  const basyx = read('../services/basyxSyncService.js');
  const svc = read('../services/consultationHoursService.js');
  assert.ok(tenantSvc.includes('consultationHours'));
  assert.ok(basyx.includes('ConsultationHoursUsed'));
  assert.ok(svc.includes('consultation_hours.updated'));
  assert.ok(svc.includes('consultation_hours.consumed'));
});
test('client API + plan/admin UI wire consultation hours', () => {
  const api = read('../../../client/src/api/subscriptionApi.ts');
  const plan = read('../../../client/src/views/subscription/TenantSubscriptionPlan.vue');
  const admin = read('../../../client/src/views/subscription/PlatformAdminSubscription.vue');
  assert.ok(api.includes('getConsultationHours'));
  assert.ok(api.includes('recordTenantConsultationHours'));
  assert.ok(plan.includes('Consultation hours'));
  assert.ok(admin.includes('adminRecordConsultationHours'));
});

console.log('\n21 — Legacy user subscription bypass:');
test('legacyAccessService exports list/grant/activate helpers', () => {
  const svc = require('../services/legacyAccessService');
  assert.strictEqual(typeof svc.listLegacyUsers, 'function');
  assert.strictEqual(typeof svc.grantBypass, 'function');
  assert.strictEqual(typeof svc.activateInternalTenantForCompany, 'function');
  assert.strictEqual(typeof svc.hasAccessExemption, 'function');
});
test('admin routes expose legacy-users endpoints', () => {
  const src = read('../routes/adminRoutes.js');
  assert.ok(src.includes('/legacy-users'));
  assert.ok(src.includes('/legacy-users/grant-bypass'));
  assert.ok(src.includes('/legacy-users/activate-internal-tenant'));
});
test('entitlement + isolation honor access exemptions', () => {
  const entitlement = read('../services/entitlementService.js');
  const isolation = read('../services/tenantIsolation.js');
  assert.ok(entitlement.includes('hasAccessExemption'));
  assert.ok(entitlement.includes('subscription_bypass_'));
  assert.ok(isolation.includes('legacyBypass'));
});
test('keycloakAdminService exports searchKeycloakUsers for legacy admin list', () => {
  const { searchKeycloakUsers } = require('../services/keycloakAdminService');
  assert.strictEqual(typeof searchKeycloakUsers, 'function');
});
test('platform admin UI wires Legacy Users tab', () => {
  const api = read('../../../client/src/api/subscriptionApi.ts');
  const admin = read('../../../client/src/views/subscription/PlatformAdminSubscription.vue');
  assert.ok(api.includes('listLegacyUsers'));
  assert.ok(api.includes('grantLegacyBypass'));
  assert.ok(admin.includes("legacy_users"));
  assert.ok(admin.includes('grantCompanyBypass'));
  assert.ok(admin.includes('activateInternalTenant'));
});

console.log('\n22 — SMTP Gmail dev / Brevo production toggle:');
test('config keys include smtp_environment', () => {
  const { CONFIG_KEYS } = require('../config');
  assert.strictEqual(CONFIG_KEYS.SMTP_ENVIRONMENT, 'smtp_environment');
});
test('config routes persist and validate SMTP environment', () => {
  const src = read('../routes/configRoutes.js');
  assert.ok(src.includes('SMTP_ENVIRONMENT'));
  assert.ok(src.includes('validateSmtpSavePayload'));
  assert.ok(src.includes('smtpConfigService'));
});
test('platform admin SMTP panel wires environment mode toggle', () => {
  const admin = read('../../../client/src/views/subscription/PlatformAdminSubscription.vue');
  assert.ok(admin.includes('smtpEnvironment'));
  assert.ok(admin.includes('Development (Gmail)'));
  assert.ok(admin.includes('Production (Brevo)'));
  assert.ok(admin.includes('smtp-relay.brevo.com'));
  assert.ok(admin.includes('Brevo SMTP Key'));
  assert.ok(admin.includes('clearSmtpCredentials'));
});
test('emailService uses STARTTLS-compatible transport', () => {
  const src = read('../services/emailService.js');
  assert.ok(src.includes('buildNodemailerTransportOptions'));
  assert.ok(src.includes('smtpConfigService'));
});
test('smtpConfigService presets match Gmail and Brevo defaults', () => {
  const { getSmtpPreset } = require('../services/smtpConfigService');
  assert.strictEqual(getSmtpPreset('development').host, 'smtp.gmail.com');
  assert.strictEqual(getSmtpPreset('production').host, 'smtp-relay.brevo.com');
});

console.log(`\n=== ${passed} passed, ${failed} failed ===\n`);
process.exit(failed > 0 ? 1 : 0);

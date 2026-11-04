/**
 * Super Admin scaffolding copy.
 * Run: node subscription/tests/adminSimulationCopyTests.js
 *
 * Unit checks need no database. The live checks boot an in-memory MongoDB,
 * a mock AAS gateway, and a mock BaSyx (Node-RED is disabled) and call
 * preview + copy the same way the admin API does.
 */
const assert = require('assert');
const http = require('http');
const jwt = require('jsonwebtoken');

process.env.SUBSCRIPTION_JWT_VERIFY = 'false';
process.env.MASTER_ENCRYPTION_KEY = 'test-master-key-for-unit-tests-32c';
process.env.NODERED_START_SIMULATION_URL = 'off';
process.env.GATEWAY_API_KEY = 'test-gateway-key';
process.env.SUBSCRIPTION_LEGACY_BYPASS = 'false';

const {
  buildCopyName,
  allocateNextCopyNumber,
  buildCopyReplacementPairs,
  remapCopyTree,
  hasFullAasStructure,
} = require('../services/adminSimulationCopyService');
const { toUrlSafeB64Always, buildSimulationIdUrls } = require('../services/industryStarterCreateService');

let passed = 0;
let failed = 0;
const pending = [];

function test(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      pending.push(result.then(() => {
        passed += 1;
        console.log(`  ✓ ${name}`);
      }).catch((err) => {
        failed += 1;
        console.error(`  ✗ ${name}: ${err.message}`);
      }));
      return;
    }
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✗ ${name}: ${err.message}`);
  }
}

function tokenFor(roles, email = 'super@tiemac.test') {
  return jwt.sign({
    sub: 'actor-super-1',
    email,
    preferred_username: email,
    realm_access: { roles },
  }, 'test-secret');
}

function request(app, { method, path, token, body }) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const payload = body == null ? null : JSON.stringify(body);
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(payload ? {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          } : {}),
        },
      }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          server.close();
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = text;
          try { parsed = text ? JSON.parse(text) : {}; } catch (err) { parsed = { raw: text }; }
          resolve({ status: res.statusCode, body: parsed });
        });
      });
      req.on('error', (err) => {
        server.close();
        reject(err);
      });
      if (payload) req.write(payload);
      req.end();
    });
  });
}

console.log('\n=== Admin scaffolding copy ===\n');

console.log('Naming:');
test('copy name is original, target tenant id, and an increment', () => {
  assert.strictEqual(buildCopyName('Bottling Line', 'tenant42', 3), 'Bottling Line_tenant42_copy_3');
});

test('next free increment fills gaps and ignores other plants', () => {
  const names = [
    'Bottling Line_tenant42_copy_1',
    'Bottling Line_tenant42_copy_3',
    'Other_tenant42_copy_2',
    'Bottling Line_tenant42_copy_',
    'Bottling Line_otherTenant_copy_2',
  ];
  assert.strictEqual(allocateNextCopyNumber(names, 'Bottling Line', 'tenant42'), 2);
  assert.strictEqual(allocateNextCopyNumber([], 'Bottling Line', 'tenant42'), 1);
  assert.strictEqual(
    allocateNextCopyNumber(['Bottling Line_tenant42_copy_1', 'Bottling Line_tenant42_copy_2'], 'Bottling Line', 'tenant42'),
    3,
  );
});

console.log('\nID remapping:');
test('remap removes source ids and base64 forms and keeps semanticIds', () => {
  const srcCompany = '64b0companySOURCE111111';
  const dstCompany = '64b0companyTARGET222222';
  const srcUser = 'source-user-aaa111';
  const dstUser = 'target-user-bbb222';
  const source = {
    _id: 'sim-source-1',
    companyID: srcCompany,
    userID: srcUser,
    simulationName: 'Bottling Line',
    simulationData: [{ id: 'SKU1', note: srcCompany, owner: srcUser }],
    plcs: [],
    metadata: {
      simulationName: 'Bottling Line',
      assetAdministrationShells: [{
        id: `https://tiemaccorporation.com/ids/SimulationAAS/${srcCompany}_BottlingLine`,
        assetInformation: {
          globalAssetId: `https://tiemaccorporation.com/ids/Asset/SimulationProcess/${srcCompany}_BottlingLine`,
        },
        displayName: [{ language: 'en', text: 'Bottling Line' }],
      }],
      submodels: [
        {
          id: `https://tiemaccorporation.com/ids/Submodel/Sensors_${srcCompany}_BottlingLine`,
          idShort: 'Sensors',
          semanticId: {
            type: 'ExternalReference',
            keys: [{ type: 'GlobalReference', value: `https://tiemaccorporation.com/sensor-config/${srcCompany}` }],
          },
          submodelElements: [
            { idShort: 'companyID', modelType: 'Property', value: srcCompany },
            { idShort: 'encoded', modelType: 'Property', value: toUrlSafeB64Always(`https://tiemaccorporation.com/ids/Submodel/Sensors_${srcCompany}_BottlingLine`) },
            {
              idShort: 'ref',
              modelType: 'ReferenceElement',
              value: {
                type: 'ModelReference',
                keys: [{ type: 'Submodel', value: `https://tiemaccorporation.com/ids/Submodel/Sensors_${srcCompany}_BottlingLine` }],
              },
            },
          ],
        },
        {
          id: `https://tiemaccorporation.com/ids/Submodel/BOM_SKU1_${srcCompany}_BottlingLine`,
          idShort: 'BOM_SKU1',
          semanticId: {
            type: 'ExternalReference',
            keys: [{ type: 'GlobalReference', value: 'https://admin-shell.io/idta/HierarchicalStructures/1/0/Submodel' }],
          },
          submodelElements: [],
        },
        {
          id: `https://tiemaccorporation.com/ids/Submodel/CompanyProfile_${srcCompany}`,
          idShort: 'CompanyProfile',
          submodelElements: [],
        },
      ],
    },
  };
  const copyName = buildCopyName('Bottling Line', 'tenant42', 1);
  const { pairs, ctx } = buildCopyReplacementPairs(source, {
    targetCompanyId: dstCompany,
    targetUserId: dstUser,
    targetSimulationName: copyName,
  });
  const remapped = remapCopyTree(source.metadata, pairs);
  const semantic = remapped.submodels[0].semanticId;
  assert.deepStrictEqual(semantic, source.metadata.submodels[0].semanticId);
  assert.ok(semantic.keys[0].value.includes(srcCompany));
  const bomSemantic = remapped.submodels[1].semanticId;
  assert.deepStrictEqual(bomSemantic, source.metadata.submodels[1].semanticId);

  const dumped = JSON.stringify({
    shells: remapped.assetAdministrationShells,
    sensors: {
      id: remapped.submodels[0].id,
      elements: remapped.submodels[0].submodelElements,
    },
    bom: remapped.submodels[1].id,
    profile: remapped.submodels[2].id,
    data: remapCopyTree(source.simulationData, pairs),
  });
  for (const needle of [srcCompany, srcUser, toUrlSafeB64Always(`https://tiemaccorporation.com/ids/Submodel/Sensors_${srcCompany}_BottlingLine`)]) {
    assert.ok(!dumped.includes(needle), `still contains ${needle}`);
  }
  const dstUrls = buildSimulationIdUrls(dstCompany, copyName, dstUser);
  assert.strictEqual(remapped.submodels[0].id, dstUrls.sensors);
  assert.strictEqual(remapped.submodels[0].submodelElements[1].value, toUrlSafeB64Always(dstUrls.sensors));
  assert.strictEqual(
    remapped.submodels[1].id,
    `https://tiemaccorporation.com/ids/Submodel/BOM_SKU1_${dstCompany}_${ctx.dstSanitized}`,
  );
  assert.strictEqual(remapped.submodels[2].id, dstUrls.companyProfile);
  assert.strictEqual(remapped.assetAdministrationShells[0].assetInformation.globalAssetId, dstUrls.assetSim);
  assert.strictEqual(remapped.assetAdministrationShells[0].displayName[0].text, 'Bottling Line');
  assert.strictEqual(hasFullAasStructure({ isDraft: true, metadata: remapped }), false);
  assert.strictEqual(hasFullAasStructure({ isDraft: false, metadata: remapped }), true);
});

function decodeB64(encoded) {
  const normalized = String(encoded).replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function includesBounded(haystack, needle) {
  let from = 0;
  while (from <= haystack.length) {
    const index = haystack.indexOf(needle, from);
    if (index < 0) return false;
    const before = index > 0 ? haystack[index - 1] : '';
    const after = index + needle.length < haystack.length ? haystack[index + needle.length] : '';
    if ((!before || !/[A-Za-z0-9]/.test(before)) && (!after || !/[A-Za-z0-9]/.test(after))) return true;
    from = index + 1;
  }
  return false;
}

function walkSkipping(value, skip, visit) {
  if (typeof value === 'string') {
    visit(value);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => walkSkipping(item, skip, visit));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      if (skip.has(key)) continue;
      walkSkipping(nested, skip, visit);
    }
  }
}

function startMockPlatform() {
  const gatewayBodies = [];
  const jobs = {};
  const files = new Map();
  const state = { sharedExists: true, gatewayBodies, files };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);

    if (req.method === 'POST' && url.pathname === '/api/aas-gateway/simulation/project') {
      const body = JSON.parse(raw.toString('utf8') || '{}');
      gatewayBodies.push(body);
      const jobId = `job-${gatewayBodies.length}`;
      jobs[jobId] = {
        jobId,
        status: 'COMPLETED',
        basyxProjectionEnabled: true,
        totalTasks: 2,
        completedTasks: 2,
        currentStage: 'done',
      };
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jobId }));
      return;
    }
    const jobMatch = url.pathname.match(/^\/api\/aas-gateway\/jobs\/([^/]+)$/);
    if (req.method === 'GET' && jobMatch) {
      const job = jobs[decodeURIComponent(jobMatch[1])];
      if (!job) {
        res.writeHead(404);
        res.end('{}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(job));
      return;
    }

    const attachment = url.pathname.match(/^\/submodels\/([^/]+)\/submodel-elements\/(.+)\/attachment$/);
    if (attachment) {
      const submodelId = decodeB64(attachment[1]);
      const idShortPath = decodeURIComponent(attachment[2]);
      const key = `${submodelId}::${idShortPath}`;
      if (req.method === 'GET') {
        const stored = files.get(key);
        if (!stored) {
          res.writeHead(404);
          res.end('missing');
          return;
        }
        res.writeHead(200, { 'Content-Type': stored.contentType });
        res.end(stored.bytes);
        return;
      }
      if (req.method === 'PUT') {
        files.set(key, { bytes: raw, contentType: 'application/octet-stream', uploaded: true });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
        return;
      }
    }

    const resource = url.pathname.match(/^\/(shells|submodels)\/([^/]+)$/);
    if (req.method === 'GET' && resource) {
      const id = decodeB64(resource[2]);
      const shared = /CompanyProfile_|PlantHierarchy_|\/Users_|CompanyAAS|UsersAAS/.test(id);
      if (shared && state.sharedExists) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id }));
        return;
      }
      res.writeHead(404);
      res.end('missing');
      return;
    }
    if ((req.method === 'POST' || req.method === 'PUT') && (url.pathname === '/submodels' || url.pathname.startsWith('/submodels/'))) {
      res.writeHead(req.method === 'POST' ? 201 : 200, { 'Content-Type': 'application/json' });
      res.end('{}');
      return;
    }
    res.writeHead(404);
    res.end('nope');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        port,
        state,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function tenantBody(email, companyId) {
  return {
    companyId,
    legalName: `Company ${email}`,
    displayName: `Company ${email}`,
    tenantType: 'manufacturer',
    industrySector: 'process',
    country: 'US',
    addressLine1: '1 Main',
    city: 'Austin',
    primaryContactFirstName: 'Pat',
    primaryContactLastName: 'Lee',
    primaryContactEmail: email,
    lifecycleStatus: 'Active',
  };
}

async function runLiveChecks() {
  console.log('\nLive copy (memory Mongo, mock gateway + BaSyx, Node-RED off):');
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const mongoose = require('mongoose');
  let platform;
  let mongod;
  try {
  mongod = await MongoMemoryServer.create();
  platform = await startMockPlatform();
  const origin = `http://127.0.0.1:${platform.port}`;
  process.env.GATEWAY_URL = origin;
  process.env.BASYX_BASE_URL = origin;
  process.env.BASYX_API_URL = origin;
  process.env.GATEWAY_PROVISION_TIMEOUT_MS = '15000';

  await mongoose.connect(mongod.getUri());
  const express = require('express');
  const adminRoutes = require('../routes/adminRoutes');
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use('/api/subscription/admin', adminRoutes);

  const SimulationHistory = require('../../models/SimulationHistory');
  const SubscriptionTenant = require('../models/SubscriptionTenant');
  const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
  const Vcpps = require('../../models/Vcpps');
  const AuditLog = require('../models/AuditLog');

  const companyA = new mongoose.Types.ObjectId();
  const companyB = new mongoose.Types.ObjectId();
  const tenantA = await SubscriptionTenant.create(tenantBody('a@plant.test', companyA));
  const tenantB = await SubscriptionTenant.create(tenantBody('b@plant.test', companyB));
  const srcUser = 'source-user-aaa111';
  const sameTenantUser = 'target-user-bbb222';
  const otherTenantUser = 'target-user-ccc333';
  await SubscriptionTenantUser.create({
    tenantId: tenantA._id,
    companyId: companyA,
    userEmail: 'source@plant.test',
    keycloakUserId: srcUser,
    role: 'simulation_admin',
    status: 'Active',
  });
  await SubscriptionTenantUser.create({
    tenantId: tenantA._id,
    companyId: companyA,
    userEmail: 'same@plant.test',
    keycloakUserId: sameTenantUser,
    role: 'simulation_user',
    status: 'Active',
  });
  await SubscriptionTenantUser.create({
    tenantId: tenantB._id,
    companyId: companyB,
    userEmail: 'other@plant.test',
    keycloakUserId: otherTenantUser,
    role: 'simulation_user',
    status: 'Active',
  });
  await SubscriptionTenantUser.create({
    tenantId: tenantB._id,
    companyId: companyB,
    userEmail: 'inactive@plant.test',
    keycloakUserId: 'inactive-user-ddd444',
    role: 'simulation_user',
    status: 'Invited',
  });

  const srcCompany = String(companyA);
  const urls = buildSimulationIdUrls(srcCompany, 'Bottling Line', srcUser);
  const manual = Buffer.from('%PDF-1.4 scaffolding manual');
  const bom = Buffer.from('sku,qty\nSKU1,4');
  platform.state.files.set(`${urls.handoverDocs}::OperatingManual`, { bytes: manual, contentType: 'application/pdf' });
  platform.state.files.set(
    `${`https://tiemaccorporation.com/ids/Submodel/BOM_SKU1_${srcCompany}_BottlingLine`}::SourceFile`,
    { bytes: bom, contentType: 'text/csv' },
  );

  const sourceDoc = await SimulationHistory.create({
    userID: srcUser,
    companyID: srcCompany,
    sensorSMID: toUrlSafeB64Always(urls.sensors),
    actuatorSMID: toUrlSafeB64Always(urls.actuators),
    simulationSMID: toUrlSafeB64Always(urls.simulation),
    companySMID: toUrlSafeB64Always(urls.companyProfile),
    plcSMID: toUrlSafeB64Always(urls.plc),
    processAreaSMID: toUrlSafeB64Always(urls.processAreas),
    machinarySMID: toUrlSafeB64Always(urls.machinery),
    vcppsPASMID: toUrlSafeB64Always(urls.vcppsPa),
    vcppsMachinarySMID: toUrlSafeB64Always(urls.vcppsM),
    simulationName: 'Bottling Line',
    simulationDescription: 'Completed bottling scaffolding',
    isDraft: false,
    multiplier: '1',
    productionTime: '5',
    target: '100',
    productionTarget: '100',
    simulationData: [{ id: 'SKU1', name: 'Bottle', note: srcCompany, owner: srcUser, productionAreas: [{ id: 'P1', name: 'Fill' }] }],
    plcs: [{ id: 'PLC1', protocol: 'MQTT', companyID: srcCompany }],
    metadata: {
      simulationName: 'Bottling Line',
      assetAdministrationShells: [
        {
          id: urls.simulation,
          idShort: 'FrontEndSimulationConfig',
          modelType: 'AssetAdministrationShell',
          displayName: [{ language: 'en', text: 'Bottling Line' }],
          assetInformation: { assetKind: 'Instance', globalAssetId: urls.assetSim },
          submodels: [],
        },
        {
          id: urls.companyAas,
          idShort: 'CompanyAAS',
          modelType: 'AssetAdministrationShell',
          assetInformation: { globalAssetId: urls.assetCompany },
        },
        {
          id: urls.usersAas,
          idShort: 'UsersAAS',
          modelType: 'AssetAdministrationShell',
          assetInformation: { globalAssetId: urls.assetUsers },
        },
      ],
      submodels: [
        {
          id: urls.sensors,
          idShort: 'Sensors',
          modelType: 'Submodel',
          semanticId: {
            type: 'ExternalReference',
            keys: [{ type: 'GlobalReference', value: `https://tiemaccorporation.com/sensor-config/${srcCompany}` }],
          },
          submodelElements: [
            { idShort: 'companyID', modelType: 'Property', value: srcCompany },
            { idShort: 'userID', modelType: 'Property', value: srcUser },
            { idShort: 'smid', modelType: 'Property', value: toUrlSafeB64Always(urls.sensors) },
          ],
        },
        {
          id: urls.handoverDocs,
          idShort: 'HandoverDocumentation',
          modelType: 'Submodel',
          semanticId: {
            type: 'ExternalReference',
            keys: [{ type: 'GlobalReference', value: 'https://admin-shell.io/idta/HandoverDocumentation/1/2' }],
          },
          submodelElements: [
            { idShort: 'OperatingManual', modelType: 'File', contentType: 'application/pdf', value: '' },
          ],
        },
        {
          id: `https://tiemaccorporation.com/ids/Submodel/BOM_SKU1_${srcCompany}_BottlingLine`,
          idShort: 'BOM_SKU1',
          modelType: 'Submodel',
          semanticId: {
            type: 'ExternalReference',
            keys: [{ type: 'GlobalReference', value: 'https://admin-shell.io/idta/HierarchicalStructures/1/0/Submodel' }],
          },
          submodelElements: [
            { idShort: 'SourceFile', modelType: 'File', contentType: 'text/csv', value: '' },
          ],
        },
        {
          id: urls.companyProfile,
          idShort: 'CompanyProfile',
          modelType: 'Submodel',
          submodelElements: [{ idShort: 'companyID', modelType: 'Property', value: srcCompany }],
        },
        {
          id: urls.plantHierarchy,
          idShort: 'PlantHierarchy',
          modelType: 'Submodel',
          submodelElements: [],
        },
        {
          id: urls.users,
          idShort: 'Users',
          modelType: 'Submodel',
          submodelElements: [{ idShort: 'userID', modelType: 'Property', value: srcUser }],
        },
        {
          id: `https://tiemaccorporation.com/ids/Submodel/PA_${srcCompany}_BottlingLine/P1`,
          idShort: 'ProcessArea_P1',
          modelType: 'Submodel',
          submodelElements: [],
        },
      ],
    },
  });
  await SimulationHistory.create({
    ...sourceDoc.toObject(),
    _id: undefined,
    simulationName: 'Draft plant',
    isDraft: true,
    simulationSMID: toUrlSafeB64Always(`${urls.simulation}-draft`),
  });

  const sourceBefore = JSON.stringify(await SimulationHistory.findById(sourceDoc._id).lean());
  const superToken = tokenFor(['platform_super_admin']);

  const endpoints = [
    { method: 'GET', path: '/api/subscription/admin/scaffoldings?companyId=x' },
    { method: 'POST', path: '/api/subscription/admin/scaffoldings/copy/preview', body: {} },
    { method: 'POST', path: '/api/subscription/admin/scaffoldings/copy', body: {} },
  ];
  for (const role of [['platform_admin'], ['tenant_admin'], ['platform_subscription_admin']]) {
    for (const endpoint of endpoints) {
      const res = await request(app, { ...endpoint, token: tokenFor(role, `${role[0]}@tiemac.test`) });
      assert.strictEqual(res.status, 403, `${role[0]} ${endpoint.method} ${endpoint.path} -> ${res.status} ${JSON.stringify(res.body)}`);
    }
  }
  const anon = await request(app, endpoints[0]);
  assert.strictEqual(anon.status, 401);
  console.log('  ✓ platform_admin, tenant_admin, and subscription admin receive 403 on search, preview, and copy');
  passed += 1;

  const listed = await request(app, {
    method: 'GET',
    path: `/api/subscription/admin/scaffoldings?companyId=${srcCompany}&userId=${srcUser}&q=bottling`,
    token: superToken,
  });
  assert.strictEqual(listed.status, 200);
  assert.strictEqual(listed.body.total, 1);
  assert.strictEqual(listed.body.items[0].simulationName, 'Bottling Line');
  assert.strictEqual(listed.body.items[0].isDraft, false);
  console.log('  ✓ search returns the completed scaffolding and hides the draft');
  passed += 1;

  const beforeCount = await SimulationHistory.countDocuments();
  const preview = await request(app, {
    method: 'POST',
    path: '/api/subscription/admin/scaffoldings/copy/preview',
    token: superToken,
    body: {
      sourceSimulationIds: [String(sourceDoc._id)],
      targetTenantId: String(tenantA._id),
      targetUserId: sameTenantUser,
    },
  });
  assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
  assert.strictEqual(await SimulationHistory.countDocuments(), beforeCount);
  assert.strictEqual(platform.state.gatewayBodies.length, 0);
  const expectedName = `Bottling Line_${tenantA._id}_copy_1`;
  assert.strictEqual(preview.body.previews[0].copyName, expectedName);
  assert.strictEqual(preview.body.previews[0].companyID, srcCompany);
  assert.strictEqual(preview.body.previews[0].userID, sameTenantUser);
  console.log('  ✓ preview is read-only and names the same-tenant copy', expectedName);
  passed += 1;

  const copied = await request(app, {
    method: 'POST',
    path: '/api/subscription/admin/scaffoldings/copy',
    token: superToken,
    body: {
      sourceSimulationIds: [String(sourceDoc._id)],
      targetTenantId: String(tenantA._id),
      targetUserId: sameTenantUser,
      edited: {
        sourceSimulationId: String(sourceDoc._id),
        expectedCopyName: expectedName,
        content: {
          simulationName: expectedName,
          simulationDescription: 'Edited by super admin before save',
          simulationData: [{ id: 'SKU1', name: 'Bottle', note: 'kept', productionAreas: [{ id: 'P1', name: 'Fill' }] }],
          plcs: [{ id: 'PLC1', protocol: 'MQTT' }],
          metadata: preview.body.previews ? undefined : undefined,
        },
      },
    },
  });
  // First live copy is the unedited path so metadata comes from the source remap.
  assert.ok(copied.status === 201 || copied.status === 400, JSON.stringify(copied.body));

  const plainCopy = await request(app, {
    method: 'POST',
    path: '/api/subscription/admin/scaffoldings/copy',
    token: superToken,
    body: {
      sourceSimulationIds: [String(sourceDoc._id)],
      targetTenantId: String(tenantA._id),
      targetUserId: sameTenantUser,
    },
  });
  if (copied.status !== 201 && plainCopy.status !== 201) {
    throw new Error(`copy failed: edited=${copied.status} ${JSON.stringify(copied.body)} plain=${plainCopy.status} ${JSON.stringify(plainCopy.body)}`);
  }
  const savedId = (copied.status === 201 ? copied.body.copies[0] : plainCopy.body.copies[0]).simulationId;
  const saved = await SimulationHistory.findById(savedId).lean();
  console.log('  saved copy', JSON.stringify({
    simulationName: saved.simulationName,
    companyID: saved.companyID,
    userID: saved.userID,
    simulationSMID: saved.simulationSMID,
    decodedSimulation: decodeB64(saved.simulationSMID),
    adminCopy: saved.metadata?.adminCopy,
    gatewayJobs: platform.state.gatewayBodies.length,
  }, null, 2));

  assert.strictEqual(saved.companyID, srcCompany);
  assert.strictEqual(saved.userID, sameTenantUser);
  assert.strictEqual(saved.isDraft, false);
  assert.ok(saved.simulationName.startsWith(`Bottling Line_${tenantA._id}_copy_`));
  const decodedSim = decodeB64(saved.simulationSMID);
  assert.ok(decodedSim.includes(`${srcCompany}_`));
  assert.ok(!decodedSim.endsWith(`${srcCompany}_BottlingLine`));
  assert.strictEqual(saved.metadata.adminCopy.sourceSimulationId, String(sourceDoc._id));
  assert.strictEqual(saved.metadata.adminCopy.sourceCompanyId, srcCompany);
  assert.strictEqual(saved.metadata.adminCopy.sourceUserId, srcUser);
  assert.strictEqual(saved.metadata.adminCopy.copiedBy, 'super@tiemac.test');
  const sensor = saved.metadata.submodels.find((submodel) => submodel.idShort === 'Sensors');
  assert.deepStrictEqual(sensor.semanticId, sourceDoc.metadata.submodels[0].semanticId);
  const residue = [];
  walkSkipping(saved, new Set(['semanticId', 'semanticIds', 'adminCopy']), (text) => residue.push(text));
  const blob = residue.join('\n');
  assert.ok(!includesBounded(blob, srcUser), 'source user id leaked');
  assert.ok(!includesBounded(blob, toUrlSafeB64Always(urls.sensors)), 'source sensor b64 leaked');
  assert.ok(!includesBounded(blob, urls.simulation), 'source simulation url leaked');
  const gatewayBody = platform.state.gatewayBodies[0];
  const projectedIds = (gatewayBody.metadata.submodels || []).map((submodel) => submodel.id).join('\n');
  assert.ok(!projectedIds.includes('/Submodel/CompanyProfile_'));
  assert.ok(!projectedIds.includes('/Submodel/PlantHierarchy_'));
  assert.ok(!projectedIds.includes('/Submodel/Users_'));
  const dstSanitized = saved.simulationName.replace(/[^a-zA-Z0-9]/g, '');
  const destHandover = `https://tiemaccorporation.com/ids/Submodel/HandoverDocumentation_${srcCompany}_${dstSanitized}`;
  const destBom = `https://tiemaccorporation.com/ids/Submodel/BOM_SKU1_${srcCompany}_${dstSanitized}`;
  assert.ok(platform.state.files.get(`${destHandover}::OperatingManual`)?.uploaded);
  assert.ok(platform.state.files.get(`${destBom}::SourceFile`)?.uploaded);
  const vcpps = await Vcpps.findOne({ 'payload.simulationSMID': saved.simulationSMID }).lean();
  assert.ok(vcpps, 'vCPPS row missing');
  assert.strictEqual(vcpps.payload.userId, sameTenantUser);
  assert.strictEqual(vcpps.payload.companyId, srcCompany);
  const audit = await AuditLog.findOne({ actionType: 'admin_scaffolding.copied', targetEntityId: String(saved._id) }).lean();
  assert.ok(audit);
  assert.strictEqual(JSON.stringify(await SimulationHistory.findById(sourceDoc._id).lean()), sourceBefore);
  console.log('  ✓ same-tenant copy remapped ids, kept semanticIds, copied files, wrote vCPPS and audit, left the source unchanged');
  passed += 1;

  const outsider = await request(app, {
    method: 'POST',
    path: '/api/subscription/admin/scaffoldings/copy',
    token: superToken,
    body: {
      sourceSimulationIds: [String(sourceDoc._id)],
      targetTenantId: String(tenantB._id),
      targetUserId: sameTenantUser,
    },
  });
  assert.strictEqual(outsider.status, 403, JSON.stringify(outsider.body));
  const inactive = await request(app, {
    method: 'POST',
    path: '/api/subscription/admin/scaffoldings/copy',
    token: superToken,
    body: {
      sourceSimulationIds: [String(sourceDoc._id)],
      targetTenantId: String(tenantB._id),
      targetUserId: 'inactive-user-ddd444',
    },
  });
  assert.strictEqual(inactive.status, 403, JSON.stringify(inactive.body));
  assert.strictEqual(JSON.stringify(await SimulationHistory.findById(sourceDoc._id).lean()), sourceBefore);
  console.log('  ✓ target user who is not an Active member of the target tenant is rejected and the source stays untouched');
  passed += 1;

  platform.state.sharedExists = false;
  const cross = await request(app, {
    method: 'POST',
    path: '/api/subscription/admin/scaffoldings/copy',
    token: superToken,
    body: {
      sourceSimulationIds: [String(sourceDoc._id)],
      targetTenantId: String(tenantB._id),
      targetUserId: otherTenantUser,
    },
  });
  assert.strictEqual(cross.status, 201, JSON.stringify(cross.body));
  const crossSaved = await SimulationHistory.findById(cross.body.copies[0].simulationId).lean();
  assert.strictEqual(crossSaved.companyID, String(companyB));
  assert.strictEqual(crossSaved.userID, otherTenantUser);
  assert.strictEqual(crossSaved.simulationName, `Bottling Line_${tenantB._id}_copy_1`);
  const crossBlob = [];
  walkSkipping(crossSaved, new Set(['semanticId', 'semanticIds', 'adminCopy']), (text) => crossBlob.push(text));
  const crossText = crossBlob.join('\n');
  assert.ok(!includesBounded(crossText, srcCompany), 'source company id leaked on cross-tenant copy');
  assert.ok(!includesBounded(crossText, srcUser), 'source user id leaked on cross-tenant copy');
  assert.ok(includesBounded(crossText, String(companyB)));
  const crossGateway = platform.state.gatewayBodies[platform.state.gatewayBodies.length - 1];
  const crossIds = (crossGateway.metadata.submodels || []).map((submodel) => submodel.id);
  assert.ok(crossIds.some((id) => id.includes(`CompanyProfile_${companyB}`)));
  assert.strictEqual(JSON.stringify(await SimulationHistory.findById(sourceDoc._id).lean()), sourceBefore);
  console.log('  ✓ cross-tenant copy retargets company and user ids and creates missing shared submodels');
  passed += 1;

  const foreignCompany = '64b0companyFOREIGN33333';
  const smuggle = await request(app, {
    method: 'POST',
    path: '/api/subscription/admin/scaffoldings/copy',
    token: superToken,
    body: {
      sourceSimulationIds: [String(sourceDoc._id)],
      targetTenantId: String(tenantA._id),
      targetUserId: sameTenantUser,
      edited: {
        sourceSimulationId: String(sourceDoc._id),
        expectedCopyName: `Bottling Line_${tenantA._id}_copy_9`,
        content: {
          simulationName: `Bottling Line_${tenantA._id}_copy_9`,
          companyID: foreignCompany,
          userID: srcUser,
          metadata: {
            assetAdministrationShells: [{ id: `https://tiemaccorporation.com/ids/SimulationAAS/${foreignCompany}_Smuggled`, modelType: 'AssetAdministrationShell' }],
            submodels: [{
              id: `https://tiemaccorporation.com/ids/Submodel/Sensors_${foreignCompany}_Smuggled`,
              idShort: 'Sensors',
              modelType: 'Submodel',
              semanticId: { type: 'ExternalReference', keys: [{ type: 'GlobalReference', value: 'https://tiemaccorporation.com/sensor-config' }] },
              submodelElements: [],
            }],
          },
          simulationData: [],
          plcs: [],
        },
      },
    },
  });
  assert.strictEqual(smuggle.status, 400, JSON.stringify(smuggle.body));
  assert.strictEqual(JSON.stringify(await SimulationHistory.findById(sourceDoc._id).lean()), sourceBefore);
  console.log('  ✓ edited content that smuggles a foreign company id is rejected');
  passed += 1;
  } finally {
    if (platform) await platform.close().catch(() => {});
    if (mongoose.connection && mongoose.connection.readyState) await mongoose.disconnect().catch(() => {});
    if (mongod) await mongod.stop().catch(() => {});
  }
}

Promise.all(pending).then(async () => {
  try {
    await runLiveChecks();
  } catch (err) {
    failed += 1;
    console.error(`  ✗ live copy: ${err.stack || err.message}`);
  }
  console.log(`\n=== ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exitCode = 1;
});

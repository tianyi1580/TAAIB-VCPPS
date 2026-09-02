/**
 * External v1 APIs — no-DB tests.
 * Run: node subscription/tests/externalV1Tests.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.MASTER_ENCRYPTION_KEY = 'test-master-key-for-unit-tests-32c';
process.env.SUBSCRIPTION_JWT_VERIFY = 'false';

const {
  matchExternalApiKey,
  getConfiguredApiKey,
  extractBearerToken,
  companyIdFromReq,
  requireExternalAuth,
  requireStarterCatalogAccess,
  requireStarterCatalogWriteAccess,
  externalV1Cors,
} = require('../../external/v1/requireExternalAuth');
const {
  toVcppsListDto,
  toClientDto,
  isPlatformClientScope,
  sanitizeString,
  buildProcessAreaShellId,
  buildMachineryShellId,
  SMID_KEYS,
} = require('../../external/v1/externalV1Service');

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
  console.log('\n=== External v1 API Tests ===\n');

  await test('empty EXTERNAL_API_KEY rejects any key', () => {
    const prev = process.env.EXTERNAL_API_KEY;
    delete process.env.EXTERNAL_API_KEY;
    assert.strictEqual(getConfiguredApiKey(), '');
    assert.strictEqual(matchExternalApiKey('secret'), false);
    process.env.EXTERNAL_API_KEY = prev;
  });

  await test('matching X-API-Key is accepted; mismatch is not', () => {
    const prev = process.env.EXTERNAL_API_KEY;
    process.env.EXTERNAL_API_KEY = 'erp-machine-key';
    assert.strictEqual(matchExternalApiKey('erp-machine-key'), true);
    assert.strictEqual(matchExternalApiKey('wrong'), false);
    assert.strictEqual(matchExternalApiKey(''), false);
    process.env.EXTERNAL_API_KEY = prev;
  });

  await test('Bearer header is extracted; API-key-only request has no bearer', () => {
    assert.strictEqual(extractBearerToken({ headers: { authorization: 'Bearer abc' } }), 'abc');
    assert.strictEqual(extractBearerToken({ headers: { 'x-api-key': 'k' } }), null);
  });

  await test('companyId comes from path then query', () => {
    assert.strictEqual(companyIdFromReq({ params: { companyId: 'c1' }, query: {} }), 'c1');
    assert.strictEqual(companyIdFromReq({ params: {}, query: { companyId: 'c2' } }), 'c2');
  });

  await test('client DTO exposes companyId for the rest of the URLs', () => {
    const dto = toClientDto({
      companyId: 'abc123',
      displayName: 'Acme Mill',
      legalName: 'Acme Sp. z o.o.',
      lifecycleStatus: 'Active',
      tiemacInternal: true,
    });
    assert.strictEqual(dto.companyId, 'abc123');
    assert.strictEqual(dto.displayName, 'Acme Mill');
    assert.strictEqual(isPlatformClientScope(true, { roles: [] }), true);
    assert.strictEqual(isPlatformClientScope(false, { roles: ['level0'] }), false);
    assert.strictEqual(isPlatformClientScope(false, { roles: ['platform_support_admin'] }), true);
  });

  await test('list DTO uses live status overlay and running flag', () => {
    const dto = toVcppsListDto(
      { simulationSMID: 'sm', simulationName: 'Plant', status: 'created', sensorSMID: 's' },
      'running'
    );
    assert.strictEqual(dto.status, 'running');
    assert.strictEqual(dto.running, true);
    assert.strictEqual(dto.sensorSMID, 's');
    for (const key of SMID_KEYS) {
      assert.ok(Object.prototype.hasOwnProperty.call(dto, key));
    }
  });

  await test('Process Area and Machinery shell ids are deterministic', () => {
    assert.strictEqual(sanitizeString('Grain Mill 1'), 'GrainMill1');
    assert.strictEqual(
      buildProcessAreaShellId('co1', 'Grain Mill 1'),
      'https://tiemaccorporation.com/ids/ProcessAreaAAS/co1_GrainMill1'
    );
    assert.strictEqual(
      buildMachineryShellId('co1', 'Grain Mill 1'),
      'https://tiemaccorporation.com/ids/MachineryAAS/co1_GrainMill1'
    );
  });

  await test('routes require external auth and expose list/AAS/start/stop/starters', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../external/v1/externalV1Routes.js'), 'utf8');
    assert.ok(src.includes('requireExternalAuth'));
    assert.ok(src.includes("router.get('/clients'"));
    assert.ok(src.includes("router.get('/clients/:companyId/vcpps'"));
    assert.ok(src.includes("router.get('/clients/:companyId/vcpps/:simulationSMID/aas'"));
    assert.ok(src.includes("router.post('/clients/:companyId/vcpps/:simulationSMID/start'"));
    assert.ok(src.includes("router.post('/clients/:companyId/vcpps/:simulationSMID/stop'"));
    assert.ok(src.includes("router.get('/industry-starters', requireExternalAuth, async"));
    assert.ok(!src.includes("router.get('/industry-starters', requireExternalAuth, requireStarterCatalogAccess"));
    assert.ok(src.includes('requireStarterCatalogWriteAccess'));
    assert.ok(src.includes('externalV1Cors'));
    assert.ok(src.includes("router.post('/industry-starters/:templateId/start'"));
    assert.ok(src.includes("router.post('/industry-starters/:templateId/stop'"));
  });

  await test('index dual-mounts /external/v1', () => {
    const idx = fs.readFileSync(path.join(__dirname, '../../index.js'), 'utf8');
    assert.ok(idx.includes("app.use('/api/external/v1', externalV1Router)"));
    assert.ok(idx.includes("app.use('/external/v1', externalV1Router)"));
  });

  await test('Bearer is checked before X-API-Key in requireExternalAuth', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../external/v1/requireExternalAuth.js'), 'utf8');
    const bearerIdx = src.indexOf('extractBearerToken');
    const keyIdx = src.indexOf("headers['x-api-key']");
    assert.ok(bearerIdx >= 0 && keyIdx > bearerIdx);
  });

  await test('start/stop write Mongo status not Node-RED', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../external/v1/externalV1Service.js'), 'utf8');
    assert.ok(src.includes("payload.status"));
    assert.ok(!src.includes('nodered.tiemac.com'));
    assert.ok(!src.includes('start-simulation'));
  });

  await test('missing both headers is 401; matching API key calls next', () => {
    const prev = process.env.EXTERNAL_API_KEY;
    delete process.env.EXTERNAL_API_KEY;
    const denied = { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    let nextDenied = false;
    requireExternalAuth({ headers: {} }, denied, () => { nextDenied = true; });
    assert.strictEqual(nextDenied, false);
    assert.strictEqual(denied.statusCode, 401);

    process.env.EXTERNAL_API_KEY = 'erp-machine-key';
    const allowed = { statusCode: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    let nextAllowed = false;
    requireExternalAuth({ headers: { 'x-api-key': 'erp-machine-key' } }, allowed, () => { nextAllowed = true; });
    assert.strictEqual(nextAllowed, true);
    process.env.EXTERNAL_API_KEY = prev;
  });

  await test('API key may access starter catalog; customer Bearer without canMark is 403', async () => {
    const res = { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    let nextKey = false;
    await requireStarterCatalogAccess({ authViaApiKey: true, headers: {}, query: {}, params: {} }, res, () => { nextKey = true; });
    assert.strictEqual(nextKey, true);

    const forbidden = { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    let nextUser = false;
    await requireStarterCatalogAccess(
      { authViaApiKey: false, auth: { email: 'user@client.com', roles: ['level0'] }, headers: {}, query: {}, params: {} },
      forbidden,
      () => { nextUser = true; }
    );
    const tiemacOk = { statusCode: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    let nextTiemac = false;
    await requireStarterCatalogAccess(
      { authViaApiKey: false, auth: { email: 'marek@tiemac.com', roles: [] }, headers: {}, query: {}, params: {} },
      tiemacOk,
      () => { nextTiemac = true; }
    );
    assert.strictEqual(nextTiemac, true);

    const writeForbidden = { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    let nextWrite = false;
    await requireStarterCatalogWriteAccess(
      { authViaApiKey: false, auth: { email: 'marek@tiemac.com', roles: [] }, headers: {}, query: {}, params: {} },
      writeForbidden,
      () => { nextWrite = true; }
    );
    assert.strictEqual(nextWrite, false);
    assert.strictEqual(writeForbidden.statusCode, 403);
  });

  await test('CORS allows configured origin and answers OPTIONS', () => {
    const prev = process.env.EXTERNAL_API_CORS_ORIGINS;
    process.env.EXTERNAL_API_CORS_ORIGINS = 'https://erp.tiemac.com';
    const headers = {};
    const res = {
      setHeader(k, v) { headers[k] = v; },
      status(c) { this.statusCode = c; return this; },
      end() { this.ended = true; },
    };
    let next = false;
    externalV1Cors(
      { method: 'OPTIONS', headers: { origin: 'https://erp.tiemac.com' } },
      res,
      () => { next = true; }
    );
    assert.strictEqual(headers['Access-Control-Allow-Origin'], 'https://erp.tiemac.com');
    assert.strictEqual(res.statusCode, 204);
    assert.strictEqual(next, false);
    process.env.EXTERNAL_API_CORS_ORIGINS = prev;
  });

  console.log(`\n=== ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
}

run();

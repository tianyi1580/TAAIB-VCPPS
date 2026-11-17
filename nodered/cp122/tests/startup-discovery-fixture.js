'use strict';
// Test fixture for the CP10 Startup Configuration discovery: a throw-away host tree (flows,
// palettes source vs installed, UI build vs deployed, readiness marker, deploy host facts) plus
// fake network/Mongo/Timescale/calculator. Mirrors the shapes measured on .82 (diag job), never
// real values. Used by startup-discovery.test.js and the headless screenshot harness.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
const ISS = 'https://keycloak.example.test/realms/TAAIBRealm';

function makeHost(o = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cp10-host-'));
  const w = (rel, data) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p; };
  const flows = [
    { id: 't1', type: 'tab', label: 'PLC Logic' },
    { id: 'sf8', type: 'subflow', name: 'Handle PLC Logic Cyclically', out: Array.from({ length: 8 }, () => ({ wires: [] })) },
    { id: 'i1', type: 'subflow:sf8', z: 't1' },
    { id: 'f1', type: 'taaib-wp08-foundation', z: 't1', enabled: true },
    { id: 'u1', type: 'uibuilder', url: 'plc-logic', z: 't1' },
    { id: 'u2', type: 'uibuilder', url: 'dashboard', z: 't1' },
    { id: 'h1', type: 'http request', url: 'https://basyx.example.test/shells', z: 't1' },
  ];
  if (o.extraFoundation) flows.push({ id: 'f2', type: 'taaib-wp08-foundation', z: 't1' });
  w('data/flows.json', JSON.stringify(flows));
  w('data/settings.js', '// settings\n');
  w('hooks/settings-hooks.candidate.js', '// hooks\n');
  w('nr/node-red/package.json', JSON.stringify({ name: 'node-red', version: '4.0.5' }));
  for (const [dir, name, ver] of [['foundation', 'node-red-contrib-taaib-wp08-foundation', '0.8.0'], ['wp04', 'node-red-contrib-taaib-wp04-readiness', '0.4.0']]) {
    const pkg = JSON.stringify({ name, version: ver });
    w(`pal-src/${dir}/package.json`, pkg); w(`pal-src/${dir}/nodes/n.js`, `// ${name}\n`);
    w(`nr/${name}/package.json`, pkg); w(`nr/${name}/nodes/n.js`, o.paletteDrift && dir === 'wp04' ? '// changed\n' : `// ${name}\n`);
  }
  w('vol/node-red-contrib-taaib-group2-engine/package.json', JSON.stringify({ version: '1.0.0' }));
  w('vol/node-red-contrib-taaib-group2-engine/code/a.js', '//g2\n');
  w('vol/node-red-contrib-taaib-addendum2-import/package.json', JSON.stringify({ version: '2.1.0' }));
  for (const view of ['plc-logic', 'dashboard']) for (const f of ['nextgen-operator-workbenches.mjs', 'verified-topology.mjs']) {
    w(`ui-src/${view}/${f}`, `// ${f}\n`); w(`ui-live/${view}/src/${f}`, o.uiDrift && view === 'dashboard' ? '// old\n' : `// ${f}\n`);
  }
  const hooksSha = sha(fs.readFileSync(path.join(root, 'hooks/settings-hooks.candidate.js')));
  w('hooks/.runtime-ready.json', JSON.stringify({ schema: 'taaib.cp122.runtime-ready.v1', hooksRegistered: true, hooksSha256: hooksSha, settingsSha256: sha(fs.readFileSync(path.join(root, 'data/settings.js'))),
    startupAdmin: true, startupStore: true, operatorGateway: true, evidenceReader: 'simulation-unapproved', writtenAt: '2026-11-17T13:50:00.000Z' }));
  if (!o.noHostFacts) {
    const facts = { calculator: { backgroundWorkers: '1', health: 'healthy', image: 'taaib-calculator:0.7.2', interactiveQueue: '4', interactiveWorkers: '2', running: 'true', sparkEnabled: 'false',
      wheelName: 'taaib_industrial_kernel-0.7.2-py3-none-any.whl', wheelSha256: 'ab'.repeat(32) }, commitSha: '0'.repeat(40), sparkContainers: ['spark-master'] };
    const doc = { schema: 'taaib.cp122.host-facts.v1', collectedAt: '2026-11-17T13:51:00Z', factsSha256: sha(stable(facts)), facts };
    if (o.tamperHostFacts) doc.facts.calculator.interactiveWorkers = '64';
    w('host/host-facts.json', JSON.stringify(doc));
  }
  const paths = { flows: path.join(root, 'data/flows.json'), settingsJs: path.join(root, 'data/settings.js'), hooksDir: path.join(root, 'hooks'), marker: path.join(root, 'hooks/.runtime-ready.json'),
    paletteSrc: path.join(root, 'pal-src'), paletteInstalled: path.join(root, 'nr'), volumeModules: path.join(root, 'vol'), uiSrc: path.join(root, 'ui-src'), uiLive: path.join(root, 'ui-live'),
    hostFacts: path.join(root, 'host/host-facts.json'), nodeRedPkg: path.join(root, 'nr/node-red/package.json') };
  return { root, paths, flowsSha: sha(fs.readFileSync(paths.flows)), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function fakeNet(o = {}) {
  const calls = [];
  const httpGet = async (url) => {
    calls.push(url);
    if (url === ISS + '/.well-known/openid-configuration') return { status: 200, json: { issuer: o.issuerMismatch ? 'https://evil.test' : ISS } };
    if (url === ISS + '/protocol/openid-connect/certs') return { status: 200, json: { keys: [{ kid: 'k1', alg: 'RS256', use: 'sig' }] } };
    if (url.endsWith('/readyz')) return { status: o.calcDown ? 503 : 200, json: { status: o.calcDown ? 'BLOCKED' : 'READY' } };
    if (url === 'https://basyx.example.test/description') return { status: 200, json: { profiles: ['https://admin-shell.io/aas/API/3/0/AssetAdministrationShellRepositoryServiceSpecification/SSP-001'] } };
    throw Object.assign(new Error('unexpected url ' + url), { code: 'UNEXPECTED_URL' });
  };
  const calculator = {
    capabilities: async (scope) => { calls.push('cap:' + scope.tenantId + '/' + scope.vcppsId); return { latestKernelVersion: '0.7.2', executionMode: 'PYTHON_FIRST', authority: { scheduler: 'NODE_RED', productionWriter: 'NONE', physicalIO: 'NONE' },
      limits: { maxInteractiveSeconds: 5, backgroundWorkers: 1 }, spark: { status: 'OPTIONAL_DISABLED', required: false, newSparkContainer: false } }; },
    selftest: async () => (o.selftestFail ? Promise.reject(Object.assign(new Error('x'), { code: 'SELFTEST_FAILED' })) : { status: 'SELF_TEST_PASSED', productionWrites: 0, kernelVersion: '0.7.2' }),
  };
  const mongo = { hello: async () => (o.replicaSet ? { setName: 'rs0' } : { isWritablePrimary: true }), buildInfo: async () => ({ version: '7.0.14' }),
    listIndexes: async (name) => (name === 'taaib_audit_log' ? [{ key: { _id: 1 } }, { key: { tenantId: 1, vcppsId: 1, at: -1 } }] : []) };
  const timescale = async () => ({ ok: true, configured: true, version: '2.17.2', hypertables: 3, readOnly: true });
  return { httpGet, calculator, mongo, timescale, calls };
}

const SECRET_ENV = { TAAIB_MONGO_URI: 'mongodb://admin:MONGO-PASS-x9@db.example.test:27017/vcpps', CALCULATOR_HMAC: 'CALC-HMAC-SECRET-0123456789abcdef0123456789',
  TIMESCALE_PASSWORD: 'TS-PASS-x9', KEYCLOAK_ISSUER_URL: ISS, TAAIB_JWT_AZP: 'taaib-vcpps' };

module.exports = { makeHost, fakeNet, SECRET_ENV, ISS, stable, sha };

/**
 * Phased tests for Gmail (dev) / Brevo (prod) SMTP requirements.
 * Run: node subscription/tests/smtpBrevoPhaseTests.js
 * Optional: SMTP_PHASE=1|2|3|4 to run a single phase.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { CONFIG_KEYS } = require('../config');
const {
  SMTP_PRESETS,
  normalizeSmtpEnvironment,
  inferSmtpEnvironmentFromHost,
  resolveSmtpEnvironment,
  getSmtpPreset,
  buildNodemailerTransportOptions,
} = require('../services/smtpConfigService');

const ONLY = process.env.SMTP_PHASE ? String(process.env.SMTP_PHASE) : null;
let passed = 0;
let failed = 0;

function read(rel) {
  return fs.readFileSync(path.join(__dirname, rel), 'utf8');
}

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${name}: ${err.message}`);
  }
}

function phase(num, title, fn) {
  if (ONLY && ONLY !== String(num)) return;
  console.log(`\n=== Phase ${num}: ${title} ===`);
  fn();
}

phase(1, 'Backend config + SMTP API environment support', () => {
  test('CONFIG_KEYS.SMTP_ENVIRONMENT exists', () => {
    assert.strictEqual(CONFIG_KEYS.SMTP_ENVIRONMENT, 'smtp_environment');
  });

  test('existing SMTP keys unchanged (no schema break)', () => {
    assert.strictEqual(CONFIG_KEYS.SMTP_HOST, 'smtp_host');
    assert.strictEqual(CONFIG_KEYS.SMTP_PORT, 'smtp_port');
    assert.strictEqual(CONFIG_KEYS.SMTP_USER, 'smtp_user');
    assert.strictEqual(CONFIG_KEYS.SMTP_PASS, 'smtp_pass');
    assert.strictEqual(CONFIG_KEYS.SMTP_FROM, 'smtp_from');
    assert.strictEqual(CONFIG_KEYS.SMTP_SECURE, 'smtp_secure');
  });

  test('normalizeSmtpEnvironment accepts development/production only', () => {
    assert.strictEqual(normalizeSmtpEnvironment('development'), 'development');
    assert.strictEqual(normalizeSmtpEnvironment('Production'), 'production');
    assert.strictEqual(normalizeSmtpEnvironment('staging'), null);
    assert.strictEqual(normalizeSmtpEnvironment(''), null);
  });

  test('inferSmtpEnvironmentFromHost maps Gmail and Brevo hosts', () => {
    assert.strictEqual(inferSmtpEnvironmentFromHost('smtp.gmail.com'), 'development');
    assert.strictEqual(inferSmtpEnvironmentFromHost('smtp-relay.brevo.com'), 'production');
    assert.strictEqual(inferSmtpEnvironmentFromHost('smtp-relay.sendinblue.com'), 'production');
    assert.strictEqual(inferSmtpEnvironmentFromHost('smtp.example.com'), null);
  });

  test('resolveSmtpEnvironment validates and falls back to host', () => {
    assert.strictEqual(resolveSmtpEnvironment({ environment: 'production' }), 'production');
    assert.strictEqual(resolveSmtpEnvironment({ host: 'smtp.gmail.com' }), 'development');
    assert.throws(
      () => resolveSmtpEnvironment({ environment: 'qa' }),
      /environment must be development or production/,
    );
  });

  test('presets match document defaults', () => {
    const gmail = getSmtpPreset('development');
    const brevo = getSmtpPreset('production');
    assert.strictEqual(gmail.host, 'smtp.gmail.com');
    assert.strictEqual(gmail.port, '587');
    assert.strictEqual(gmail.secure, 'false');
    assert.strictEqual(brevo.host, 'smtp-relay.brevo.com');
    assert.strictEqual(brevo.port, '587');
    assert.strictEqual(brevo.secure, 'false');
  });

  test('configRoutes wires bulk smtp save/clear with environment', () => {
    const src = read('../routes/configRoutes.js');
    assert.ok(src.includes('validateSmtpSavePayload'));
    assert.ok(src.includes('testSmtpConnection'));
    assert.ok(src.includes('SMTP_ENVIRONMENT'));
    assert.ok(src.includes("router.post('/bulk/smtp'"));
    assert.ok(src.includes("router.delete('/bulk/smtp'"));
  });
});

phase(2, 'Admin UI Environment Mode toggle + labels + security wiper', () => {
  const admin = read('../../../client/src/views/subscription/PlatformAdminSubscription.vue');
  const api = read('../../../client/src/api/subscriptionApi.ts');

  test('UI has Environment Mode dropdown options', () => {
    assert.ok(admin.includes('Development (Gmail)'));
    assert.ok(admin.includes('Production (Brevo)'));
    assert.ok(admin.includes('smtpEnvironment'));
  });

  test('UI auto-fills Gmail and Brevo server presets', () => {
    assert.ok(admin.includes('smtp.gmail.com'));
    assert.ok(admin.includes('smtp-relay.brevo.com'));
    assert.ok(admin.includes('SMTP_PRESETS'));
    assert.ok(admin.includes('applySmtpPreset'));
  });

  test('UI dynamic labels for Brevo vs Gmail', () => {
    assert.ok(admin.includes('Brevo Login'));
    assert.ok(admin.includes('Brevo SMTP Key'));
    assert.ok(admin.includes('SMTP username'));
    assert.ok(admin.includes('SMTP password'));
  });

  test('UI security wiper clears credentials on mode switch', () => {
    assert.ok(admin.includes('wipeCredentials'));
    assert.ok(admin.includes("smtpConfig.value.user = ''"));
    assert.ok(admin.includes("smtpConfig.value.pass = ''"));
    assert.ok(admin.includes('watch(smtpEnvironment'));
  });

  test('UI save/clear actions wired', () => {
    assert.ok(admin.includes('saveSmtp'));
    assert.ok(admin.includes('clearSmtp'));
    assert.ok(admin.includes('clearSmtpCredentials'));
    assert.ok(admin.includes('environment: smtpEnvironment.value'));
  });

  test('client API still posts to /config/bulk/smtp', () => {
    assert.ok(api.includes("axios.post(`${BASE}/config/bulk/smtp`"));
    assert.ok(api.includes("axios.delete(`${BASE}/config/bulk/smtp`"));
  });
});

phase(3, 'Email send path + connection transport (STARTTLS)', () => {
  test('buildNodemailerTransportOptions uses STARTTLS for port 587', () => {
    const opts = buildNodemailerTransportOptions({
      host: 'smtp-relay.brevo.com',
      port: '587',
      user: 'login@smtp-brevo.com',
      pass: 'xkeyx',
      secure: 'false',
    });
    assert.strictEqual(opts.secure, false);
    assert.strictEqual(opts.requireTLS, true);
    assert.strictEqual(opts.port, 587);
    assert.deepStrictEqual(opts.auth, { user: 'login@smtp-brevo.com', pass: 'xkeyx' });
  });

  test('buildNodemailerTransportOptions uses SSL/TLS for port 465', () => {
    const opts = buildNodemailerTransportOptions({
      host: 'smtp.gmail.com',
      port: '465',
      user: 'a@gmail.com',
      pass: 'app-pass',
      secure: 'true',
    });
    assert.strictEqual(opts.secure, true);
    assert.strictEqual(opts.requireTLS, false);
    assert.strictEqual(opts.port, 465);
  });

  test('emailService uses shared transport builder', () => {
    const src = read('../services/emailService.js');
    assert.ok(src.includes('buildNodemailerTransportOptions'));
    assert.ok(src.includes('smtpConfigService'));
  });

  test('Brevo and Gmail passwords both map to smtp_pass only', () => {
    assert.ok(!Object.values(SMTP_PRESETS).some((p) => p.passwordKey));
    assert.strictEqual(CONFIG_KEYS.SMTP_PASS, 'smtp_pass');
  });
});

phase(4, 'Regression wiring + smoke coverage', () => {
  test('partialGapsFlowTests covers SMTP toggle wiring', () => {
    const src = read('./partialGapsFlowTests.js');
    assert.ok(src.includes('SMTP Gmail dev / Brevo production toggle'));
    assert.ok(src.includes('smtp-relay.brevo.com'));
  });

  test('subscriptionTests asserts SMTP_ENVIRONMENT key', () => {
    const src = read('./subscriptionTests.js');
    assert.ok(src.includes('SMTP_ENVIRONMENT'));
  });

  test('integration smoke still lists POST /bulk/smtp', () => {
    const src = read('./integrationSmokeTests.js');
    assert.ok(src.includes("POST /bulk/smtp"));
  });

  test('smtpConfigService exports all phase helpers', () => {
    const svc = require('../services/smtpConfigService');
    assert.strictEqual(typeof svc.normalizeSmtpEnvironment, 'function');
    assert.strictEqual(typeof svc.inferSmtpEnvironmentFromHost, 'function');
    assert.strictEqual(typeof svc.resolveSmtpEnvironment, 'function');
    assert.strictEqual(typeof svc.getSmtpPreset, 'function');
    assert.strictEqual(typeof svc.buildNodemailerTransportOptions, 'function');
    assert.strictEqual(typeof svc.testSmtpConnection, 'function');
  });
});

console.log(`\n=== SMTP Brevo phases: ${passed} passed, ${failed} failed ===\n`);
process.exit(failed > 0 ? 1 : 0);

/**
 * Complete positive + negative coverage for Gmail/Brevo SMTP requirements.
 * Run: node subscription/tests/smtpBrevoRequirementCases.js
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
  validateSmtpSavePayload,
  buildNodemailerTransportOptions,
  testSmtpConnection,
  getSmtpConfigKeysToClear,
} = require('../services/smtpConfigService');

let passed = 0;
let failed = 0;

function read(rel) {
  return fs.readFileSync(path.join(__dirname, rel), 'utf8');
}

function test(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      throw new Error('Use testAsync for async tests');
    }
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${name}: ${err.message}`);
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ ${name}: ${err.message}`);
  }
}

function section(title) {
  console.log(`\n${title}`);
}

function expectThrow(fn, match) {
  let threw = false;
  try {
    fn();
  } catch (err) {
    threw = true;
    if (match) assert.match(String(err.message), match);
  }
  assert.ok(threw, 'expected throw');
}

(async () => {
  section('POSITIVE — Development (Gmail) presets & payload');
  test('POS-Gmail-1: development preset host/port/protocol', () => {
    const p = getSmtpPreset('development');
    assert.strictEqual(p.host, 'smtp.gmail.com');
    assert.strictEqual(p.port, '587');
    assert.strictEqual(p.secure, 'false');
    assert.strictEqual(p.usernameLabel, 'SMTP username');
    assert.strictEqual(p.passwordLabel, 'SMTP password');
  });

  test('POS-Gmail-2: valid Gmail save payload normalizes', () => {
    const n = validateSmtpSavePayload({
      environment: 'development',
      host: 'smtp.gmail.com',
      port: '587',
      user: 'dev@gmail.com',
      pass: 'app-password-here',
      from: 'noreply@tiemac.com',
      secure: 'false',
    });
    assert.strictEqual(n.environment, 'development');
    assert.strictEqual(n.host, 'smtp.gmail.com');
    assert.strictEqual(n.user, 'dev@gmail.com');
    assert.strictEqual(n.pass, 'app-password-here');
    assert.strictEqual(n.secure, 'false');
  });

  test('POS-Gmail-3: Gmail password maps to smtp_pass key only', () => {
    assert.strictEqual(CONFIG_KEYS.SMTP_PASS, 'smtp_pass');
  });

  test('POS-Gmail-4: STARTTLS transport options for Gmail 587', () => {
    const opts = buildNodemailerTransportOptions({
      host: 'smtp.gmail.com', port: '587', user: 'a@gmail.com', pass: 'x', secure: 'false',
    });
    assert.strictEqual(opts.secure, false);
    assert.strictEqual(opts.requireTLS, true);
    assert.strictEqual(opts.port, 587);
  });

  section('POSITIVE — Production (Brevo) presets & payload');
  test('POS-Brevo-1: production preset host/port/protocol', () => {
    const p = getSmtpPreset('production');
    assert.strictEqual(p.host, 'smtp-relay.brevo.com');
    assert.strictEqual(p.port, '587');
    assert.strictEqual(p.secure, 'false');
    assert.strictEqual(p.usernameLabel, 'Brevo Login');
    assert.match(p.passwordLabel, /Brevo SMTP Key/);
  });

  test('POS-Brevo-2: valid Brevo save payload normalizes', () => {
    const n = validateSmtpSavePayload({
      environment: 'production',
      host: 'smtp-relay.brevo.com',
      port: 587,
      user: '97f91e001@smtp-brevo.com',
      pass: 'xsmtpsib-key',
      from: 'noreply@tiemac.com',
      secure: false,
    });
    assert.strictEqual(n.environment, 'production');
    assert.strictEqual(n.host, 'smtp-relay.brevo.com');
    assert.strictEqual(n.user, '97f91e001@smtp-brevo.com');
    assert.strictEqual(n.port, '587');
    assert.strictEqual(n.secure, 'false');
  });

  test('POS-Brevo-3: Brevo SMTP key also maps to smtp_pass (no schema change)', () => {
    assert.strictEqual(CONFIG_KEYS.SMTP_PASS, 'smtp_pass');
    assert.ok(!('SMTP_KEY' in CONFIG_KEYS));
  });

  test('POS-Brevo-4: host inference from Brevo / Sendinblue', () => {
    assert.strictEqual(inferSmtpEnvironmentFromHost('smtp-relay.brevo.com'), 'production');
    assert.strictEqual(inferSmtpEnvironmentFromHost('smtp-relay.sendinblue.com'), 'production');
  });

  test('POS-Update-1: update without password allowed when requirePassword=false', () => {
    const n = validateSmtpSavePayload({
      environment: 'production',
      host: 'smtp-relay.brevo.com',
      user: '97f91e001@smtp-brevo.com',
      // no pass
    }, { requirePassword: false });
    assert.strictEqual(n.pass, undefined);
  });

  test('POS-SSL-1: SSL/TLS 465 transport options', () => {
    const opts = buildNodemailerTransportOptions({
      host: 'smtp-relay.brevo.com', port: '465', user: 'u', pass: 'p', secure: 'true',
    });
    assert.strictEqual(opts.secure, true);
    assert.strictEqual(opts.requireTLS, false);
    assert.strictEqual(opts.port, 465);
  });

  section('NEGATIVE — invalid environment / missing fields');
  test('NEG-Env-1: reject staging environment', () => {
    expectThrow(
      () => validateSmtpSavePayload({ environment: 'staging', host: 'x', user: 'u', pass: 'p' }),
      /environment must be development or production/,
    );
  });

  test('NEG-Env-2: resolveSmtpEnvironment rejects junk', () => {
    expectThrow(() => resolveSmtpEnvironment({ environment: 'qa' }), /environment must be/);
  });

  test('NEG-Host-1: reject empty host', () => {
    expectThrow(
      () => validateSmtpSavePayload({ environment: 'development', user: 'a@gmail.com', pass: 'x' }),
      /SMTP server \(host\) is required/i,
    );
  });

  test('NEG-User-1: reject empty username (Gmail wording)', () => {
    expectThrow(
      () => validateSmtpSavePayload({
        environment: 'development', host: 'smtp.gmail.com', user: '  ', pass: 'x',
      }),
      /SMTP username is required/,
    );
  });

  test('NEG-User-2: reject empty username (Brevo wording)', () => {
    expectThrow(
      () => validateSmtpSavePayload({
        environment: 'production', host: 'smtp-relay.brevo.com', user: '', pass: 'x',
      }),
      /Brevo Login/,
    );
  });

  test('NEG-Pass-1: first save without password rejected', () => {
    expectThrow(
      () => validateSmtpSavePayload({
        environment: 'development', host: 'smtp.gmail.com', user: 'a@gmail.com',
      }, { requirePassword: true }),
      /SMTP password is required on first save/,
    );
  });

  test('NEG-Pass-2: first Brevo save without SMTP key rejected', () => {
    expectThrow(
      () => validateSmtpSavePayload({
        environment: 'production', host: 'smtp-relay.brevo.com', user: 'u@smtp-brevo.com',
      }, { requirePassword: true }),
      /Brevo SMTP Key is required on first save/,
    );
  });

  test('NEG-Port-1: reject invalid port', () => {
    expectThrow(
      () => validateSmtpSavePayload({
        environment: 'development',
        host: 'smtp.gmail.com',
        user: 'a@gmail.com',
        pass: 'x',
        port: '99999',
      }),
      /port must be a number/,
    );
  });

  test('NEG-Port-2: reject non-numeric port', () => {
    expectThrow(
      () => validateSmtpSavePayload({
        environment: 'development',
        host: 'smtp.gmail.com',
        user: 'a@gmail.com',
        pass: 'x',
        port: 'abc',
      }),
      /port must be a number/,
    );
  });

  test('NEG-Secure-1: reject invalid secure value', () => {
    expectThrow(
      () => validateSmtpSavePayload({
        environment: 'development',
        host: 'smtp.gmail.com',
        user: 'a@gmail.com',
        pass: 'x',
        secure: 'maybe',
      }),
      /secure must be true\/false/,
    );
  });

  test('NEG-From-1: reject invalid from email', () => {
    expectThrow(
      () => validateSmtpSavePayload({
        environment: 'development',
        host: 'smtp.gmail.com',
        user: 'a@gmail.com',
        pass: 'x',
        from: 'not-an-email',
      }),
      /From address must be a valid email/,
    );
  });

  test('NEG-Normalize-1: unknown environment string returns null', () => {
    assert.strictEqual(normalizeSmtpEnvironment('prod'), null);
    assert.strictEqual(normalizeSmtpEnvironment(null), null);
  });

  section('POSITIVE/NEGATIVE — connection test result shape');
  await testAsync('NEG-Conn-1: verify failure returns ok:false (unreachable host)', async () => {
    const result = await testSmtpConnection({
      host: '127.0.0.1',
      port: '1',
      user: 'nobody',
      pass: 'bad',
      secure: 'false',
    });
    assert.strictEqual(result.ok, false);
    assert.ok(result.error);
    assert.ok(result.testedAt);
  });

  test('POS-Clear-1: clear key list includes environment + connection status', () => {
    const keys = getSmtpConfigKeysToClear(CONFIG_KEYS);
    assert.ok(keys.includes(CONFIG_KEYS.SMTP_ENVIRONMENT));
    assert.ok(keys.includes(CONFIG_KEYS.SMTP_PASS));
    assert.ok(keys.includes('smtp_connection_status'));
  });

  section('UI / API wiring (document UI-* and BE-* requirements)');
  test('UI-1..UI-11: admin panel wires mode toggle, labels, wiper, buttons', () => {
    const admin = read('../../../client/src/views/subscription/PlatformAdminSubscription.vue');
    assert.ok(admin.includes('Development (Gmail)'));
    assert.ok(admin.includes('Production (Brevo)'));
    assert.ok(admin.includes('smtp-relay.brevo.com'));
    assert.ok(admin.includes('smtp.gmail.com'));
    assert.ok(admin.includes('Brevo Login'));
    assert.ok(admin.includes('Brevo SMTP Key value (Master Password)'));
    assert.ok(admin.includes('97f91e001@smtp-brevo.com'));
    assert.ok(admin.includes('wipeCredentials'));
    assert.ok(admin.includes('clearSmtpCredentials'));
    assert.ok(admin.includes('Save SMTP Config'));
    assert.ok(admin.includes('Clear / Switch account'));
    assert.ok(admin.includes('canManageSmtp'));
    assert.ok(admin.includes('smtpConnection.ok'));
  });

  test('UI client validation blocks incomplete first save', () => {
    const admin = read('../../../client/src/views/subscription/PlatformAdminSubscription.vue');
    assert.ok(admin.includes('SMTP server is required'));
    assert.ok(admin.includes('Brevo Login is required'));
    assert.ok(admin.includes('Brevo SMTP Key is required on first save'));
  });

  test('BE routes use validateSmtpSavePayload + clear keys helper', () => {
    const src = read('../routes/configRoutes.js');
    assert.ok(src.includes('validateSmtpSavePayload'));
    assert.ok(src.includes('getSmtpConfigKeysToClear'));
    assert.ok(src.includes('requirePassword'));
  });

  test('emailService shares transport builder with connection test', () => {
    const src = read('../services/emailService.js');
    assert.ok(src.includes('buildNodemailerTransportOptions'));
  });

  test('security wiper: mode switch clears credentials in UI', () => {
    const admin = read('../../../client/src/views/subscription/PlatformAdminSubscription.vue');
    assert.ok(admin.includes('applySmtpPreset(mode, true)'));
    assert.ok(admin.includes("smtpConfig.value.user = ''"));
    assert.ok(admin.includes("smtpConfig.value.pass = ''"));
  });

  test('protocol change syncs port 465/587 in UI', () => {
    const admin = read('../../../client/src/views/subscription/PlatformAdminSubscription.vue');
    assert.ok(admin.includes("smtpConfig.value.port = '465'"));
    assert.ok(admin.includes("smtpConfig.value.port = '587'"));
  });

  console.log(`\n=== SMTP requirement cases: ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
})();

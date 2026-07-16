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
const { isLegacyBypassEnabled } = require('../services/entitlementService');
const { isJwtVerifyEnabled } = require('../services/jwtVerifyService');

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

console.log(`\n=== ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exitCode = 1;

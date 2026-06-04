/**
 * Lightweight subscription module unit tests (no DB required for core logic).
 */
const assert = require('assert');
const { maskSecret, getMasterKey } = require('../crypto/encryption');
const { listProviderTypes, getPaymentProvider } = require('../payments/registry');
const { PAYMENT_PROVIDER_TYPES, TENANT_LIFECYCLE } = require('../config');
const StripePaymentProvider = require('../payments/stripe/StripePaymentProvider');

function testMaskSecret() {
  assert.strictEqual(maskSecret('sk_test_abcdefghij'), '************ghij');
}

function testProviderRegistry() {
  const types = listProviderTypes();
  assert.ok(types.includes(PAYMENT_PROVIDER_TYPES.STRIPE));
  const provider = getPaymentProvider(PAYMENT_PROVIDER_TYPES.STRIPE);
  assert.ok(provider instanceof StripePaymentProvider);
}

function testLifecycleConstants() {
  assert.ok(TENANT_LIFECYCLE.ACTIVE);
  assert.ok(TENANT_LIFECYCLE.UNDER_REVIEW);
}

function testProviderMask() {
  const provider = new StripePaymentProvider();
  const masked = provider.maskConfiguration({
    configurationId: 'stripe_test_abcd',
    providerType: 'stripe',
    label: 'Test',
    mode: 'test',
    status: 'active',
    publishableKey: 'pk_test_12345678',
  });
  assert.ok(masked.publishableKeyMasked.includes('5678'));
}

let passed = 0;
const tests = [testMaskSecret, testProviderRegistry, testLifecycleConstants, testProviderMask];

for (const t of tests) {
  try {
    t();
    passed++;
    console.log(`✓ ${t.name}`);
  } catch (err) {
    console.error(`✗ ${t.name}:`, err.message);
    process.exitCode = 1;
  }
}

console.log(`\n${passed}/${tests.length} tests passed`);

/**
 * Ownership checks for simulation delete (align with list OR scope).
 * Run: node dashboard/server/lib/simulationDeleteOwnership.test.js
 */
const assert = require('assert');
const { assertVcppsOwnership } = require('./simulationDeleteOwnership');

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    return true;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    return false;
  }
}

let passed = 0;
let failed = 0;
function run(name, fn) {
  if (test(name, fn)) passed += 1;
  else failed += 1;
}

console.log('\nSimulation delete ownership tests\n');

run('allows delete when company matches even if user differs', () => {
  assertVcppsOwnership(
    [{ payload: { companyId: 'co-1', userId: 'other-user' } }],
    'me',
    'co-1',
  );
});

run('allows delete when user matches even if company differs', () => {
  assertVcppsOwnership(
    [{ payload: { companyId: 'other-co', userId: 'me' } }],
    'me',
    'co-1',
  );
});

run('normalizes ObjectId-like company values to string', () => {
  assertVcppsOwnership(
    [{ payload: { companyId: { toString: () => 'co-1' }, userId: 'other' } }],
    'me',
    'co-1',
  );
});

run('rejects when neither company nor user matches', () => {
  let threw = false;
  try {
    assertVcppsOwnership(
      [{ payload: { companyId: 'co-x', userId: 'u-x' } }],
      'me',
      'co-1',
    );
  } catch (err) {
    threw = err.code === 'NOT_FOUND';
  }
  assert.strictEqual(threw, true);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

/**
 * Regression tests for Recent vs Legacy simulation dashboard filtering.
 * Run: node dashboard/server/lib/simulationListHelpers.test.js
 */
const assert = require('assert');
const {
  buildLegacyVcppsFilter,
  partitionLegacyVcpps,
} = require('./simulationListHelpers');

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

console.log('\nSimulation list helper tests\n');

run('buildLegacyVcppsFilter includes company and user clauses', () => {
  const filter = buildLegacyVcppsFilter({
    companyID: 'co-1',
    userID: 'user-1',
  });
  assert.strictEqual(filter.$or.length, 4);
});

run('partitionLegacyVcpps excludes Vcpps rows that already exist in SimulationHistory', () => {
  const currentSmids = new Set(['smid-a']);
  const legacyRaw = [
    { _id: '2', payload: { simulationSMID: 'smid-a', simulationName: 'Dup' } },
    { _id: '1', payload: { simulationSMID: 'smid-b', simulationName: 'Orphan' } },
  ];
  const { legacyCount, legacyPreview } = partitionLegacyVcpps(legacyRaw, currentSmids, 50);
  assert.strictEqual(legacyCount, 1);
  assert.strictEqual(legacyPreview.length, 1);
  assert.strictEqual(legacyPreview[0].simulationSMID, 'smid-b');
  assert.strictEqual(legacyPreview[0]._isLegacy, true);
});

run('partitionLegacyVcpps dedupes multiple Vcpps docs for the same SMID', () => {
  const { legacyCount, legacyPreview } = partitionLegacyVcpps(
    [
      { _id: '10', payload: { simulationSMID: 'smid-x', status: 'created' } },
      { _id: '20', payload: { simulationSMID: 'smid-x', status: 'running' } },
    ],
    new Set(),
    50,
  );
  assert.strictEqual(legacyCount, 1);
  assert.strictEqual(legacyPreview[0].status, 'running');
});

console.log(`\n=== ${passed} passed, ${failed} failed ===\n`);
process.exit(failed > 0 ? 1 : 0);

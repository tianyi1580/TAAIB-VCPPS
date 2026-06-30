#!/usr/bin/env node
/**
 * Dry-run fragment builder against a SimulationHistory export (e.g. docu/metadata/grain).
 * Usage: node scripts/dry-run-fragment-builder.js [path-to-json]
 */
const fs = require('fs');
const path = require('path');
const { buildFragmentPlan } = require('../services/fragmentBuilder');

const inputPath = process.argv[2] || path.join(__dirname, '../../docu/metadata/grain');

function loadPayload(filePath) {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
}

function printTaskBreakdown(tasks) {
    const byType = {};
    for (const t of tasks) {
        byType[t.taskType] = (byType[t.taskType] || 0) + 1;
    }
    console.log('\nTask breakdown by type:');
    for (const [type, count] of Object.entries(byType).sort((a, b) => a[0].localeCompare(b[0]))) {
        console.log(`  ${type}: ${count}`);
    }
}

function main() {
    console.log('[dry-run] loading', inputPath);
    const started = Date.now();
    const payload = loadPayload(inputPath);

    const plan = buildFragmentPlan(payload, {
        jobId: 'dryrun_job',
        operationType: 'CREATE_AAS_SCAFFOLD',
        tenantId: payload.companyID || 'dry',
        companyId: payload.companyID || 'dry',
        vcppsId: 'dry_vcpps',
        versionId: 'v_dryrun',
    });

    console.log('\nSummary:');
    console.log(JSON.stringify(plan.summary, null, 2));
    console.log('\nProcess areas:', plan.processAreaIds.join(', ') || '(none)');
    printTaskBreakdown(plan.tasks);

    const samplePaTasks = plan.tasks.filter((t) => t.processAreaId).slice(0, 5);
    if (samplePaTasks.length) {
        console.log('\nSample PA tasks:');
        for (const t of samplePaTasks) {
            console.log(`  ${t.taskType} @ ${t.processAreaId} → ${t.status}`);
        }
    }

    console.log(`\n[dry-run] done in ${Date.now() - started}ms`);
}

main();

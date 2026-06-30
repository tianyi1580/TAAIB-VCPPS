const crypto = require('crypto');

function payloadHash(payload) {
    const json = JSON.stringify(payload ?? {});
    return crypto.createHash('sha256').update(json).digest('hex');
}

function makeJobId() {
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
    const suffix = Math.random().toString(36).slice(2, 8);
    return `aasjob_${stamp}_${suffix}`;
}

function makeVersionId() {
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
    return `v_${stamp}`;
}

function makeFragmentId() {
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
    const suffix = Math.random().toString(36).slice(2, 8);
    return `frag_${stamp}_${suffix}`;
}

function makeTaskId() {
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
    const suffix = Math.random().toString(36).slice(2, 8);
    return `task_${stamp}_${suffix}`;
}

/**
 * Extract identity fields from the Simulation Module submit body.
 * Accepts either the start-simulation "content" object or a wrapper with metadata.
 */
function extractSimulationIdentity(body) {
    const companyId = String(body?.companyID || body?.companyId || 'unknown');
    const userId = String(body?.userID || body?.userId || '');
    const simulationName = String(body?.simulationName || body?.processName || '');
    const vcppsId = simulationName
        ? simulationName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
        : 'unknown';
    const tenantId = companyId;

    return {
        tenantId,
        companyId,
        userId,
        simulationName,
        vcppsId,
        lockKey: `${tenantId}:${vcppsId}`,
    };
}

module.exports = {
    payloadHash,
    makeJobId,
    makeVersionId,
    makeFragmentId,
    makeTaskId,
    extractSimulationIdentity,
};

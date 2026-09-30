const mongoose = require('mongoose');
const SimulationHistory = require('../models/SimulationHistory');
const Vcpps = require('../models/Vcpps');
const { loadPayloadFromGridFS, deletePayloadFromGridFS } = require('../lib/simulationPayloadStore');
const { deleteSubmodel, deleteShell, toUrlSafeB64 } = require('../lib/basyxDelete');
const { assertVcppsOwnership } = require('../lib/simulationDeleteOwnership');

const INTELLIGENCE_DB = process.env.INTELLIGENCE_MONGO_DB || 'taaib';
const INTELLIGENCE_COLLECTION = process.env.INTELLIGENCE_MONGO_COLLECTION || 'modeling_context_sessions';

function sanitizeString(str) {
    return String(str || '').replace(/[^a-zA-Z0-9]/g, '');
}

function decodeSmid(smid) {
    if (!smid) return null;
    try {
        const b64 = String(smid).replace(/-/g, '+').replace(/_/g, '/');
        const pad = '='.repeat((4 - (b64.length % 4)) % 4);
        return Buffer.from(b64 + pad, 'base64').toString('utf8');
    } catch {
        return null;
    }
}

function isLegacySimulation(simulation) {
    const decoded = decodeSmid(simulation.simulationSMID);
    return !decoded || !decoded.includes('SimulationAAS/');
}

async function hydrateSimulationBundle(simulation) {
    if (!simulation?.payloadFileId) {
        return {
            metadata: simulation.metadata,
            simulationData: simulation.simulationData,
            plcs: simulation.plcs,
        };
    }
    try {
        return await loadPayloadFromGridFS(simulation.payloadFileId);
    } catch (err) {
        console.warn('[deletesimulation] GridFS rehydrate failed:', simulation.payloadFileId, err.message);
        return {
            metadata: simulation.metadata,
            simulationData: simulation.simulationData,
            plcs: simulation.plcs,
        };
    }
}

function collectBasyxTargets(simulation, bundle) {
    const shells = new Set();
    const submodels = new Set();
    const companyId = simulation.companyID;
    const simName = sanitizeString(simulation.simulationName);
    const meta = bundle?.metadata || simulation.metadata;
    const simData = Array.isArray(bundle?.simulationData) ? bundle.simulationData : [];

    if (simulation.simulationSMID) {
        shells.add(simulation.simulationSMID);
    }

    if (companyId && simName && !isLegacySimulation(simulation)) {
        shells.add(toUrlSafeB64(`https://tiemaccorporation.com/ids/ProcessAreaAAS/${companyId}_${simName}`));
        shells.add(toUrlSafeB64(`https://tiemaccorporation.com/ids/MachineryAAS/${companyId}_${simName}`));
    }

    const submodelFields = [
        'sensorSMID',
        'actuatorSMID',
        'machinarySMID',
        'processAreaSMID',
        'plcSMID',
        'vcppsPASMID',
        'vcppsMachinarySMID',
    ];
    for (const field of submodelFields) {
        if (simulation[field]) submodels.add(simulation[field]);
    }

    if (Array.isArray(meta?.submodels)) {
        for (const sm of meta.submodels) {
            const id = sm?.id;
            if (!id) continue;
            const decoded = id.includes('tiemaccorporation.com') ? id : decodeSmid(id);
            if (decoded && decoded.includes('CompanyProfile_') && !decoded.includes(`_${simName}`)) {
                continue;
            }
            submodels.add(id.includes('tiemaccorporation.com') ? toUrlSafeB64(id) : id);
        }
    }

    for (const sku of simData) {
        const skuId = sku?.id || sku?.name;
        for (const pa of sku?.productionAreas || []) {
            const paId = pa?.id || pa?.name;
            if (!paId || !companyId || !simName) continue;
            submodels.add(toUrlSafeB64(
                `https://tiemaccorporation.com/ids/Submodel/PA_${companyId}_${simName}/${String(paId).toUpperCase()}`,
            ));
        }
        if (skuId && companyId && simName) {
            submodels.add(toUrlSafeB64(
                `https://tiemaccorporation.com/ids/Submodel/BOM_${skuId}_${companyId}_${simName}`,
            ));
        }
    }

    for (const shell of shells) {
        submodels.delete(shell);
    }

    return {
        shells: [...shells].filter(Boolean),
        submodels: [...submodels].filter(Boolean),
    };
}

function collectLegacyBasyxTargets(childVcpps) {
    const shells = new Set();
    const submodels = new Set();

    for (const doc of childVcpps) {
        const payload = doc?.payload || {};
        if (payload.simulationSMID) shells.add(payload.simulationSMID);
        for (const field of ['sensorSMID', 'actuatorSMID', 'machinarySMID', 'processAreaSMID', 'plcSMID']) {
            if (payload[field]) submodels.add(payload[field]);
        }
    }

    for (const shell of shells) {
        submodels.delete(shell);
    }

    return {
        shells: [...shells].filter(Boolean),
        submodels: [...submodels].filter(Boolean),
    };
}

async function findChildVcpps(simulationSMID) {
    return Vcpps.find({ 'payload.simulationSMID': simulationSMID }).lean();
}

async function hasIntelligenceLayerSessions(vcppsIds) {
    if (!vcppsIds.length) return false;
    try {
        const db = mongoose.connection?.client?.db(INTELLIGENCE_DB);
        if (!db) return false;
        const count = await db.collection(INTELLIGENCE_COLLECTION).countDocuments({
            vcpps: { $in: vcppsIds },
        });
        return count > 0;
    } catch (err) {
        console.warn('[deletesimulation] Intelligence layer check failed:', err.message);
        return false;
    }
}

async function deleteIntelligenceLayerSessions(vcppsIds) {
    if (!vcppsIds.length) return 0;
    try {
        const db = mongoose.connection?.client?.db(INTELLIGENCE_DB);
        if (!db) return 0;
        const result = await db.collection(INTELLIGENCE_COLLECTION).deleteMany({
            vcpps: { $in: vcppsIds },
        });
        return result.deletedCount || 0;
    } catch (err) {
        console.warn('[deletesimulation] Intelligence layer session delete failed:', err.message);
        return 0;
    }
}

async function deleteVcppsStates(vcppsIds) {
    if (!vcppsIds.length) return 0;
    try {
        const col = mongoose.connection.db.collection('vcpps_states');
        const result = await col.deleteMany({ vcppsId: { $in: vcppsIds } });
        return result.deletedCount || 0;
    } catch (err) {
        console.warn('[deletesimulation] vcpps_states delete failed:', err.message);
        return 0;
    }
}

async function deleteBasyxResources(targets) {
    const warnings = [];
    let removed = 0;

    for (const submodelId of targets.submodels) {
        const result = await deleteSubmodel(submodelId);
        if (result.ok) {
            if (result.status !== 404) removed += 1;
        } else if (!result.skipped) {
            warnings.push(`submodel ${submodelId}: ${result.message || result.status}`);
        }
    }

    for (const shellId of targets.shells) {
        const result = await deleteShell(shellId);
        if (result.ok) {
            if (result.status !== 404) removed += 1;
        } else if (!result.skipped) {
            warnings.push(`shell ${shellId}: ${result.message || result.status}`);
        }
    }

    return { removed, warnings };
}

/**
 * Delete a committed simulation and all runtime children (vCPPS + BaSyx).
 * Node-RED UI will call the same handler later via dashboard/server.
 *
 * @param {object} opts
 * @param {boolean} [opts.forceRemoveIntelligenceSessions=false] — platform/super admin only;
 *   deletes modeling_context_sessions linked to child vCPPS, then proceeds.
 */
async function deleteSimulation({
    simulationSMID,
    userID,
    companyID,
    forceRemoveIntelligenceSessions = false,
} = {}) {
    const companyKey = companyID != null ? String(companyID) : null;
    const userKey = userID != null ? String(userID) : null;

    const childVcpps = await findChildVcpps(simulationSMID);
    let simulation = companyKey
        ? await SimulationHistory.findOne({
            simulationSMID,
            companyID: companyKey,
            isDraft: { $ne: true },
        }).lean()
        : null;

    // Company-scoped list shows any company sim; do not require creator match on delete.
    // If history miss (legacy / company field drift), fall back to vCPPS ownership (OR scope).
    if (!simulation) {
        if (!childVcpps.length) {
            const err = new Error('Simulation not found');
            err.code = 'NOT_FOUND';
            throw err;
        }
        assertVcppsOwnership(childVcpps, userKey, companyKey);
    }

    const vcppsIds = childVcpps
        .map((doc) => doc?.payload?.vcppsId)
        .filter(Boolean);

    // Hard block: golden Industry Starter source must be unmarked before delete (no force bypass).
    try {
        const { findTemplateBySourceSimulationSMID } = require('../subscription/services/industryTemplateService');
        const starter = await findTemplateBySourceSimulationSMID(simulationSMID);
        if (starter) {
            const err = new Error(
                `This simulation cannot be deleted because it is marked as Industry Starter ` +
                `"${starter.templateId}" (status: ${starter.status}). Unmark it in Platform Admin → Industry Starters first.`,
            );
            err.code = 'INDUSTRY_STARTER_SOURCE';
            err.templateId = starter.templateId;
            err.templateStatus = starter.status;
            throw err;
        }
    } catch (err) {
        if (err.code === 'INDUSTRY_STARTER_SOURCE') throw err;
        console.warn('[deletesimulation] Industry Starter lookup failed:', err.message);
    }

    let intelligenceSessionsRemoved = 0;
    if (await hasIntelligenceLayerSessions(vcppsIds)) {
        if (!forceRemoveIntelligenceSessions) {
            const err = new Error(
                'This simulation cannot be deleted because an Intelligence Layer modeling session is linked to one of its vCPPS instances.',
            );
            err.code = 'INTELLIGENCE_LAYER_LINKED';
            throw err;
        }
        intelligenceSessionsRemoved = await deleteIntelligenceLayerSessions(vcppsIds);
        console.log(
            `[deletesimulation] force-removed ${intelligenceSessionsRemoved} Intelligence Layer session(s) for ${simulationSMID}`,
        );
    }

    let basyxTargets;
    if (simulation) {
        const bundle = await hydrateSimulationBundle(simulation);
        basyxTargets = collectBasyxTargets(simulation, bundle);
    } else {
        basyxTargets = collectLegacyBasyxTargets(childVcpps);
    }

    const vcppsDelete = await Vcpps.deleteMany({ 'payload.simulationSMID': simulationSMID });
    const vcppsStatesRemoved = await deleteVcppsStates(vcppsIds);
    const basyx = await deleteBasyxResources(basyxTargets);

    let gatewayJobsRemoved = 0;
    try {
        const { purgeGatewayJobsForRefs } = require('./gatewayJobPurgeService');
        const simName =
            simulation?.simulationName ||
            childVcpps[0]?.payload?.simulationName ||
            childVcpps[0]?.payload?.userFriendlyName ||
            null;
        const companyForGw =
            companyKey ||
            simulation?.companyID ||
            childVcpps[0]?.payload?.companyID ||
            childVcpps[0]?.payload?.companyId ||
            null;
        const gw = await purgeGatewayJobsForRefs({
            vcppsIds,
            simulationSMID,
            simulationName: simName,
            companyID: companyForGw,
        });
        gatewayJobsRemoved = gw.deleted || 0;
        if (gatewayJobsRemoved) {
            console.log(
                `[deletesimulation] purged ${gatewayJobsRemoved} AAS gateway job(s) for ${simulationSMID}`,
            );
        }
    } catch (err) {
        console.warn('[deletesimulation] AAS gateway job cleanup failed:', err.message);
    }

    if (simulation?.payloadFileId) {
        await deletePayloadFromGridFS(simulation.payloadFileId);
    }

    let historyDelete = { deletedCount: 0 };
    if (simulation?._id) {
        historyDelete = await SimulationHistory.deleteOne({ _id: simulation._id });
    }

    return {
        deleted: historyDelete.deletedCount > 0 || vcppsDelete.deletedCount > 0,
        simulationSMID,
        simulationName: simulation?.simulationName || childVcpps[0]?.payload?.simulationName || simulationSMID,
        legacyOnly: !simulation,
        vcppsRemoved: vcppsDelete.deletedCount || 0,
        vcppsStatesRemoved,
        basyxResourcesRemoved: basyx.removed,
        gatewayJobsRemoved,
        intelligenceSessionsRemoved,
        forceRemoveIntelligenceSessions: !!forceRemoveIntelligenceSessions,
        warnings: basyx.warnings,
    };
}

module.exports = {
    deleteSimulation,
    collectBasyxTargets,
    hasIntelligenceLayerSessions,
    deleteIntelligenceLayerSessions,
};

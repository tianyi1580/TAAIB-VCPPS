const RawRequest = require('../models/RawRequest');
const Job = require('../models/Job');
const {
    payloadHash,
    makeJobId,
    makeVersionId,
    extractSimulationIdentity,
} = require('../lib/metadata');
const { scheduleFragmentation } = require('./fragmentationService');
const { saveRawPayloadToGridFS, MAX_INLINE_BYTES } = require('../lib/rawPayloadStore');

const OPERATION = 'CREATE_AAS_SCAFFOLD';

/**
 * Step 1 of the gateway pipeline:
 * - persist the exact inbound payload
 * - create a job record the UI can poll
 * Fragment builder runs asynchronously after this returns (B1).
 */
async function acceptSimulationProject(payload, receivedBy = '') {
    const identity = extractSimulationIdentity(payload);
    const jobId = makeJobId();
    const versionId = makeVersionId();
    const hash = payloadHash(payload);

    const activeJob = await Job.findOne({
        lockKey: identity.lockKey,
        status: { $in: ['RECEIVED', 'RAW_PERSISTED', 'VALIDATING', 'FRAGMENTING', 'TASKS_CREATED', 'PROJECTING', 'PARTIALLY_PROJECTED', 'RECONCILING'] },
    }).lean();

    if (activeJob) {
        const err = new Error(`An active projection job already exists for ${identity.lockKey}`);
        err.code = 'SAVE_LOCK_ACTIVE';
        err.activeJobId = activeJob._id;
        throw err;
    }

    // Mongo caps a single document at 16 MB. Stream oversized payloads to GridFS
    // and keep only a file reference inline; smaller ones stay embedded as before.
    const payloadJson = JSON.stringify(payload);
    const payloadBytes = Buffer.byteLength(payloadJson, 'utf8');
    let inlinePayload = payload;
    let payloadFileId = null;
    if (payloadBytes > MAX_INLINE_BYTES) {
        payloadFileId = await saveRawPayloadToGridFS(jobId, payloadJson);
        inlinePayload = null;
        console.log('[aas-gateway] large raw payload stored in GridFS', {
            jobId,
            payloadBytes,
            payloadFileId,
        });
    }

    await RawRequest.create({
        jobId,
        operationType: OPERATION,
        tenantId: identity.tenantId,
        companyId: identity.companyId,
        vcppsId: identity.vcppsId,
        payloadHash: hash,
        payload: inlinePayload,
        payloadFileId,
        receivedBy,
        receivedAt: new Date(),
    });

    await Job.create({
        _id: jobId,
        operationType: OPERATION,
        tenantId: identity.tenantId,
        companyId: identity.companyId,
        vcppsId: identity.vcppsId,
        simulationId: identity.simulationName,
        versionId,
        status: 'RAW_PERSISTED',
        currentStage: 'Payload stored; fragment builder queued',
        totalTasks: 0,
        completedTasks: 0,
        payloadHash: hash,
        lockKey: identity.lockKey,
        createdBy: identity.userId,
    });

    scheduleFragmentation(jobId);

    return {
        accepted: true,
        jobId,
        operationType: OPERATION,
        status: 'RAW_PERSISTED',
        statusUrl: `/api/aas-gateway/jobs/${jobId}`,
        message: 'AAS scaffold projection job accepted; fragmentation started.',
        versionId,
    };
}

module.exports = { acceptSimulationProject, OPERATION };

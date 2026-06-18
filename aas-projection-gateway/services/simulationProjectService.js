const RawRequest = require('../models/RawRequest');
const Job = require('../models/Job');
const {
    payloadHash,
    makeJobId,
    makeVersionId,
    extractSimulationIdentity,
} = require('../lib/metadata');

const OPERATION = 'CREATE_AAS_SCAFFOLD';

/**
 * Step 1 of the gateway pipeline:
 * - persist the exact inbound payload
 * - create a job record the UI can poll
 * BaSyx projection worker will be added in the next step.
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

    await RawRequest.create({
        jobId,
        operationType: OPERATION,
        tenantId: identity.tenantId,
        companyId: identity.companyId,
        vcppsId: identity.vcppsId,
        payloadHash: hash,
        payload,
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
        currentStage: 'Payload stored; BaSyx projection worker not started yet',
        totalTasks: 0,
        completedTasks: 0,
        payloadHash: hash,
        lockKey: identity.lockKey,
        createdBy: identity.userId,
    });

    return {
        accepted: true,
        jobId,
        operationType: OPERATION,
        status: 'RAW_PERSISTED',
        statusUrl: `/api/aas-gateway/jobs/${jobId}`,
        message: 'AAS scaffold projection job accepted and stored.',
        versionId,
    };
}

module.exports = { acceptSimulationProject, OPERATION };

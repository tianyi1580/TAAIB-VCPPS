const RawRequest = require('../models/RawRequest');
const Job = require('../models/Job');
const Fragment = require('../models/Fragment');
const Task = require('../models/Task');
const { buildFragmentPlan } = require('./fragmentBuilder');
const { insertFragments, insertTasks, countPlanRows, logMongoTarget } = require('../lib/persistPlan');
const { scheduleProjection } = require('./basyxProjectionService');
const { loadRawPayloadFromGridFS } = require('../lib/rawPayloadStore');

const BASYX_PROJECTION_ENABLED = String(process.env.BASYX_PROJECTION_ENABLED || 'false').toLowerCase() === 'true';

async function runFragmentation(jobId) {
    const job = await Job.findById(jobId);
    if (!job) {
        console.warn('[aas-gateway] fragmentation skipped — job not found:', jobId);
        return;
    }

    if (!['RAW_PERSISTED', 'VALIDATING', 'FRAGMENTING'].includes(job.status)) {
        return;
    }

    try {
        await Job.updateOne({ _id: jobId }, {
            $set: {
                status: 'VALIDATING',
                currentStage: 'Validating payload and extracting AAS package',
            },
        });

        const raw = await RawRequest.findOne({ jobId }).lean();
        // Payload is inline for small jobs, or in GridFS (payloadFileId) for large ones.
        const payload = raw?.payload
            ?? (raw?.payloadFileId ? await loadRawPayloadFromGridFS(raw.payloadFileId) : null);
        if (!payload) {
            throw new Error('Raw request payload not found for job');
        }

        await Job.updateOne({ _id: jobId }, {
            $set: {
                status: 'FRAGMENTING',
                currentStage: 'Building root/global and process-area fragments',
            },
        });

        const plan = buildFragmentPlan(payload, {
            jobId,
            operationType: job.operationType,
            tenantId: job.tenantId,
            companyId: job.companyId,
            vcppsId: job.vcppsId,
            versionId: job.versionId,
        });

        await Fragment.deleteMany({ jobId });
        await Task.deleteMany({ jobId });

        await insertFragments(plan.fragments);
        await insertTasks(plan.tasks);

        const { fragmentCount, taskCount } = await countPlanRows(jobId);
        if (fragmentCount !== plan.fragments.length) {
            throw new Error(`Fragment count in Mongo mismatch: expected ${plan.fragments.length}, found ${fragmentCount}`);
        }
        if (taskCount !== plan.tasks.length) {
            throw new Error(`Task count in Mongo mismatch: expected ${plan.tasks.length}, found ${taskCount}`);
        }

        logMongoTarget('fragmentation persisted', jobId, {
            fragments: fragmentCount,
            tasks: taskCount,
        });

        const stage = BASYX_PROJECTION_ENABLED
            ? 'Fragments and tasks created; BaSyx projection pending'
            : 'Fragments and tasks created (B1 — BaSyx projection disabled)';

        await Job.updateOne({ _id: jobId }, {
            $set: {
                status: 'TASKS_CREATED',
                currentStage: stage,
                totalTasks: plan.tasks.length,
                completedTasks: 0,
                failedRetryableTasks: 0,
                failedTerminalTasks: 0,
                processAreaCount: plan.processAreaIds.length,
            },
        });

        console.log('[aas-gateway] fragmentation complete', {
            jobId,
            ...plan.summary,
        });

        if (BASYX_PROJECTION_ENABLED) {
            scheduleProjection(jobId);
        }
    } catch (err) {
        console.error('[aas-gateway] fragmentation failed:', jobId, err);
        await Job.updateOne({ _id: jobId }, {
            $set: {
                status: 'FAILED_TERMINAL',
                currentStage: `Fragmentation failed: ${err.message}`,
            },
            $push: {
                errors: {
                    stage: 'FRAGMENTING',
                    message: err.message,
                    at: new Date(),
                },
            },
        });
    }
}

function scheduleFragmentation(jobId) {
    setImmediate(() => {
        runFragmentation(jobId).catch((err) => {
            console.error('[aas-gateway] unhandled fragmentation error:', jobId, err);
        });
    });
}

module.exports = {
    runFragmentation,
    scheduleFragmentation,
    BASYX_PROJECTION_ENABLED,
};

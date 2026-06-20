const RawRequest = require('../models/RawRequest');
const Job = require('../models/Job');
const Fragment = require('../models/Fragment');
const Task = require('../models/Task');
const { buildFragmentPlan } = require('./fragmentBuilder');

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
        if (!raw?.payload) {
            throw new Error('Raw request payload not found for job');
        }

        await Job.updateOne({ _id: jobId }, {
            $set: {
                status: 'FRAGMENTING',
                currentStage: 'Building root/global and process-area fragments',
            },
        });

        const plan = buildFragmentPlan(raw.payload, {
            jobId,
            operationType: job.operationType,
            tenantId: job.tenantId,
            companyId: job.companyId,
            vcppsId: job.vcppsId,
            versionId: job.versionId,
        });

        await Fragment.deleteMany({ jobId });
        await Task.deleteMany({ jobId });

        if (plan.fragments.length) {
            const fragResult = await Fragment.insertMany(plan.fragments, { ordered: false });
            if (fragResult.length !== plan.fragments.length) {
                throw new Error(`Fragment persist mismatch: expected ${plan.fragments.length}, inserted ${fragResult.length}`);
            }
        }
        if (plan.tasks.length) {
            try {
                const taskResult = await Task.insertMany(plan.tasks, { ordered: false });
                if (taskResult.length !== plan.tasks.length) {
                    throw new Error(`Task persist mismatch: expected ${plan.tasks.length}, inserted ${taskResult.length}`);
                }
            } catch (taskErr) {
                console.error('[aas-gateway] Task.insertMany failed:', taskErr.message);
                if (taskErr.writeErrors) {
                    console.error('[aas-gateway] Task writeErrors sample:', taskErr.writeErrors.slice(0, 3));
                }
                throw taskErr;
            }
        }

        const persistedTaskCount = await Task.countDocuments({ jobId });
        if (persistedTaskCount !== plan.tasks.length) {
            throw new Error(`Task count in Mongo mismatch: expected ${plan.tasks.length}, found ${persistedTaskCount}`);
        }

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

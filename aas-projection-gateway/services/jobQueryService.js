const Job = require('../models/Job');
const Task = require('../models/Task');
const Fragment = require('../models/Fragment');
const { BASYX_PROJECTION_ENABLED } = require('./basyxProjectionService');

function percentComplete(job) {
    if (!job.totalTasks) return 0;
    return Math.round((job.completedTasks / job.totalTasks) * 1000) / 10;
}

async function getJobStatus(jobId) {
    const job = await Job.findById(jobId).lean();
    if (!job) return null;

    const tasks = await Task.find({ jobId })
        .select('processAreaId taskType status lastError updatedAt')
        .lean();

    const processAreaMap = new Map();
    for (const t of tasks) {
        if (!t.processAreaId) continue;
        const key = `${t.processAreaId}:${t.taskType}`;
        if (!processAreaMap.has(key)) {
            processAreaMap.set(key, {
                processAreaId: t.processAreaId,
                taskType: t.taskType,
                status: t.status,
            });
        }
    }
    const processAreas = [...processAreaMap.values()];

    const [tasksInDb, fragmentsInDb] = await Promise.all([
        Task.countDocuments({ jobId }),
        Fragment.countDocuments({ jobId }),
    ]);

    return {
        jobId: job._id,
        operationType: job.operationType,
        tenantId: job.tenantId,
        companyId: job.companyId,
        vcppsId: job.vcppsId,
        versionId: job.versionId,
        status: job.status,
        currentStage: job.currentStage,
        totalTasks: job.totalTasks,
        completedTasks: job.completedTasks,
        failedRetryableTasks: job.failedRetryableTasks,
        failedTerminalTasks: job.failedTerminalTasks,
        pendingTasks: Math.max(0, job.totalTasks - job.completedTasks - job.failedRetryableTasks - job.failedTerminalTasks),
        percentComplete: percentComplete(job),
        processAreaCount: job.processAreaCount,
        tasksInDb,
        fragmentsInDb,
        basyxProjectionEnabled: BASYX_PROJECTION_ENABLED,
        processAreas,
        errors: job.errors || [],
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        completedAt: job.completedAt,
    };
}

module.exports = { getJobStatus };

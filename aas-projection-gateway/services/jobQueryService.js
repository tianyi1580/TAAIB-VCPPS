const Job = require('../models/Job');
const Task = require('../models/Task');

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

    const processAreas = tasks
        .filter((t) => t.processAreaId)
        .map((t) => ({
            processAreaId: t.processAreaId,
            taskType: t.taskType,
            status: t.status,
        }));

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
        processAreas,
        errors: job.errors || [],
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        completedAt: job.completedAt,
    };
}

module.exports = { getJobStatus };

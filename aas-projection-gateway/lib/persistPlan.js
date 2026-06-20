const mongoose = require('mongoose');
const Fragment = require('../models/Fragment');
const Task = require('../models/Task');

/**
 * Persist fragments via Mongoose (works in production today).
 */
async function insertFragments(fragments) {
    if (!fragments.length) return 0;
    const result = await Fragment.insertMany(fragments, { ordered: false });
    if (result.length !== fragments.length) {
        throw new Error(`Fragment persist mismatch: expected ${fragments.length}, inserted ${result.length}`);
    }
    return result.length;
}

/**
 * Persist tasks via native MongoDB driver (bypasses Mongoose document casting).
 * Payload lives in aas_gateway_fragments; tasks reference fragmentId only.
 */
async function insertTasks(tasks) {
    if (!tasks.length) return 0;

    const coll = Task.collection;
    const stamp = new Date();
    const docs = tasks.map((t) => ({
        _id: t._id,
        jobId: t.jobId,
        operationType: t.operationType,
        targetSystem: t.targetSystem || 'BASYX',
        taskType: t.taskType,
        fragmentId: t.fragmentId || '',
        targetIdShort: t.targetIdShort || '',
        tenantId: t.tenantId || '',
        companyId: t.companyId || '',
        vcppsId: t.vcppsId || '',
        versionId: t.versionId || '',
        processAreaId: t.processAreaId || '',
        status: t.status || 'PENDING',
        priority: t.priority ?? 50,
        dependsOn: Array.isArray(t.dependsOn) ? t.dependsOn : [],
        attemptCount: t.attemptCount ?? 0,
        maxAttempts: t.maxAttempts ?? 4,
        nextRetryAt: t.nextRetryAt ?? null,
        idempotencyKey: t.idempotencyKey || '',
        lastError: t.lastError ?? null,
        createdAt: stamp,
        updatedAt: stamp,
    }));

    let insertedCount;
    try {
        const result = await coll.insertMany(docs, { ordered: false });
        insertedCount = result.insertedCount ?? Object.keys(result.insertedIds || {}).length;
    } catch (err) {
        const partial = err.result?.insertedCount ?? Object.keys(err.result?.insertedIds || {}).length;
        if (partial || err.writeErrors?.length) {
            console.error('[aas-gateway] Task native insert failure:', {
                insertedCount: partial,
                writeErrors: err.writeErrors?.slice(0, 3),
                message: err.message,
            });
        }
        throw err;
    }

    if (insertedCount !== tasks.length) {
        throw new Error(`Task persist mismatch: expected ${tasks.length}, inserted ${insertedCount}`);
    }

    const jobId = tasks[0]?.jobId;
    if (jobId) {
        const verified = await coll.countDocuments({ jobId });
        if (verified !== tasks.length) {
            throw new Error(`Task native verify failed for ${jobId}: expected ${tasks.length}, counted ${verified}`);
        }
    }

    return insertedCount;
}

async function countPlanRows(jobId) {
    const [fragmentCount, taskCount] = await Promise.all([
        Fragment.countDocuments({ jobId }),
        Task.countDocuments({ jobId }),
    ]);
    return { fragmentCount, taskCount };
}

function logMongoTarget(label, jobId, counts) {
    const { host, name } = mongoose.connection;
    console.log(`[aas-gateway] ${label}`, {
        jobId,
        mongoHost: host,
        mongoDb: name,
        fragmentCollection: Fragment.collection.collectionName,
        taskCollection: Task.collection.collectionName,
        ...counts,
    });
}

module.exports = {
    insertFragments,
    insertTasks,
    countPlanRows,
    logMongoTarget,
};

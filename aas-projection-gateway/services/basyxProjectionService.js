const Job = require('../models/Job');
const Task = require('../models/Task');
const Fragment = require('../models/Fragment');
const {
    upsertShell,
    upsertSubmodel,
    upsertSubmodelElement,
    upsertConceptDescriptions,
} = require('../lib/basyxClient');

const BASYX_PROJECTION_ENABLED = String(process.env.BASYX_PROJECTION_ENABLED || 'false').toLowerCase() === 'true';
const PROJECTION_CONCURRENCY = Math.max(1, Number(process.env.BASYX_PROJECTION_CONCURRENCY || 3));
const RETRY_DELAY_MS = Math.max(1000, Number(process.env.BASYX_RETRY_DELAY_MS || 5000));

async function syncJobCounters(jobId) {
    const [completed, failedRetry, failedTerminal] = await Promise.all([
        Task.countDocuments({ jobId, status: 'COMPLETED' }),
        Task.countDocuments({ jobId, status: 'FAILED_RETRYABLE' }),
        Task.countDocuments({ jobId, status: 'FAILED_TERMINAL' }),
    ]);
    await Job.updateOne({ _id: jobId }, {
        $set: {
            completedTasks: completed,
            failedRetryableTasks: failedRetry,
            failedTerminalTasks: failedTerminal,
        },
    });
    return { completed, failedRetry, failedTerminal };
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function isDependencyMet(task, completedIds) {
    return (task.dependsOn || []).every((depId) => completedIds.has(depId));
}

/** ms until the soonest FAILED_RETRYABLE task is eligible again, or null if none. */
function msUntilNextRetry(allTasks, now) {
    const waits = allTasks
        .filter((t) => t.status === 'FAILED_RETRYABLE' && t.nextRetryAt)
        .map((t) => new Date(t.nextRetryAt).getTime() - now.getTime());
    if (!waits.length) return null;
    return Math.max(0, Math.min(...waits));
}

function findRunnableTasks(allTasks, now) {
    const completedIds = new Set(
        allTasks.filter((t) => t.status === 'COMPLETED').map((t) => t._id),
    );

    return allTasks
        .filter((task) => {
            if (!isDependencyMet(task, completedIds)) return false;
            if (task.status === 'PENDING') return true;
            if (task.status === 'FAILED_RETRYABLE') {
                if (!task.nextRetryAt) return true;
                return new Date(task.nextRetryAt) <= now;
            }
            return false;
        })
        .sort((a, b) => (a.priority ?? 50) - (b.priority ?? 50));
}

async function projectFragment(task, fragment) {
    const payload = fragment?.fragmentPayload;
    if (!payload) {
        throw new Error(`Fragment payload missing for task ${task._id}`);
    }

    switch (task.taskType) {
        case 'ROOT_AAS_SHELL':
            await upsertShell(payload);
            return;
        case 'GLOBAL_CONCEPT_DESCRIPTIONS':
            await upsertConceptDescriptions(payload.conceptDescriptions || []);
            return;
        default:
            // Per-process-area chunks carry the whole submodel with a single PA element.
            // Merge that element into the (already-created) submodel instead of doing a
            // full submodel PUT, which would overwrite sibling PAs (e.g. P2 wiping P1).
            if (typeof task.taskType === 'string' && task.taskType.startsWith('PROCESS_AREA_')) {
                const element = (payload.submodelElements || [])[0];
                if (!element) {
                    throw new Error(`PA chunk fragment has no submodel element for task ${task._id}`);
                }
                await upsertSubmodelElement(payload.id, element);
                return;
            }
            await upsertSubmodel(payload);
    }
}

async function executeTask(task) {
    await Task.updateOne({ _id: task._id }, {
        $set: { status: 'IN_PROGRESS', lastError: null },
    });

    const fragment = await Fragment.findById(task.fragmentId).lean();
    await projectFragment(task, fragment);

    await Task.updateOne({ _id: task._id }, {
        $set: {
            status: 'COMPLETED',
            lastError: null,
            updatedAt: new Date(),
        },
    });
}

async function failTask(task, err) {
    const attemptCount = (task.attemptCount ?? 0) + 1;
    const maxAttempts = task.maxAttempts ?? 4;
    const message = err?.message || String(err);
    const retryable = attemptCount < maxAttempts;

    await Task.updateOne({ _id: task._id }, {
        $set: {
            status: retryable ? 'FAILED_RETRYABLE' : 'FAILED_TERMINAL',
            attemptCount,
            lastError: message,
            nextRetryAt: retryable ? new Date(Date.now() + RETRY_DELAY_MS * attemptCount) : null,
            updatedAt: new Date(),
        },
    });

    return retryable;
}

async function runWithConcurrency(items, limit, worker) {
    let index = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) || 1 }, async () => {
        while (index < items.length) {
            const current = index;
            index += 1;
            await worker(items[current]);
        }
    });
    await Promise.all(runners);
}

async function failBlockedTasks(jobId) {
    const allTasks = await Task.find({ jobId }).lean();
    const failedTerminalIds = new Set(
        allTasks.filter((t) => t.status === 'FAILED_TERMINAL').map((t) => t._id),
    );

    for (const task of allTasks) {
        if (!['PENDING', 'FAILED_RETRYABLE'].includes(task.status)) continue;
        const blocked = (task.dependsOn || []).some((dep) => failedTerminalIds.has(dep));
        if (!blocked) continue;
        await Task.updateOne({ _id: task._id }, {
            $set: {
                status: 'FAILED_TERMINAL',
                lastError: 'Blocked by failed prerequisite task',
            },
        });
    }
}

async function processAllTasks(jobId) {
    const maxRounds = 10000;
    for (let round = 0; round < maxRounds; round++) {
        const allTasks = await Task.find({ jobId }).lean();
        const now = new Date();
        const runnable = findRunnableTasks(allTasks, now);

        if (!runnable.length) {
            // Nothing runnable right now. If tasks are only waiting on a retry timer,
            // sleep until the soonest retry and keep going instead of finishing as
            // PARTIALLY_PROJECTED (per-task maxAttempts still bounds the total work).
            const waitMs = msUntilNextRetry(allTasks, now);
            if (waitMs != null) {
                await sleep(Math.min(Math.max(waitMs, 500), 30000));
                continue;
            }
            break;
        }

        await runWithConcurrency(runnable, PROJECTION_CONCURRENCY, async (task) => {
            try {
                await executeTask(task);
            } catch (err) {
                console.error('[aas-gateway] task projection failed:', task._id, task.taskType, err.message);
                await failTask(task, err);
            }
        });

        await syncJobCounters(jobId);
    }

    await failBlockedTasks(jobId);
    await syncJobCounters(jobId);
}

async function finalizeJob(jobId) {
    const counts = await syncJobCounters(jobId);
    const job = await Job.findById(jobId).lean();
    const total = job?.totalTasks ?? 0;

    if (counts.failedTerminal > 0) {
        await Job.updateOne({ _id: jobId }, {
            $set: {
                status: 'FAILED_TERMINAL',
                currentStage: `BaSyx projection failed: ${counts.failedTerminal} terminal task failure(s)`,
            },
            $push: {
                errors: {
                    stage: 'PROJECTING',
                    message: `${counts.failedTerminal} task(s) failed terminally`,
                    at: new Date(),
                },
            },
        });
        return;
    }

    if (counts.completed === total && total > 0) {
        await Job.updateOne({ _id: jobId }, {
            $set: {
                status: 'COMPLETED',
                currentStage: 'BaSyx projection completed',
                completedAt: new Date(),
            },
        });
        console.log('[aas-gateway] projection complete', { jobId, completedTasks: counts.completed });
        return;
    }

    if (counts.failedRetry > 0) {
        await Job.updateOne({ _id: jobId }, {
            $set: {
                status: 'PARTIALLY_PROJECTED',
                currentStage: `${counts.failedRetry} task(s) waiting for retry`,
            },
        });
        return;
    }

    await Job.updateOne({ _id: jobId }, {
        $set: {
            status: 'FAILED_TERMINAL',
            currentStage: `BaSyx projection incomplete: ${counts.completed}/${total} tasks completed`,
        },
    });
}

async function runProjection(jobId) {
    if (!BASYX_PROJECTION_ENABLED) return;

    const job = await Job.findById(jobId);
    if (!job) {
        console.warn('[aas-gateway] projection skipped — job not found:', jobId);
        return;
    }
    if (job.status !== 'TASKS_CREATED') {
        return;
    }

    try {
        await Job.updateOne({ _id: jobId }, {
            $set: {
                status: 'PROJECTING',
                currentStage: 'Projecting fragments to BaSyx',
            },
        });

        console.log('[aas-gateway] projection started', { jobId, totalTasks: job.totalTasks });

        await processAllTasks(jobId);
        await finalizeJob(jobId);
    } catch (err) {
        console.error('[aas-gateway] projection failed:', jobId, err);
        await Job.updateOne({ _id: jobId }, {
            $set: {
                status: 'FAILED_TERMINAL',
                currentStage: `BaSyx projection failed: ${err.message}`,
            },
            $push: {
                errors: {
                    stage: 'PROJECTING',
                    message: err.message,
                    at: new Date(),
                },
            },
        });
    }
}

function scheduleProjection(jobId) {
    if (!BASYX_PROJECTION_ENABLED) return;
    setImmediate(() => {
        runProjection(jobId).catch((err) => {
            console.error('[aas-gateway] unhandled projection error:', jobId, err);
        });
    });
}

module.exports = {
    runProjection,
    scheduleProjection,
    BASYX_PROJECTION_ENABLED,
};

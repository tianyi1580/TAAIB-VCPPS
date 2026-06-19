const crypto = require('crypto');
const { extractAasPackage, listProcessAreaIds } = require('../lib/aasPackage');
const { makeFragmentId, makeTaskId } = require('../lib/metadata');

const CHUNKABLE_SUBMODELS = new Set(['Sensors', 'Actuators', 'Machinary']);

function fragmentHash(payload) {
    return crypto.createHash('sha256').update(JSON.stringify(payload ?? {})).digest('hex');
}

function cloneSubmodelShell(sm) {
    return {
        ...sm,
        submodelElements: [],
    };
}

function chunkSubmodelPerProcessArea(sm) {
    const elements = sm?.submodelElements || [];
    return elements.map((paElem) => ({
        processAreaId: String(paElem.idShort || ''),
        fragmentPayload: {
            ...sm,
            submodelElements: [paElem],
        },
    }));
}

/**
 * Pure function: inbound save body → fragments + tasks (no Mongo).
 */
function buildFragmentPlan(inboundPayload, context) {
    const aasPackage = extractAasPackage(inboundPayload);
    const {
        jobId,
        operationType,
        tenantId,
        companyId,
        vcppsId,
        versionId,
    } = context;

    const fragments = [];
    const tasks = [];
    const indexTaskIds = [];

    const pushFragmentTask = ({
        fragmentType,
        fragmentPayload,
        taskType,
        processAreaId = '',
        targetIdShort = '',
        priority = 50,
        dependsOn = [],
    }) => {
        const fragmentId = makeFragmentId();
        const taskId = makeTaskId();
        const hash = fragmentHash(fragmentPayload);

        fragments.push({
            _id: fragmentId,
            jobId,
            operationType,
            tenantId,
            companyId,
            vcppsId,
            versionId,
            fragmentType,
            processAreaId,
            targetIdShort,
            fragmentHash: hash,
            fragmentPayload,
        });

        const idempotencyKey = [
            tenantId,
            companyId,
            vcppsId,
            versionId,
            operationType,
            'BASYX',
            taskType,
            processAreaId,
            targetIdShort,
        ].filter(Boolean).join(':');

        tasks.push({
            _id: taskId,
            jobId,
            operationType,
            targetSystem: 'BASYX',
            taskType,
            fragmentId,
            tenantId,
            companyId,
            vcppsId,
            versionId,
            processAreaId,
            targetIdShort,
            status: 'PENDING',
            priority,
            dependsOn,
            attemptCount: 0,
            maxAttempts: 4,
            idempotencyKey,
            fragmentPayload,
        });

        return taskId;
    };

    for (const shell of aasPackage.assetAdministrationShells || []) {
        pushFragmentTask({
            fragmentType: 'ROOT_AAS_SHELL',
            fragmentPayload: shell,
            taskType: 'ROOT_AAS_SHELL',
            targetIdShort: shell?.idShort || '',
            priority: 10,
        });
    }

    if (Array.isArray(aasPackage.conceptDescriptions) && aasPackage.conceptDescriptions.length) {
        pushFragmentTask({
            fragmentType: 'GLOBAL_CONCEPT_DESCRIPTIONS',
            fragmentPayload: { conceptDescriptions: aasPackage.conceptDescriptions },
            taskType: 'GLOBAL_CONCEPT_DESCRIPTIONS',
            priority: 15,
        });
    }

    for (const sm of aasPackage.submodels || []) {
        const idShort = sm?.idShort || 'Submodel';

        if (CHUNKABLE_SUBMODELS.has(idShort)) {
            const indexTaskId = pushFragmentTask({
                fragmentType: `${idShort}_INDEX`,
                fragmentPayload: cloneSubmodelShell(sm),
                taskType: `GLOBAL_${idShort}_INDEX`,
                targetIdShort: idShort,
                priority: 25,
            });
            indexTaskIds.push(indexTaskId);

            for (const chunk of chunkSubmodelPerProcessArea(sm)) {
                pushFragmentTask({
                    fragmentType: `PROCESS_AREA_${idShort}`,
                    fragmentPayload: chunk.fragmentPayload,
                    taskType: `PROCESS_AREA_${idShort}`,
                    processAreaId: chunk.processAreaId,
                    targetIdShort: idShort,
                    priority: 50,
                    dependsOn: [indexTaskId],
                });
            }
            continue;
        }

        if (idShort === 'ProcessAreas') {
            const indexTaskId = pushFragmentTask({
                fragmentType: 'GLOBAL_PROCESS_AREA_INDEX',
                fragmentPayload: cloneSubmodelShell(sm),
                taskType: 'GLOBAL_PROCESS_AREA_INDEX',
                targetIdShort: idShort,
                priority: 20,
            });

            for (const chunk of chunkSubmodelPerProcessArea(sm)) {
                pushFragmentTask({
                    fragmentType: 'PROCESS_AREA_SCAFFOLD',
                    fragmentPayload: chunk.fragmentPayload,
                    taskType: 'PROCESS_AREA_SCAFFOLD',
                    processAreaId: chunk.processAreaId,
                    targetIdShort: idShort,
                    priority: 45,
                    dependsOn: [indexTaskId],
                });
            }
            continue;
        }

        pushFragmentTask({
            fragmentType: 'ROOT_SUBMODEL',
            fragmentPayload: sm,
            taskType: 'ROOT_SUBMODEL',
            targetIdShort: idShort,
            priority: 30,
        });
    }

    const processAreaIds = listProcessAreaIds(aasPackage);

    return {
        aasPackage,
        fragments,
        tasks,
        processAreaIds,
        summary: {
            shellCount: (aasPackage.assetAdministrationShells || []).length,
            submodelCount: (aasPackage.submodels || []).length,
            fragmentCount: fragments.length,
            taskCount: tasks.length,
            processAreaCount: processAreaIds.length,
        },
    };
}

module.exports = {
    buildFragmentPlan,
    fragmentHash,
    CHUNKABLE_SUBMODELS,
};

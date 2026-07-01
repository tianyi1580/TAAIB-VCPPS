const crypto = require('crypto');
const { extractAasPackage, listProcessAreaIds } = require('../lib/aasPackage');
const { makeFragmentId, makeTaskId } = require('../lib/metadata');

// Variant A: these four global submodels are collapsed into one submodel per
// process area (ProcessArea_<PA>). Each PA submodel becomes a separate MongoDB
// document in BaSyx, so no single document hits the 16 MB BSON limit.
const PA_SOURCE_SUBMODELS = new Set(['Sensors', 'Actuators', 'Machinary', 'ProcessAreas']);

function fragmentHash(payload) {
    return crypto.createHash('sha256').update(JSON.stringify(payload ?? {})).digest('hex');
}

function smc(idShort, value) {
    return { idShort, modelType: 'SubmodelElementCollection', value };
}

/**
 * Index the PA-level top collections of a global submodel by their idShort.
 * Sensors/Actuators/Machinary: element idShort = PA id, value = machine SMCs.
 * ProcessAreas: element idShort = PA id, value = [name, skus].
 */
function indexByProcessArea(sm) {
    const map = new Map();
    for (const elem of sm?.submodelElements || []) {
        if (elem?.idShort) map.set(String(elem.idShort), elem);
    }
    return map;
}

/**
 * Build one submodel per process area (Variant A), grouped by category. Must mirror
 * the addressing the frontend writes into references (IDS.SM.processAreaSm):
 *   id      = <ProcessAreas submodel id>/<PA>
 *   idShort = ProcessArea_<PA>
 *   layout  = [name, skus, Machinary, Sensors, Actuators] (category SMC -> machine SMC -> ...)
 */
function buildProcessAreaSubmodels(aasPackage) {
    const submodels = aasPackage.submodels || [];
    const byIdShort = {};
    for (const sm of submodels) {
        if (sm?.idShort) byIdShort[sm.idShort] = sm;
    }

    const processAreasSm = byIdShort.ProcessAreas;
    const sensorsSm = byIdShort.Sensors;
    const actuatorsSm = byIdShort.Actuators;
    const machinarySm = byIdShort.Machinary;

    // Base id for per-PA submodels. Prefer the ProcessAreas submodel id so it matches
    // the frontend scheme exactly; fall back to a deterministic value otherwise.
    const baseId = processAreasSm?.id
        || sensorsSm?.id
        || actuatorsSm?.id
        || machinarySm?.id;
    if (!baseId) return [];

    // Authoritative PA list: the ProcessAreas submodel top-level elements (each is a PA).
    // Falls back to the union of the other submodels only when ProcessAreas is absent.
    const paIds = new Set();
    if (processAreasSm?.submodelElements?.length) {
        for (const elem of processAreasSm.submodelElements) {
            if (elem?.idShort) paIds.add(String(elem.idShort));
        }
    } else {
        for (const sm of [machinarySm, sensorsSm, actuatorsSm]) {
            for (const elem of sm?.submodelElements || []) {
                if (elem?.idShort) paIds.add(String(elem.idShort));
            }
        }
    }
    if (!paIds.size) return [];

    const paIndex = indexByProcessArea(processAreasSm || {});
    const machIndex = indexByProcessArea(machinarySm || {});
    const sensIndex = indexByProcessArea(sensorsSm || {});
    const actIndex = indexByProcessArea(actuatorsSm || {});

    const semanticId = processAreasSm?.semanticId;

    const result = [];
    for (const paId of [...paIds].sort()) {
        const paCollection = paIndex.get(paId);
        const elements = [];

        // name + skus (and anything else) carried over from the ProcessAreas PA collection.
        if (Array.isArray(paCollection?.value)) {
            elements.push(...paCollection.value);
        }

        elements.push(smc('Machinary', machIndex.get(paId)?.value || []));
        elements.push(smc('Sensors', sensIndex.get(paId)?.value || []));
        elements.push(smc('Actuators', actIndex.get(paId)?.value || []));

        const sm = {
            idShort: `ProcessArea_${paId}`,
            id: `${baseId}/${paId}`,
            kind: 'Instance',
            submodelElements: elements,
            modelType: 'Submodel',
        };
        if (semanticId) sm.semanticId = semanticId;

        result.push({ processAreaId: paId, submodel: sm });
    }

    return result;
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
        });

        return taskId;
    };

    const shellTaskIds = [];
    for (const shell of aasPackage.assetAdministrationShells || []) {
        const taskId = pushFragmentTask({
            fragmentType: 'ROOT_AAS_SHELL',
            fragmentPayload: shell,
            taskType: 'ROOT_AAS_SHELL',
            targetIdShort: shell?.idShort || '',
            priority: 10,
        });
        shellTaskIds.push(taskId);
    }

    if (Array.isArray(aasPackage.conceptDescriptions) && aasPackage.conceptDescriptions.length) {
        pushFragmentTask({
            fragmentType: 'GLOBAL_CONCEPT_DESCRIPTIONS',
            fragmentPayload: { conceptDescriptions: aasPackage.conceptDescriptions },
            taskType: 'GLOBAL_CONCEPT_DESCRIPTIONS',
            priority: 15,
        });
    }

    // Non-PA submodels project as-is (Nameplate, SimConfig, PLC, SKUs, vCPPS, ...).
    for (const sm of aasPackage.submodels || []) {
        const idShort = sm?.idShort || 'Submodel';
        if (PA_SOURCE_SUBMODELS.has(idShort)) continue;

        pushFragmentTask({
            fragmentType: 'ROOT_SUBMODEL',
            fragmentPayload: sm,
            taskType: 'ROOT_SUBMODEL',
            targetIdShort: idShort,
            priority: 30,
        });
    }

    // Variant A: one full submodel per process area (separate Mongo document each).
    const paSubmodels = buildProcessAreaSubmodels(aasPackage);
    for (const { processAreaId, submodel } of paSubmodels) {
        pushFragmentTask({
            fragmentType: 'PROCESS_AREA_SUBMODEL',
            fragmentPayload: submodel,
            taskType: 'PROCESS_AREA_SUBMODEL',
            processAreaId,
            targetIdShort: submodel.idShort,
            priority: 45,
            dependsOn: shellTaskIds,
        });
    }

    const processAreaIds = paSubmodels.length
        ? paSubmodels.map((p) => p.processAreaId)
        : listProcessAreaIds(aasPackage);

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
    buildProcessAreaSubmodels,
    fragmentHash,
    PA_SOURCE_SUBMODELS,
};

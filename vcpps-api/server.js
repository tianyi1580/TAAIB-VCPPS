require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const swaggerUi = require('swagger-ui-express');
const swaggerJsdoc = require('swagger-jsdoc');
const multer = require('multer');
const axios = require('axios');
const FormData = require('form-data');

const app = express();
const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI;
const API_KEY = process.env.API_KEY;
const BASYX_BASE_URL = process.env.BASYX_BASE_URL || 'https://basyx.tiemac.com';
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

// ---- Swagger ----

const swaggerSpec = swaggerJsdoc({
    definition: {
        openapi: '3.0.0',
        info: {
            title: 'vCPPS Platform API',
            version: '1.0.0',
            description:
                'API for querying vCPPS tenants and instances, and for updating simulation lifecycle / AI control flags on a vCPPS document.',
        },
        servers: [{ url: 'https://api.tiemac.com' }],
        components: {
            securitySchemes: {
                ApiKeyAuth: {
                    type: 'apiKey',
                    in: 'header',
                    name: 'X-API-Key',
                },
            },
        },
        security: [{ ApiKeyAuth: [] }],
    },
    apis: ['./server.js'],
});

app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// ---- Models ----

const User = mongoose.model('Users', new mongoose.Schema({
    user_email: String,
    company_id: String,
    user_username: String,
    user_id: String,
    user_name: String,
    user_plan: String,
}, { strict: false }));

const Company = mongoose.model('Companies', new mongoose.Schema({
    company_name: String,
}, { strict: false }));

const Logo = mongoose.model('Logos', new mongoose.Schema({
    userId: String,
    contentType: String,
    logo: String,
    updatedAt: Date,
}, { strict: false }));

const Vcpps = mongoose.model('Vcpps', new mongoose.Schema({
    topic: String,
    payload: mongoose.Schema.Types.Mixed,
    _socketId: String,
    _msgid: String,
}, { strict: false }));

const AI_YES = 'yes';
const AI_NO = 'no';

/** Parse body → stored value `yes` | `no`; undefined if omitted. Rejects invalid values. */
function parseAiControlInput(raw) {
    if (raw === undefined) return undefined;
    if (typeof raw === 'boolean') return raw ? AI_YES : AI_NO;
    if (typeof raw === 'string') {
        const s = raw.trim().toLowerCase();
        if (s === 'yes' || s === 'no') return s;
    }
    return null;
}

/** Whether AI may change status: `yes` in Mongo/FE, or boolean `true` if an old write used it. */
function isAiControlEnabled(value) {
    if (value === true) return true;
    if (typeof value === 'string' && value.trim().toLowerCase() === AI_YES) return true;
    return false;
}

const ALLOWED_GROUP_LOGIC = new Set(['AND', 'OR']);
const ALLOWED_COMPARISON = new Set(['gt', 'gte', 'lt', 'lte', 'eq', 'neq']);
const ALLOWED_EVALUATION_MODE = new Set(['real-time', 'event-driven', 'time-based', 'sequential']);
const ALLOWED_COMMAND = new Set(['true', 'false']);
const ALLOWED_SAFETY_INTERLOCK = new Set(['none', 'lock', 'fail-safe']);
const ALLOWED_SPC_RULE = new Set(['none', 'outlier', 'trend', 'shift']);

function asNonNegativeNumber(value, fieldName, errors) {
    if (value === undefined) return;
    if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
        errors.push(`${fieldName} must be a number >= 0`);
    }
}

function buildProcessAreasCatalog(payload) {
    const raw = payload && payload.data ? payload.data.processAreas : null;
    const areaMap = new Map();
    const areasArray = [];

    if (Array.isArray(raw)) {
        areasArray.push(...raw);
    } else if (raw && typeof raw === 'object') {
        for (const val of Object.values(raw)) {
            if (Array.isArray(val)) areasArray.push(...val);
        }
    }

    for (const area of areasArray) {
        if (!area || typeof area !== 'object') continue;
        const areaKey = String(area.id || area.name || '').trim();
        if (!areaKey) continue;

        if (!areaMap.has(areaKey)) {
            areaMap.set(areaKey, {
                id: area.id || areaKey,
                name: area.name || areaKey,
                machines: new Map(),
            });
        }
        const catalogArea = areaMap.get(areaKey);
        const machines = Array.isArray(area.machineries) ? area.machineries : [];
        for (const machine of machines) {
            const machineName = String(machine && machine.name ? machine.name : '').trim();
            if (!machineName) continue;
            if (!catalogArea.machines.has(machineName)) {
                catalogArea.machines.set(machineName, { name: machineName, sensors: new Set(), actuators: new Set() });
            }
            const entry = catalogArea.machines.get(machineName);
            for (const sensor of Array.isArray(machine.sensors) ? machine.sensors : []) {
                const sensorName = String(sensor && sensor.name ? sensor.name : '').trim();
                if (sensorName) entry.sensors.add(sensorName);
            }
            for (const actuator of Array.isArray(machine.actuators) ? machine.actuators : []) {
                const actuatorName = String(actuator && actuator.name ? actuator.name : '').trim();
                if (actuatorName) entry.actuators.add(actuatorName);
            }
        }
    }

    const processAreas = [];
    for (const area of areaMap.values()) {
        processAreas.push({
            id: area.id,
            name: area.name,
            machines: Array.from(area.machines.values()).map((m) => ({
                name: m.name,
                sensors: Array.from(m.sensors),
                actuators: Array.from(m.actuators),
            })),
        });
    }
    return processAreas;
}

function buildRuleCatalog(doc) {
    const payload = doc && doc.payload ? doc.payload : {};
    const skuList = Object.keys(payload.skuProduction || {});
    const plcRaw = payload.data && Array.isArray(payload.data.plcs) ? payload.data.plcs : [];
    const plcList = plcRaw.map((p) => {
        if (typeof p === 'string') return p;
        if (p && typeof p === 'object') return p.id || p.name || p.plcId || null;
        return null;
    }).filter(Boolean);
    return {
        vcppsId: payload.vcppsId || null,
        aiControl: payload.aiControl ?? null,
        allowed: {
            groupLogic: Array.from(ALLOWED_GROUP_LOGIC),
            comparison: Array.from(ALLOWED_COMPARISON),
            evaluationMode: Array.from(ALLOWED_EVALUATION_MODE),
            command: Array.from(ALLOWED_COMMAND),
            safetyInterlock: Array.from(ALLOWED_SAFETY_INTERLOCK),
            spcRule: Array.from(ALLOWED_SPC_RULE),
        },
        skuList,
        plcList,
        processAreas: buildProcessAreasCatalog(payload),
    };
}

function getMachineCatalog(processAreas, processAreaName, machineName) {
    const area = processAreas.find((pa) => String(pa.name) === String(processAreaName) || String(pa.id) === String(processAreaName));
    if (!area) return null;
    const machine = area.machines.find((m) => String(m.name) === String(machineName));
    return machine || null;
}

function normalizeComparison(value) {
    if (value === undefined) return undefined;
    if (typeof value !== 'string') return value;
    const normalized = value.trim().toLowerCase();
    return normalized === 'ne' ? 'neq' : normalized;
}

function validateAndNormalizeRuleChanges(changes, catalog) {
    const errors = [];
    const allowedTopLevel = new Set([
        'groupLogic', 'conditions', 'actions', 'sku', 'plc', 'priority', 'comment',
        'isContinuous', 'wipBinCapacity',
    ]);
    for (const key of Object.keys(changes)) {
        if (!allowedTopLevel.has(key)) errors.push(`Unknown field in changes: ${key}`);
    }

    if (changes.priority !== undefined && (!Number.isInteger(changes.priority) || changes.priority < 1)) {
        errors.push('priority must be an integer >= 1');
    }
    if (changes.groupLogic !== undefined && !ALLOWED_GROUP_LOGIC.has(changes.groupLogic)) {
        errors.push(`groupLogic must be one of: ${Array.from(ALLOWED_GROUP_LOGIC).join(', ')}`);
    }
    if (changes.sku !== undefined && !catalog.skuList.includes(changes.sku)) {
        errors.push(`sku must exist in vCPPS sku list: ${changes.sku}`);
    }
    if (changes.plc !== undefined && !catalog.plcList.includes(changes.plc)) {
        errors.push(`plc must exist in vCPPS plc list: ${changes.plc}`);
    }

    if (changes.conditions !== undefined) {
        if (!Array.isArray(changes.conditions)) {
            errors.push('conditions must be an array');
        } else {
            for (let i = 0; i < changes.conditions.length; i += 1) {
                const c = changes.conditions[i];
                if (!c || typeof c !== 'object') {
                    errors.push(`conditions[${i}] must be an object`);
                    continue;
                }
                const allowedConditionFields = new Set([
                    'processArea', 'machine', 'sensor', 'comparison', 'value',
                    'evaluationMode', 'duration', 'hysteresis', 'hysteresisAmount',
                    'fuzzyThreshold', 'useFuzzyLogic', 'spcRule',
                ]);
                for (const key of Object.keys(c)) {
                    if (!allowedConditionFields.has(key)) {
                        errors.push(`Unknown field in conditions[${i}]: ${key}`);
                    }
                }
                const machine = getMachineCatalog(catalog.processAreas, c.processArea, c.machine);
                if (!machine) errors.push(`conditions[${i}] invalid processArea/machine reference`);
                if (machine && !machine.sensors.includes(c.sensor)) {
                    errors.push(`conditions[${i}] invalid sensor reference`);
                }

                c.comparison = normalizeComparison(c.comparison);
                if (!ALLOWED_COMPARISON.has(c.comparison)) {
                    errors.push(`conditions[${i}].comparison must be one of: ${Array.from(ALLOWED_COMPARISON).join(', ')}`);
                }
                if (c.evaluationMode !== undefined && !ALLOWED_EVALUATION_MODE.has(c.evaluationMode)) {
                    errors.push(`conditions[${i}].evaluationMode must be one of: ${Array.from(ALLOWED_EVALUATION_MODE).join(', ')}`);
                }
                if (c.spcRule !== undefined && !ALLOWED_SPC_RULE.has(c.spcRule)) {
                    errors.push(`conditions[${i}].spcRule must be one of: ${Array.from(ALLOWED_SPC_RULE).join(', ')}`);
                }

                if (c.fuzzyThreshold !== undefined) {
                    if (typeof c.fuzzyThreshold !== 'number' || Number.isNaN(c.fuzzyThreshold) || c.fuzzyThreshold < 0 || c.fuzzyThreshold > 1) {
                        errors.push(`conditions[${i}].fuzzyThreshold must be in range [0..1]`);
                    } else if (c.useFuzzyLogic === undefined) {
                        c.useFuzzyLogic = c.fuzzyThreshold > 0 && c.comparison === 'eq';
                    }
                }
                asNonNegativeNumber(c.duration, `conditions[${i}].duration`, errors);
                asNonNegativeNumber(c.hysteresis, `conditions[${i}].hysteresis`, errors);
                asNonNegativeNumber(c.hysteresisAmount, `conditions[${i}].hysteresisAmount`, errors);

                // Keep UI/runtime compatibility for hysteresis field name.
                if (c.hysteresis !== undefined && c.hysteresisAmount === undefined) c.hysteresisAmount = c.hysteresis;
                if (c.hysteresisAmount !== undefined && c.hysteresis === undefined) c.hysteresis = c.hysteresisAmount;
            }
        }
    }

    if (changes.actions !== undefined) {
        if (!Array.isArray(changes.actions)) {
            errors.push('actions must be an array');
        } else {
            for (let i = 0; i < changes.actions.length; i += 1) {
                const a = changes.actions[i];
                if (!a || typeof a !== 'object') {
                    errors.push(`actions[${i}] must be an object`);
                    continue;
                }
                const allowedActionFields = new Set([
                    'processArea', 'machine', 'actuator', 'command', 'pulseDuration', 'safetyInterlock',
                ]);
                for (const key of Object.keys(a)) {
                    if (!allowedActionFields.has(key)) {
                        errors.push(`Unknown field in actions[${i}]: ${key}`);
                    }
                }
                const machine = getMachineCatalog(catalog.processAreas, a.processArea, a.machine);
                if (!machine) errors.push(`actions[${i}] invalid processArea/machine reference`);
                if (machine && !machine.actuators.includes(a.actuator)) {
                    errors.push(`actions[${i}] invalid actuator reference`);
                }
                if (a.command === 'pulse') {
                    errors.push('pulse not supported yet in runtime');
                } else if (!ALLOWED_COMMAND.has(String(a.command))) {
                    errors.push(`actions[${i}].command must be one of: ${Array.from(ALLOWED_COMMAND).join(', ')}`);
                } else {
                    a.command = String(a.command);
                }
                if (a.safetyInterlock !== undefined && !ALLOWED_SAFETY_INTERLOCK.has(a.safetyInterlock)) {
                    errors.push(`actions[${i}].safetyInterlock must be one of: ${Array.from(ALLOWED_SAFETY_INTERLOCK).join(', ')}`);
                }
                asNonNegativeNumber(a.pulseDuration, `actions[${i}].pulseDuration`, errors);
            }
        }
    }

    return { errors, normalizedChanges: changes };
}

const ALLOWED_BP_MOTION = new Set(['random', 'linear', 'sinusoidal', 'stepped', 'constant']);
const ALLOWED_BP_BEHAVIOR = new Set(['random', 'linked', 'time-based', 'constant']);
const ALLOWED_BP_LINK_FN = new Set(['direct', 'inverse', 'linear', 'percentage']);
const ALLOWED_BP_TIME_PATTERN = new Set(['linear', 'sinusoidal', 'stepped']);
const ALLOWED_BP_FAULT = new Set(['drift', 'stuck', 'noise', 'outOfRange']);

const ALLOWED_AMBP_DISTRIBUTIONS = {
    mttf: new Set(['weibull', 'poisson']),
    liquidFlow: new Set(['normal', 'gamma']),
    energy: new Set(['normal', 'gamma', 'exponential']),
    quality: new Set(['binomial', 'poisson']),
    supplyChain: new Set(['exponential', 'normal']),
};

function asObject(value) {
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    return {};
}

function deepMerge(base, patch) {
    if (Array.isArray(patch)) return patch;
    if (!patch || typeof patch !== 'object') return patch;
    const out = { ...asObject(base) };
    for (const [key, val] of Object.entries(patch)) {
        if (val && typeof val === 'object' && !Array.isArray(val)) {
            out[key] = deepMerge(out[key], val);
        } else {
            out[key] = val;
        }
    }
    return out;
}

function getSkuProcessAreas(payload, sku) {
    const raw = payload && payload.data ? payload.data.processAreas : null;
    if (!raw) return [];
    if (Array.isArray(raw)) {
        return raw.filter((pa) => !sku || pa.skuName === sku);
    }
    if (typeof raw === 'object') {
        return Array.isArray(raw[sku]) ? raw[sku] : [];
    }
    return [];
}

function getSkuListFromPayload(payload) {
    const sku = new Set(Object.keys(payload && payload.skuProduction ? payload.skuProduction : {}));
    const raw = payload && payload.data ? payload.data.processAreas : null;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        for (const key of Object.keys(raw)) sku.add(key);
    }
    if (Array.isArray(raw)) {
        for (const pa of raw) {
            if (pa && pa.skuName) sku.add(pa.skuName);
        }
    }
    return Array.from(sku).filter(Boolean);
}

function decodeBase64Url(value) {
    if (!value || typeof value !== 'string') return null;
    try {
        const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
        return Buffer.from(padded, 'base64').toString('utf-8');
    } catch (_err) {
        return null;
    }
}

function encodeBase64Url(value) {
    return Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sanitizeIdShort(input) {
    return String(input || '').replace(/[^a-zA-Z0-9_]/g, '').trim();
}

function unapprovedDocumentMeta() {
    return [
        { idShort: 'ApprovedForAi', modelType: 'Property', valueType: 'xs:boolean', value: 'false' },
        { idShort: 'ApproverRole', modelType: 'Property', valueType: 'xs:string', value: '' },
        { idShort: 'ApproverUserId', modelType: 'Property', valueType: 'xs:string', value: '' },
        { idShort: 'ApproverName', modelType: 'Property', valueType: 'xs:string', value: '' },
        { idShort: 'ApprovedAt', modelType: 'Property', valueType: 'xs:dateTime', value: '' },
    ];
}

function approvalMetaProperties(approved, approver) {
    return [
        { idShort: 'ApprovedForAi', modelType: 'Property', valueType: 'xs:boolean', value: approved ? 'true' : 'false' },
        { idShort: 'ApproverRole', modelType: 'Property', valueType: 'xs:string', value: approved ? 'Admin' : '' },
        { idShort: 'ApproverUserId', modelType: 'Property', valueType: 'xs:string', value: approved ? (approver.userId || '') : '' },
        { idShort: 'ApproverName', modelType: 'Property', valueType: 'xs:string', value: approved ? (approver.name || '') : '' },
        { idShort: 'ApprovedAt', modelType: 'Property', valueType: 'xs:dateTime', value: approved ? new Date().toISOString() : '' },
    ];
}

function mergeMetaProperties(existing, updates) {
    const list = Array.isArray(existing) ? existing.slice() : [];
    for (const prop of updates) {
        const idx = list.findIndex((child) => child && child.idShort === prop.idShort);
        if (idx >= 0) list[idx] = Object.assign({}, list[idx], prop);
        else list.push(prop);
    }
    return list;
}

function resolveDocumentSubmodelId(submodels, submodel, skuId) {
    let resolvedSku = skuId || '';
    const normalized = String(submodel || '').toLowerCase();
    if (normalized.startsWith('bom-') && !resolvedSku) resolvedSku = String(submodel).slice(4);
    if (normalized === 'machinery') return { submodelId: submodels.machinery };
    if (normalized === 'process-area' || normalized === 'processarea') return { submodelId: submodels.processArea };
    if (normalized === 'maintenance') return { submodelId: submodels.maintenance };
    if (normalized === 'bom' || normalized.startsWith('bom-')) {
        if (!resolvedSku) return { status: 400, error: 'skuId query parameter is required for bom downloads' };
        return { submodelId: `https://tiemaccorporation.com/ids/Submodel/BOM_${resolvedSku}_${submodels.suffix}` };
    }
    return { status: 400, error: 'submodel must be one of: machinery, process-area, maintenance, bom, bom-{skuId}' };
}

async function resolveDocumentApprovalRole(user) {
    const empty = { role: null, tenant_role: null };
    if (!user || !mongoose.connection || !mongoose.connection.db) return empty;
    const email = user.user_email ? String(user.user_email).trim() : '';
    const userId = user.user_id ? String(user.user_id) : '';
    const companyId = user.company_id ? String(user.company_id) : '';
    try {
        const db = mongoose.connection.db;
        let tenantId = null;
        if (companyId) {
            const values = [companyId];
            if (mongoose.Types.ObjectId.isValid(companyId) && String(new mongoose.Types.ObjectId(companyId)) === companyId) {
                values.push(new mongoose.Types.ObjectId(companyId));
            }
            const tenantDoc = await db.collection('subscription_tenants').findOne(
                { companyId: { $in: values } },
                { projection: { _id: 1 } }
            );
            if (tenantDoc && tenantDoc._id) tenantId = tenantDoc._id;
        }
        const identity = [];
        if (email) identity.push({ userEmail: email });
        if (userId) identity.push({ keycloakUserId: userId });
        if (!identity.length) return empty;
        const query = { status: 'Active', $or: identity };
        if (tenantId) query.tenantId = tenantId;
        let member = await db.collection('subscription_tenant_users').findOne(query, { projection: { role: 1 } });
        if (!member && email) {
            const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const fallback = { status: 'Active', userEmail: { $regex: `^${escaped}$`, $options: 'i' } };
            if (tenantId) fallback.tenantId = tenantId;
            member = await db.collection('subscription_tenant_users').findOne(fallback, { projection: { role: 1 } });
        }
        if (!member || !member.role) return empty;
        return {
            tenant_role: member.role,
            role: member.role === 'tenant_admin' ? 'Admin' : null,
        };
    } catch (err) {
        console.warn('[user-context] role lookup failed:', err.message);
        return empty;
    }
}

function mapDocumentApproval(meta) {
    const raw = String(meta && meta.ApprovedForAi != null ? meta.ApprovedForAi : '').trim().toLowerCase();
    const approvedForAi = raw === 'true' || raw === '1' || raw === 'yes';
    return {
        approvedForAi,
        approverRole: approvedForAi ? (meta.ApproverRole || '') : '',
        approverUserId: approvedForAi ? (meta.ApproverUserId || '') : '',
        approverName: approvedForAi ? (meta.ApproverName || '') : '',
        approvedAt: approvedForAi ? (meta.ApprovedAt || '') : '',
    };
}

function getDisplayFileName(fileValue, meta, idShort) {
    if (meta && meta.OriginalFilename) return meta.OriginalFilename;
    const raw = String(fileValue || '').split('/').pop() || String(fileValue || '');
    if (!raw) return '';
    const marker = `-${idShort}-`;
    const markerIndex = raw.indexOf(marker);
    if (markerIndex >= 0) {
        const parsed = raw.slice(markerIndex + marker.length);
        if (parsed) return parsed;
    }
    return raw;
}

function extensionForContentType(contentType) {
    const normalized = String(contentType || '').toLowerCase();
    if (normalized.includes('pdf')) return '.pdf';
    if (normalized.includes('json')) return '.json';
    if (normalized.includes('text/plain')) return '.txt';
    if (normalized.includes('xml')) return '.xml';
    return '.bin';
}

function guessSubmodelIdShortFromId(submodelId) {
    const last = String(submodelId || '').split('/').pop() || '';
    const idx = last.indexOf('_');
    return idx > 0 ? last.slice(0, idx) : (last || 'Submodel');
}

async function ensureSubmodelExists(submodelId) {
    const encodedSmId = encodeBase64Url(submodelId);
    try {
        await axios.get(`${BASYX_BASE_URL}/submodels/${encodedSmId}`);
        return;
    } catch (err) {
        if (!(err && err.response && err.response.status === 404)) throw err;
    }
    const submodel = {
        id: submodelId,
        idShort: guessSubmodelIdShortFromId(submodelId),
        modelType: 'Submodel',
        submodelElements: [],
    };
    await axios.put(`${BASYX_BASE_URL}/submodels/${encodedSmId}`, submodel, {
        headers: { 'Content-Type': 'application/json' },
    });
}

function isElementDoesNotExist(errBody) {
    return Array.isArray(errBody)
        ? errBody.some((e) => e && e.correlationId === 'ElementDoesNotExistException-404')
        : (errBody && errBody.correlationId === 'ElementDoesNotExistException-404');
}

async function upsertFileElement(baseUrl, idShort, fileElement, submodelId) {
    try {
        await axios.put(`${baseUrl}/${idShort}`, fileElement, {
            headers: { 'Content-Type': 'application/json' },
        });
        return;
    } catch (putErr) {
        const status = putErr && putErr.response ? putErr.response.status : null;
        const errBody = putErr && putErr.response ? putErr.response.data : null;

        if (status === 404) {
            // Could be missing submodel OR missing element (BaSyx often uses 404 for both).
            // First ensure the submodel exists, then retry put; if still missing element, create via POST.
            await ensureSubmodelExists(submodelId);
            try {
                await axios.put(`${baseUrl}/${idShort}`, fileElement, {
                    headers: { 'Content-Type': 'application/json' },
                });
                return;
            } catch (retryErr) {
                const retryBody = retryErr && retryErr.response ? retryErr.response.data : null;
                if (isElementDoesNotExist(retryBody)) {
                    await axios.post(baseUrl, fileElement, { headers: { 'Content-Type': 'application/json' } });
                    return;
                }
                throw retryErr;
            }
        }

        if (isElementDoesNotExist(errBody)) {
            await axios.post(baseUrl, fileElement, { headers: { 'Content-Type': 'application/json' } });
            return;
        }
        throw putErr;
    }
}

function extractSimulationSuffix(payload) {
    const machineryPrefix = 'https://tiemaccorporation.com/ids/Submodel/Machinery_';
    const simulationPrefix = 'https://tiemaccorporation.com/ids/SimulationAAS/';

    const decodedMachinery = decodeBase64Url(payload && payload.machinarySMID);
    if (decodedMachinery && decodedMachinery.startsWith(machineryPrefix)) {
        return decodedMachinery.slice(machineryPrefix.length);
    }

    const decodedSimulation = decodeBase64Url(payload && payload.simulationSMID);
    if (decodedSimulation && decodedSimulation.startsWith(simulationPrefix)) {
        return decodedSimulation.slice(simulationPrefix.length);
    }

    return null;
}

function deriveDocumentSubmodels(payload) {
    const suffix = extractSimulationSuffix(payload);
    if (!suffix) return null;
    return {
        suffix,
        machinery: `https://tiemaccorporation.com/ids/Submodel/HandoverDocumentation_${suffix}`,
        processArea: `https://tiemaccorporation.com/ids/Submodel/HandoverDocumentationPA_${suffix}`,
        maintenance: `https://tiemaccorporation.com/ids/Submodel/Maintenance_${suffix}`,
    };
}

function resolveDocTypeRoute(docType, skuId) {
    const normalized = String(docType || '').trim().toLowerCase();
    const normalizedNoSep = normalized.replace(/[\s_-]/g, '');

    if (normalizedNoSep === 'maintenance' || normalizedNoSep === 'maintenancedoc') {
        return { route: 'maintenance', idShort: 'MaintenanceDoc' };
    }
    if (normalizedNoSep === 'bom' || normalizedNoSep === 'bomsourcefile' || normalizedNoSep === 'bomfile') {
        if (!skuId) {
            return { route: 'bom', idShort: 'SourceFile', error: 'skuId is required when docType is BOM' };
        }
        return { route: 'bom', idShort: 'SourceFile' };
    }
    const safeIdShort = sanitizeIdShort(docType);
    return { route: 'machinery', idShort: safeIdShort || 'Document' };
}

async function fetchSubmodelFiles(submodelId, strict = false) {
    try {
        const encodedSmId = encodeBase64Url(submodelId);
        const res = await axios.get(`${BASYX_BASE_URL}/submodels/${encodedSmId}/submodel-elements`);
        const elements = Array.isArray(res.data && res.data.result) ? res.data.result : (Array.isArray(res.data) ? res.data : []);
        if (strict && !Array.isArray(res.data) && !Array.isArray(res.data?.result)) throw new Error('Invalid BaSyx listing');
        const metaMap = {};

        for (const el of elements) {
            if (el && el.modelType === 'SubmodelElementCollection' && typeof el.idShort === 'string' && el.idShort.endsWith('_Meta')) {
                const baseId = el.idShort.slice(0, -5);
                const vals = {};
                for (const child of Array.isArray(el.value) ? el.value : []) {
                    if (child && child.modelType === 'Property') {
                        vals[child.idShort] = child.value || '';
                    }
                }
                metaMap[baseId] = vals;
            }
        }

        return elements
            .filter((el) => el && el.modelType === 'File' && el.value)
            .map((el) => {
                const meta = metaMap[el.idShort] || {};
                return {
                    idShort: el.idShort,
                    submodelId,
                    fileName: getDisplayFileName(el.value, meta, el.idShort),
                    contentType: el.contentType || '',
                    title: meta.Title || '',
                    version: meta.Version || '',
                    uploadedAt: meta.UploadedAt || '',
                    uploadedBy: meta.UploadedBy || '',
                    vendor: meta.Vendor || '',
                    description: meta.Description || '',
                    tags: meta.Tags || '',
                    effectiveDate: meta.EffectiveDate || '',
                    ...mapDocumentApproval(meta),
                    downloadUrl: `${BASYX_BASE_URL}/submodels/${encodedSmId}/submodel-elements/${el.idShort}/attachment`,
                };
            });
    } catch (_err) {
        if (strict) throw _err;
        return [];
    }
}

function resolveMachinePath(doc, sku, processAreaId, machineId) {
    const payload = doc && doc.payload ? doc.payload : {};
    const skuAreas = getSkuProcessAreas(payload, sku);
    const processArea = skuAreas.find(
        (pa) => String(pa && pa.id) === String(processAreaId) || String(pa && pa.name) === String(processAreaId)
    );
    if (!processArea) return null;
    const machineries = Array.isArray(processArea.machineries) ? processArea.machineries : [];
    const machine = machineries.find(
        (m) => String(m && m.id) === String(machineId) || String(m && m.name) === String(machineId)
    );
    if (!machine) return null;
    return { processArea, machine };
}

function buildBpAmbpCatalog(doc) {
    const payload = doc && doc.payload ? doc.payload : {};
    const skuList = getSkuListFromPayload(payload);
    const processAreas = [];
    for (const sku of skuList) {
        for (const pa of getSkuProcessAreas(payload, sku)) {
            const machines = [];
            for (const m of Array.isArray(pa.machineries) ? pa.machineries : []) {
                machines.push({
                    id: m.id || null,
                    name: m.name || null,
                    sensors: (Array.isArray(m.sensors) ? m.sensors : []).map((s) => ({ id: s.id || null, name: s.name || null })),
                    actuators: (Array.isArray(m.actuators) ? m.actuators : []).map((a) => ({ id: a.id || null, name: a.name || null })),
                });
            }
            processAreas.push({ sku, id: pa.id || null, name: pa.name || null, machines });
        }
    }
    return {
        vcppsId: payload.vcppsId || null,
        aiControl: payload.aiControl ?? null,
        skuList,
        processAreas,
        allowedBp: {
            motionType: Array.from(ALLOWED_BP_MOTION),
            behaviorType: Array.from(ALLOWED_BP_BEHAVIOR),
            linkFunction: Array.from(ALLOWED_BP_LINK_FN),
            timePattern: Array.from(ALLOWED_BP_TIME_PATTERN),
            faultType: Array.from(ALLOWED_BP_FAULT),
        },
        allowedAmbp: {
            mttf: { distributions: Array.from(ALLOWED_AMBP_DISTRIBUTIONS.mttf) },
            liquidFlow: { distributions: Array.from(ALLOWED_AMBP_DISTRIBUTIONS.liquidFlow) },
            energy: { distributions: Array.from(ALLOWED_AMBP_DISTRIBUTIONS.energy) },
            quality: { distributions: Array.from(ALLOWED_AMBP_DISTRIBUTIONS.quality) },
            supplyChain: { distributions: Array.from(ALLOWED_AMBP_DISTRIBUTIONS.supplyChain) },
        },
    };
}

function validateBpPatch(bpPatch, machine) {
    const errors = [];
    const bpObj = asObject(bpPatch);
    const topKeys = new Set(['mbpConfig']);
    for (const key of Object.keys(bpObj)) if (!topKeys.has(key)) errors.push(`Unknown field in bp: ${key}`);
    if (!bpObj.mbpConfig || typeof bpObj.mbpConfig !== 'object' || Array.isArray(bpObj.mbpConfig)) {
        errors.push('bp.mbpConfig must be an object');
        return { errors, normalized: bpObj };
    }
    const mbp = bpObj.mbpConfig;
    for (const key of Object.keys(mbp)) {
        if (!new Set(['type', 'actuators', 'sensors']).has(key)) errors.push(`Unknown field in bp.mbpConfig: ${key}`);
    }

    const machineSensors = Array.isArray(machine && machine.sensors) ? machine.sensors : [];
    const machineActuators = Array.isArray(machine && machine.actuators) ? machine.actuators : [];
    const knownSensorRefs = new Set();
    const knownActuatorRefs = new Set();
    for (const s of machineSensors) {
        if (s && s.id) knownSensorRefs.add(String(s.id));
        if (s && s.name) knownSensorRefs.add(String(s.name));
    }
    for (const a of machineActuators) {
        if (a && a.id) knownActuatorRefs.add(String(a.id));
        if (a && a.name) knownActuatorRefs.add(String(a.name));
    }

    for (const [sensorId, sensorCfg] of Object.entries(asObject(mbp.sensors))) {
        const sensorName = sensorCfg && sensorCfg.name ? String(sensorCfg.name) : null;
        if (!knownSensorRefs.has(String(sensorId)) && (!sensorName || !knownSensorRefs.has(sensorName))) {
            errors.push(`Unknown sensor reference in bp.mbpConfig.sensors: ${sensorId}`);
        }
        for (const k of Object.keys(asObject(sensorCfg))) {
            if (!new Set(['name', 'behaviorType', 'linkParams', 'timeParams', 'linkFunction', 'timePattern', 'faultParams', 'enableFaults', 'faultProbability', 'faultType', 'constantValue', 'from', 'to']).has(k)) {
                errors.push(`Unknown field in bp.mbpConfig.sensors.${sensorId}: ${k}`);
            }
        }
        if (sensorCfg.behaviorType !== undefined && !ALLOWED_BP_BEHAVIOR.has(sensorCfg.behaviorType)) {
            errors.push(`Invalid behaviorType in sensor ${sensorId}`);
        }
        if (sensorCfg.faultType !== undefined && !ALLOWED_BP_FAULT.has(sensorCfg.faultType)) {
            errors.push(`Invalid faultType in sensor ${sensorId}`);
        }
        if (sensorCfg.faultProbability !== undefined && (typeof sensorCfg.faultProbability !== 'number' || sensorCfg.faultProbability < 0 || sensorCfg.faultProbability > 100)) {
            errors.push(`faultProbability in sensor ${sensorId} must be in [0..100]`);
        }
        const linkFunction = sensorCfg.linkFunction !== undefined
            ? sensorCfg.linkFunction
            : (sensorCfg.linkParams ? sensorCfg.linkParams.function : undefined);
        if (linkFunction !== undefined && !ALLOWED_BP_LINK_FN.has(linkFunction)) {
            errors.push(`Invalid linkFunction in sensor ${sensorId}`);
        }
        const timePattern = sensorCfg.timePattern !== undefined
            ? sensorCfg.timePattern
            : (sensorCfg.timeParams ? sensorCfg.timeParams.pattern : undefined);
        if (timePattern !== undefined && !ALLOWED_BP_TIME_PATTERN.has(timePattern)) {
            errors.push(`Invalid timePattern in sensor ${sensorId}`);
        }
    }

    for (const [actuatorId, actuatorCfg] of Object.entries(asObject(mbp.actuators))) {
        const actuatorName = actuatorCfg && actuatorCfg.name ? String(actuatorCfg.name) : null;
        if (!knownActuatorRefs.has(String(actuatorId)) && (!actuatorName || !knownActuatorRefs.has(actuatorName))) {
            errors.push(`Unknown actuator reference in bp.mbpConfig.actuators: ${actuatorId}`);
        }
        for (const k of Object.keys(asObject(actuatorCfg))) {
            if (!new Set(['name', 'motionType', 'motionParams', 'from', 'to']).has(k)) {
                errors.push(`Unknown field in bp.mbpConfig.actuators.${actuatorId}: ${k}`);
            }
        }
        if (actuatorCfg.motionType !== undefined && !ALLOWED_BP_MOTION.has(actuatorCfg.motionType)) {
            errors.push(`Invalid motionType in actuator ${actuatorId}`);
        }
    }
    return { errors, normalized: bpObj };
}

function validateAmbpPatch(ambpPatch) {
    const errors = [];
    const ambpObj = asObject(ambpPatch);
    const sectionKeys = ['mttf', 'liquidFlow', 'energy', 'quality', 'supplyChain'];
    const allowedSectionFields = {
        mttf: new Set(['enabled', 'distribution', 'beta', 'eta', 'lambda']),
        liquidFlow: new Set(['enabled', 'distribution', 'mean', 'stdDev', 'shape', 'scale']),
        energy: new Set(['enabled', 'distribution', 'mean', 'stdDev', 'shape', 'scale', 'lambda']),
        quality: new Set(['enabled', 'distribution', 'trials', 'probability', 'lambda']),
        supplyChain: new Set(['enabled', 'distribution', 'lambda', 'mean', 'stdDev']),
    };
    for (const key of Object.keys(ambpObj)) {
        if (!sectionKeys.includes(key)) errors.push(`Unknown field in ambp: ${key}`);
    }
    for (const section of sectionKeys) {
        if (ambpObj[section] !== undefined) {
            if (!ambpObj[section] || typeof ambpObj[section] !== 'object' || Array.isArray(ambpObj[section])) {
                errors.push(`ambp.${section} must be an object`);
                continue;
            }
            const dist = ambpObj[section].distribution;
            if (dist !== undefined && !ALLOWED_AMBP_DISTRIBUTIONS[section].has(dist)) {
                errors.push(`Invalid distribution for ambp.${section}`);
            }
            for (const [k, v] of Object.entries(ambpObj[section])) {
                if (!allowedSectionFields[section].has(k)) {
                    errors.push(`Unknown field in ambp.${section}: ${k}`);
                    continue;
                }
                if (k === 'enabled') {
                    if (typeof v !== 'boolean') {
                        errors.push(`ambp.${section}.enabled must be boolean`);
                    }
                    continue;
                }
                if (k === 'distribution') continue;
                if (typeof v === 'number' && (Number.isNaN(v) || v < 0)) {
                    errors.push(`ambp.${section}.${k} must be a number >= 0`);
                }
                if (k === 'probability' && typeof v === 'number' && (v < 0 || v > 1)) {
                    errors.push(`ambp.${section}.probability must be in [0..1]`);
                }
            }
        }
    }
    return { errors, normalized: ambpObj };
}

function getBpProfiles(doc) {
    const payload = doc && doc.payload ? doc.payload : {};
    const result = {};
    for (const sku of getSkuListFromPayload(payload)) {
        result[sku] = {};
        for (const pa of getSkuProcessAreas(payload, sku)) {
            const paKey = pa.id || pa.name;
            result[sku][paKey] = {};
            for (const m of Array.isArray(pa.machineries) ? pa.machineries : []) {
                const machineKey = m.id || m.name;
                result[sku][paKey][machineKey] = { bp: asObject(m.mbpConfig) };
            }
        }
    }
    return result;
}

function getAmbpProfiles(doc) {
    const payload = doc && doc.payload ? doc.payload : {};
    const result = {};
    for (const sku of getSkuListFromPayload(payload)) {
        result[sku] = {};
        for (const pa of getSkuProcessAreas(payload, sku)) {
            const paKey = pa.id || pa.name;
            result[sku][paKey] = {};
            for (const m of Array.isArray(pa.machineries) ? pa.machineries : []) {
                const machineKey = m.id || m.name;
                result[sku][paKey][machineKey] = { ambp: asObject(m.ambp) };
            }
        }
    }
    return result;
}

// ---- API Key middleware ----

function requireApiKey(req, res, next) {
    const key = req.headers['x-api-key'];
    if (!API_KEY) {
        return res.status(500).json({ error: 'API_KEY not configured on server' });
    }
    if (!key || key !== API_KEY) {
        return res.status(401).json({ error: 'Unauthorized: invalid or missing X-API-Key header' });
    }
    next();
}

app.use(requireApiKey);

// ---- Endpoints ----

/**
 * @swagger
 * /users:
 *   get:
 *     summary: List all users
 *     description: >
 *       Returns all user records from the `Users` collection.
 *       This endpoint is intended for discovery/mapping and returns core
 *       identity + tenancy fields used by the vCPPS platform.
 *
 *       Example:
 *
 *       `curl -sS "https://api.tiemac.com/users" -H "X-API-Key: YOUR_API_KEY"`
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Array of user objects
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   user_id: { type: string }
 *                   user_email: { type: string }
 *                   user_username: { type: string }
 *                   user_name: { type: string }
 *                   company_id: { type: string }
 *                   user_plan: { type: string }
 *       401:
 *         description: Unauthorized
 */
// GET /users - list of all users
async function listUsers(_req, res) {
    try {
        const users = await User.find({}, 'user_id user_email user_username user_name company_id user_plan -_id').lean();
        res.json(users);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
}

app.get('/users', listUsers);

// GET /user-context?userId=...&email=...&userUsername=... - resolve one user by identity
async function userContext(req, res) {
    try {
        const userId = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
        const email = typeof req.query.email === 'string' ? req.query.email.trim() : '';
        const userUsername = typeof req.query.userUsername === 'string' ? req.query.userUsername.trim() : '';
        if (!userId && !email && !userUsername) {
            return res.status(400).json({ error: 'Provide userId, email, or userUsername query param' });
        }

        let user = null;
        if (userId) {
            user = await User.findOne(
                { user_id: userId },
                'user_id user_email user_username user_name company_id user_plan -_id'
            ).lean();
        }
        if (!user && email) {
            user = await User.findOne(
                { user_email: email },
                'user_id user_email user_username user_name company_id user_plan -_id'
            ).lean();
        }
        if (!user && userUsername) {
            user = await User.findOne(
                { user_username: userUsername },
                'user_id user_email user_username user_name company_id user_plan -_id'
            ).lean();
        }
        if (!user) return res.status(404).json({ error: 'User context not found' });

        const companyId = user.company_id ? String(user.company_id) : null;
        let companyName = null;
        if (companyId) {
            if (mongoose.Types.ObjectId.isValid(companyId)) {
                const byObjectId = await Company.findById(companyId, 'company_name -_id').lean();
                if (byObjectId && byObjectId.company_name) companyName = byObjectId.company_name;
            }
            if (!companyName) {
                const byCompanyId = await Company.findOne({ company_id: companyId }, 'company_name -_id').lean();
                if (byCompanyId && byCompanyId.company_name) companyName = byCompanyId.company_name;
            }
        }

        // SubscriptionTenant._id is the canonical tenancy key for Timescale/Grafana/Intelligence.
        // Users.company_id remains the Companies._id used by AAS paths and legacy filters.
        let subscriptionTenantId = null;
        let subscriptionTenantName = null;
        if (companyId && mongoose.connection?.client) {
            try {
                const values = [companyId];
                if (mongoose.Types.ObjectId.isValid(companyId)) {
                    values.push(new mongoose.Types.ObjectId(companyId));
                }
                const tenantDoc = await mongoose.connection.client
                    .db(mongoose.connection.name)
                    .collection('subscription_tenants')
                    .findOne(
                        { companyId: { $in: values } },
                        { projection: { _id: 1, displayName: 1, legalName: 1 } }
                    );
                if (tenantDoc?._id) {
                    subscriptionTenantId = String(tenantDoc._id);
                    subscriptionTenantName = tenantDoc.displayName || tenantDoc.legalName || null;
                }
            } catch (lookupErr) {
                console.warn('[user-context] subscription tenant lookup failed:', lookupErr.message);
            }
        }

        let logo = null;
        let logoContentType = null;
        if (user.user_id) {
            const latestLogo = await Logo.findOne({ userId: String(user.user_id) }, 'contentType logo updatedAt -_id')
                .sort({ updatedAt: -1, _id: -1 })
                .lean();
            if (latestLogo) {
                logo = latestLogo.logo || null;
                logoContentType = latestLogo.contentType || null;
            }
        }

        const approvalRole = await resolveDocumentApprovalRole(user);

        return res.json({
            user_id: user.user_id || null,
            user_email: user.user_email || null,
            user_username: user.user_username || null,
            user_name: user.user_name || null,
            company_id: companyId,
            company_name: companyName,
            subscription_tenant_id: subscriptionTenantId,
            subscription_tenant_name: subscriptionTenantName,
            user_plan: user.user_plan || null,
            role: approvalRole.role,
            logo,
            logo_content_type: logoContentType,
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
}

app.get('/user-context', userContext);
// Backward-compat aliases
app.get('/tenant-context', userContext);
app.get('/users-context', userContext);

/**
 * @swagger
 * /companies:
 *   get:
 *     summary: List all companies
 *     description: >
 *       Returns all company records from the `Companies` collection.
 *       Use this endpoint to map `company_id` values to human-readable
 *       `company_name` values.
 *
 *       Example:
 *
 *       `curl -sS "https://api.tiemac.com/companies" -H "X-API-Key: YOUR_API_KEY"`
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Array of company objects
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   company_id: { type: string, nullable: true }
 *                   company_name: { type: string, nullable: true }
 *       401:
 *         description: Unauthorized
 */
// GET /companies - list of all companies
app.get('/companies', async (req, res) => {
    try {
        const companies = await Company.find({}, 'company_id company_name').lean();
        res.json(
            companies.map((company) => ({
                company_id: company.company_id ? String(company.company_id) : String(company._id),
                company_name: company.company_name || null,
            }))
        );
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps-list:
 *   get:
 *     summary: List all vCPPS instances
 *     description: >
 *       Returns all vCPPS documents from the `Vcpps` collection in their
 *       current persisted shape (including full nested `payload`).
 *       Use this endpoint to discover available `payload.vcppsId` values
 *       before calling status/control endpoints.
 *
 *       Example:
 *
 *       `curl -sS "https://api.tiemac.com/vcpps-list" -H "X-API-Key: YOUR_API_KEY"`
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Array of vCPPS instance objects
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   topic: { type: string }
 *                   payload: { type: object }
 *                   _socketId: { type: string }
 *                   _msgid: { type: string }
 *       401:
 *         description: Unauthorized
 */
// GET /vcpps-list - list of all vCPPS instances
app.get('/vcpps-list', async (req, res) => {
    try {
        const vcpps = await Vcpps.find({}).lean();
        res.json(vcpps);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps-status/{vcppsId}:
 *   get:
 *     summary: Get AI control flag and simulation status for a vCPPS
 *     description: >
 *       Reads a single vCPPS document by `payload.vcppsId` and returns the current
 *       `payload.aiControl` (\"yes\" / \"no\" or null if missing) and `payload.status`
 *       (e.g. \"running\" / \"stopped\" or null if missing). Does not modify data.
 *
 *       Example:
 *
 *       `curl -sS "https://api.tiemac.com/vcpps-status/VCPPS-ID" -H "X-API-Key: YOUR_API_KEY"`
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema:
 *           type: string
 *         example: VCPPS-803afe5e-dbc4-4d9f-a3e6-9477bed24636-1774777858344
 *         description: Value of `payload.vcppsId` on the stored document
 *     responses:
 *       200:
 *         description: Current AI control flag and simulation state
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 vcppsId:
 *                   type: string
 *                 aiControl:
 *                   type: string
 *                   nullable: true
 *                   description: Value of `payload.aiControl` (\"yes\" / \"no\"), or null if not set
 *                 status:
 *                   type: string
 *                   nullable: true
 *                   description: Value of `payload.status` (e.g. \"running\" / \"stopped\"), or null if not set
 *                 aiControlEnabled:
 *                   type: boolean
 *                   description: Convenience flag derived from `aiControl`
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: No document with this `payload.vcppsId`
 *       500:
 *         description: Server error
 */
// GET /vcpps-status/{vcppsId} - check vCPPS instance status & AI control
app.get('/vcpps-status/:vcppsId', async (req, res) => {
    try {
        const { vcppsId } = req.params;
        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) {
            return res.status(404).json({ error: 'vCPPS not found' });
        }

        const aiControl = doc.payload ? doc.payload.aiControl ?? null : null;
        const status = doc.payload ? doc.payload.status ?? null : null;

        res.json({
            vcppsId,
            aiControl,
            status,
            aiControlEnabled: isAiControlEnabled(aiControl),
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/plc-rules/catalog:
 *   get:
 *     summary: Get dynamic PLC rules catalog
 *     description: >
 *       Returns a dynamic whitelist (process areas, machines, sensors, actuators, SKU list, PLC list,
 *       allowed enums) built from the selected vCPPS document. No hardcoded names are used.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Dynamic catalog for safe rule editing
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: No document with this `payload.vcppsId`
 *       500:
 *         description: Server error
 */
app.get('/vcpps/:vcppsId/plc-rules/catalog', async (req, res) => {
    try {
        const { vcppsId } = req.params;
        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) {
            return res.status(404).json({ error: 'vCPPS not found' });
        }
        const catalog = buildRuleCatalog(doc);
        return res.json({ ...catalog, vcppsId });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/plc-rules:
 *   get:
 *     summary: Get current PLC rules
 *     description: Returns current rules stored in `payload.plcLogic` for one vCPPS.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Current rules
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: No document with this `payload.vcppsId`
 *       500:
 *         description: Server error
 */
app.get('/vcpps/:vcppsId/plc-rules', async (req, res) => {
    try {
        const { vcppsId } = req.params;
        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) {
            return res.status(404).json({ error: 'vCPPS not found' });
        }
        return res.json({
            vcppsId,
            aiControl: doc.payload ? doc.payload.aiControl ?? null : null,
            rules: Array.isArray(doc.payload && doc.payload.plcLogic) ? doc.payload.plcLogic : [],
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/plc-rules/{ruleId}:
 *   patch:
 *     summary: Update one PLC rule safely
 *     description: >
 *       Updates an existing rule in `payload.plcLogic` with strict validation against dynamic vCPPS data.
 *       Rule editing is allowed only when AI control is enabled (`yes` or legacy `true`).
 *       Normalization: `comparison: ne -> neq`, `hysteresis <-> hysteresisAmount`,
 *       and `useFuzzyLogic=true` when fuzzyThreshold is present and not explicitly provided.
 *       Command `pulse` is rejected in MVP (`400`).
 *
 *       Example (based on production-like vcppsId):
 *
 *       `PATCH /vcpps/VCPPS-803afe5e-dbc4-4d9f-a3e6-9477bed24636-1776087768656/plc-rules/1776057253766`
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: ruleId
 *         required: true
 *         schema:
 *           oneOf:
 *             - type: string
 *             - type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [changes]
 *             properties:
 *               changes:
 *                 type: object
 *           examples:
 *             updateRuleExample:
 *               summary: Update one PLC rule (comparison ne is normalized to neq)
 *               value:
 *                 changes:
 *                   groupLogic: OR
 *                   priority: 2
 *                   comment: AI tuned threshold
 *                   conditions:
 *                     - processArea: P1
 *                       machine: filller
 *                       sensor: Weight Sensors
 *                       comparison: ne
 *                       value: 6
 *                       evaluationMode: real-time
 *                       duration: 0
 *                       hysteresis: 0.2
 *                       fuzzyThreshold: 0
 *                       spcRule: none
 *                   actions:
 *                     - processArea: P1
 *                       machine: filller
 *                       actuator: Robotic Arms
 *                       command: 'false'
 *                       pulseDuration: 0
 *                       safetyInterlock: none
 *                   sku: SKU1
 *                   isContinuous: false
 *                   wipBinCapacity: 100
 *     responses:
 *       200:
 *         description: Rule updated successfully
 *       400:
 *         description: Validation error (invalid refs/ranges/fields or pulse command)
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: AI control disabled for this vCPPS
 *       404:
 *         description: vCPPS or rule not found
 *       500:
 *         description: Server error
 */
app.patch('/vcpps/:vcppsId/plc-rules/:ruleId', express.json(), async (req, res) => {
    try {
        const { vcppsId, ruleId } = req.params;
        const changes = req.body && req.body.changes;
        if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
            return res.status(400).json({ error: 'Body must contain object: changes' });
        }

        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) {
            return res.status(404).json({ error: 'vCPPS not found' });
        }
        if (!isAiControlEnabled(doc.payload && doc.payload.aiControl)) {
            return res.status(403).json({ error: 'AI control disabled; rule edits are not allowed' });
        }

        const rules = Array.isArray(doc.payload && doc.payload.plcLogic) ? [...doc.payload.plcLogic] : [];
        const ruleIndex = rules.findIndex((r) => String(r && r.id) === String(ruleId));
        if (ruleIndex === -1) {
            return res.status(404).json({ error: 'Rule not found' });
        }

        const catalog = buildRuleCatalog(doc);
        const { errors, normalizedChanges } = validateAndNormalizeRuleChanges({ ...changes }, catalog);
        if (errors.length > 0) {
            return res.status(400).json({ error: 'Invalid rule changes', details: errors });
        }

        const updatedRule = { ...rules[ruleIndex], ...normalizedChanges };
        rules[ruleIndex] = updatedRule;

        const result = await Vcpps.updateOne(
            { 'payload.vcppsId': vcppsId },
            { $set: { 'payload.plcLogic': rules } }
        );

        return res.json({ ok: true, modified: result.modifiedCount, ruleId: updatedRule.id });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/bp/catalog:
 *   get:
 *     summary: Get dynamic BP catalog
 *     description: >
 *       Returns dynamic SKU/process area/machine/component map and allowed BP enums.
 *       Example: `GET /vcpps/VCPPS-803afe5e-dbc4-4d9f-a3e6-9477bed24636-1776087768656/bp/catalog`
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200: { description: BP catalog }
 *       401: { description: Unauthorized }
 *       404: { description: vCPPS not found }
 *       500: { description: Server error }
 */
app.get('/vcpps/:vcppsId/bp/catalog', async (req, res) => {
    try {
        const { vcppsId } = req.params;
        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) return res.status(404).json({ error: 'vCPPS not found' });
        const catalog = buildBpAmbpCatalog(doc);
        return res.json({ vcppsId, aiControl: catalog.aiControl, skuList: catalog.skuList, processAreas: catalog.processAreas, allowedBp: catalog.allowedBp });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/ambp/catalog:
 *   get:
 *     summary: Get dynamic AMBP catalog
 *     description: >
 *       Returns dynamic SKU/process area/machine map and allowed AMBP distributions.
 *       Example: `GET /vcpps/VCPPS-803afe5e-dbc4-4d9f-a3e6-9477bed24636-1776087768656/ambp/catalog`
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200: { description: AMBP catalog }
 *       401: { description: Unauthorized }
 *       404: { description: vCPPS not found }
 *       500: { description: Server error }
 */
app.get('/vcpps/:vcppsId/ambp/catalog', async (req, res) => {
    try {
        const { vcppsId } = req.params;
        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) return res.status(404).json({ error: 'vCPPS not found' });
        const catalog = buildBpAmbpCatalog(doc);
        return res.json({ vcppsId, aiControl: catalog.aiControl, skuList: catalog.skuList, processAreas: catalog.processAreas, allowedAmbp: catalog.allowedAmbp });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/bp:
 *   get:
 *     summary: Get current BP profiles
 *     description: >
 *       Returns BP snapshot grouped by SKU/process area/machine.
 *       Example: `GET /vcpps/VCPPS-803afe5e-dbc4-4d9f-a3e6-9477bed24636-1776087768656/bp`
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200: { description: BP profiles snapshot }
 *       401: { description: Unauthorized }
 *       404: { description: vCPPS not found }
 *       500: { description: Server error }
 */
app.get('/vcpps/:vcppsId/bp', async (req, res) => {
    try {
        const { vcppsId } = req.params;
        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) return res.status(404).json({ error: 'vCPPS not found' });
        return res.json({ vcppsId, aiControl: doc.payload ? doc.payload.aiControl ?? null : null, profiles: getBpProfiles(doc) });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/ambp:
 *   get:
 *     summary: Get current AMBP profiles
 *     description: >
 *       Returns AMBP snapshot grouped by SKU/process area/machine.
 *       Example: `GET /vcpps/VCPPS-803afe5e-dbc4-4d9f-a3e6-9477bed24636-1776087768656/ambp`
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200: { description: AMBP profiles snapshot }
 *       401: { description: Unauthorized }
 *       404: { description: vCPPS not found }
 *       500: { description: Server error }
 */
app.get('/vcpps/:vcppsId/ambp', async (req, res) => {
    try {
        const { vcppsId } = req.params;
        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) return res.status(404).json({ error: 'vCPPS not found' });
        return res.json({ vcppsId, aiControl: doc.payload ? doc.payload.aiControl ?? null : null, profiles: getAmbpProfiles(doc) });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/bp/{sku}/{processAreaId}/{machineId}:
 *   patch:
 *     summary: Patch one machine BP profile
 *     description: >
 *       Write endpoint; allowed only when aiControl is enabled.
 *       Example path: `/vcpps/VCPPS-803afe5e-dbc4-4d9f-a3e6-9477bed24636-1776087768656/bp/SKU1/P1/M1`
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: sku
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: processAreaId
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: machineId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [bp]
 *             properties:
 *               bp:
 *                 type: object
 *           examples:
 *             updateBpExample:
 *               summary: Patch BP mbpConfig for one machine
 *               value:
 *                 bp:
 *                   mbpConfig:
 *                     type: behavior-profile
 *                     sensors:
 *                       S1:
 *                         name: Position Sensors
 *                         behaviorType: random
 *                         faultType: drift
 *                         faultProbability: 8
 *                     actuators:
 *                       A1:
 *                         name: Conveyor Belt Speed Controllers
 *                         motionType: linear
 *                         from: 5
 *                         to: 10
 *     responses:
 *       200: { description: BP updated }
 *       400: { description: Validation error }
 *       401: { description: Unauthorized }
 *       403: { description: AI control disabled }
 *       404: { description: vCPPS or machine not found }
 *       500: { description: Server error }
 */
app.patch('/vcpps/:vcppsId/bp/:sku/:processAreaId/:machineId', express.json(), async (req, res) => {
    try {
        const { vcppsId, sku, processAreaId, machineId } = req.params;
        const { bp } = req.body || {};
        if (!bp || typeof bp !== 'object' || Array.isArray(bp)) {
            return res.status(400).json({ error: 'Body must contain object: bp' });
        }
        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) return res.status(404).json({ error: 'vCPPS not found' });
        if (!isAiControlEnabled(doc.payload && doc.payload.aiControl)) {
            return res.status(403).json({ error: 'AI control disabled; BP edits are not allowed' });
        }
        const target = resolveMachinePath(doc, sku, processAreaId, machineId);
        if (!target) return res.status(404).json({ error: 'Target machine path not found' });
        const { errors, normalized } = validateBpPatch(bp, target.machine);
        if (errors.length > 0) return res.status(400).json({ error: 'Invalid BP patch', details: errors });

        const current = asObject(target.machine.mbpConfig);
        target.machine.mbpConfig = deepMerge(current, normalized.mbpConfig);

        const result = await Vcpps.updateOne(
            { 'payload.vcppsId': vcppsId },
            { $set: { 'payload.data.processAreas': doc.payload.data.processAreas } }
        );
        return res.json({ ok: true, modified: result.modifiedCount, sku, processAreaId, machineId });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/ambp/{sku}/{processAreaId}/{machineId}:
 *   patch:
 *     summary: Patch one machine AMBP profile
 *     description: >
 *       Write endpoint; allowed only when aiControl is enabled.
 *       Example path: `/vcpps/VCPPS-803afe5e-dbc4-4d9f-a3e6-9477bed24636-1776087768656/ambp/SKU1/P1/M1`
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: sku
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: processAreaId
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: machineId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ambp]
 *             properties:
 *               ambp:
 *                 type: object
 *           examples:
 *             updateAmbpExample:
 *               summary: Patch AMBP sections for one machine
 *               value:
 *                 ambp:
 *                   mttf:
 *                     enabled: true
 *                     distribution: weibull
 *                     eta: 60000
 *                   energy:
 *                     enabled: true
 *                     distribution: normal
 *                     mean: 450
 *                     stdDev: 15
 *     responses:
 *       200: { description: AMBP updated }
 *       400: { description: Validation error }
 *       401: { description: Unauthorized }
 *       403: { description: AI control disabled }
 *       404: { description: vCPPS or machine not found }
 *       500: { description: Server error }
 */
app.patch('/vcpps/:vcppsId/ambp/:sku/:processAreaId/:machineId', express.json(), async (req, res) => {
    try {
        const { vcppsId, sku, processAreaId, machineId } = req.params;
        const { ambp } = req.body || {};
        if (!ambp || typeof ambp !== 'object' || Array.isArray(ambp)) {
            return res.status(400).json({ error: 'Body must contain object: ambp' });
        }
        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) return res.status(404).json({ error: 'vCPPS not found' });
        if (!isAiControlEnabled(doc.payload && doc.payload.aiControl)) {
            return res.status(403).json({ error: 'AI control disabled; AMBP edits are not allowed' });
        }
        const target = resolveMachinePath(doc, sku, processAreaId, machineId);
        if (!target) return res.status(404).json({ error: 'Target machine path not found' });
        const { errors, normalized } = validateAmbpPatch(ambp);
        if (errors.length > 0) return res.status(400).json({ error: 'Invalid AMBP patch', details: errors });

        const current = asObject(target.machine.ambp);
        target.machine.ambp = deepMerge(current, normalized);

        const result = await Vcpps.updateOne(
            { 'payload.vcppsId': vcppsId },
            { $set: { 'payload.data.processAreas': doc.payload.data.processAreas } }
        );
        return res.json({ ok: true, modified: result.modifiedCount, sku, processAreaId, machineId });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}:
 *   patch:
 *     summary: Update simulation status and/or AI control
 *     description: >
 *       Updates only `payload.aiControl` and/or `payload.status` for the
 *       document identified by `payload.vcppsId`.
 *       `aiControl` follows frontend format (`"yes"` / `"no"`), and booleans
 *       are accepted in request body and normalized to that format.
 *       Changing `status` is allowed only when AI control is enabled:
 *       already `"yes"` in DB, or set to `"yes"` in the same request.
 *
 *       Examples (curl):
 *
 *       - Enable AI control:
 *         `curl -sS -X PATCH "https://api.tiemac.com/vcpps/VCPPS-ID" -H "X-API-Key: YOUR_API_KEY" -H "Content-Type: application/json" -d '{"aiControl":"yes"}'`
 *       - Enable AI and start simulation:
 *         `curl -sS -X PATCH "https://api.tiemac.com/vcpps/VCPPS-ID" -H "X-API-Key: YOUR_API_KEY" -H "Content-Type: application/json" -d '{"aiControl":"yes","status":"running"}'`
 *       - Only change status to stopped (requires aiControl already "yes"):
 *         `curl -sS -X PATCH "https://api.tiemac.com/vcpps/VCPPS-ID" -H "X-API-Key: YOUR_API_KEY" -H "Content-Type: application/json" -d '{"status":"stopped"}'`
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema:
 *           type: string
 *         example: VCPPS-user1-1710000000000
 *         description: Value of `payload.vcppsId` on the stored document
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             minProperties: 1
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [running, stopped]
 *                 description: Simulation run state; only running or stopped (not created). Allowed only if aiControl is yes (on doc or same request)
 *               aiControl:
 *                 type: string
 *                 enum:
 *                   - 'yes'
 *                   - 'no'
 *                 description: Frontend AI-control flag
 *           examples:
 *             setAiControlYes:
 *               summary: Enable AI control
 *               value:
 *                 aiControl: 'yes'
 *             setStatusRunningWithAi:
 *               summary: Enable AI and set status to running
 *               value:
 *                 aiControl: 'yes'
 *                 status: running
 *             setStatusStoppedOnly:
 *               summary: Set status only (requires aiControl already yes)
 *               value:
 *                 status: stopped
 *     responses:
 *       200:
 *         description: Document matched; `modified` is MongoDB modified count (0 if values unchanged)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [ok, modified]
 *               properties:
 *                 ok:
 *                   type: boolean
 *                 modified:
 *                   type: integer
 *       400:
 *         description: Missing/invalid body or enum value
 *       403:
 *         description: status change rejected — aiControl is not enabled on the document
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: No document with this `payload.vcppsId`
 *       500:
 *         description: Server error
 */
app.patch('/vcpps/:vcppsId', express.json(), async (req, res) => {
    try {
        const { vcppsId } = req.params;
        const { status, aiControl: aiControlRaw } = req.body || {};
        const allowedStatus = new Set(['running', 'stopped']);

        const aiParsed = parseAiControlInput(aiControlRaw);
        if (aiControlRaw !== undefined && aiParsed === null) {
            return res.status(400).json({ error: 'aiControl must be "yes", "no", or a boolean (normalized to yes/no)' });
        }

        if (status === undefined && aiParsed === undefined) {
            return res.status(400).json({ error: 'Provide at least one of: status, aiControl' });
        }
        if (status !== undefined && !allowedStatus.has(status)) {
            return res.status(400).json({ error: `status must be one of: ${[...allowedStatus].join(', ')}` });
        }

        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) {
            return res.status(404).json({ error: 'vCPPS not found' });
        }

        const currentAi = doc.payload && doc.payload.aiControl;
        const effectiveAi = aiParsed !== undefined ? aiParsed : currentAi;
        if (status !== undefined && !isAiControlEnabled(effectiveAi)) {
            return res.status(403).json({
                error: 'status can only be changed when payload.aiControl is "yes"; set aiControl to "yes" first or in the same request',
            });
        }

        const $set = {};
        if (aiParsed !== undefined) {
            $set['payload.aiControl'] = aiParsed;
        }
        if (status !== undefined) {
            $set['payload.status'] = status;
        }

        const result = await Vcpps.updateOne({ 'payload.vcppsId': vcppsId }, { $set });
        res.json({ ok: true, modified: result.modifiedCount });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/documents/upload:
 *   post:
 *     summary: Upload a document for one simulation
 *     description: >
 *       Multipart upload endpoint for Georgia Tech integration.
 *       Proxies file + metadata to BaSyx using submodel IDs derived from vcppsId.
 *       For BOM uploads, `skuId` is required and routes to `BOM_{skuId}_{companyId}_{simName}`.
 *       NOTE — one slot per docType: uploading a second file of the same type overwrites the previous one permanently (no version history).
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [docType, file]
 *             properties:
 *               docType: { type: string, enum: [OperatingManual, SafetyDataSheet, Certifications, Drawings, SOP, VendorManual, Other, MaintenanceDoc, BOMSourceFile], description: 'OperatingManual/SafetyDataSheet/Certifications/Drawings/SOP/VendorManual/Other → HandoverDocumentation; MaintenanceDoc → Maintenance submodel; BOMSourceFile → BOM submodel for selected SKU (requires skuId)' }
 *               target: { type: string, enum: [machinery, process-area], description: Optional for non-BOM uploads; defaults to machinery }
 *               skuId: { type: string, description: 'Required when docType is BOMSourceFile. If only one SKU exists the server auto-selects it. Get available SKU IDs from GET /vcpps/{vcppsId}/documents response field availableSkuIds.', example: '' }
 *               file: { type: string, format: binary }
 *               docTitle: { type: string, example: '' }
 *               docVersion: { type: string, example: '' }
 *               effectiveDate: { type: string, example: '' }
 *               vendor: { type: string, example: '' }
 *               description: { type: string, example: '' }
 *               tags: { type: string, description: Comma-separated tags, example: '' }
 *               uploadedBy: { type: string, example: '' }
 *     responses:
 *       200: { description: Document uploaded successfully }
 *       400: { description: Missing/invalid required fields or ambiguous BOM SKU; response includes availableSkuIds when relevant }
 *       401: { description: Unauthorized }
 *       404: { description: vCPPS not found }
 *       500: { description: Server error }
 */
app.post('/vcpps/:vcppsId/documents/upload', upload.single('file'), async (req, res) => {
    try {
        const { vcppsId } = req.params;
        const {
            docType,
            target,
            skuId,
            docTitle,
            docVersion,
            effectiveDate,
            vendor,
            description,
            tags,
            uploadedBy,
        } = req.body || {};
        const file = req.file;

        if (!docType || !file) {
            return res.status(400).json({ error: 'docType and file are required' });
        }

        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) return res.status(404).json({ error: 'vCPPS not found' });

        const submodels = deriveDocumentSubmodels(doc.payload || {});
        if (!submodels) {
            return res.status(400).json({ error: 'Unable to derive submodel IDs from vcppsId record' });
        }

        const route = resolveDocTypeRoute(docType, skuId);
        const skuList = getSkuListFromPayload(doc.payload || {});

        let resolvedSkuId = skuId;
        if (route.route === 'bom' && !resolvedSkuId) {
            if (skuList.length === 1) {
                resolvedSkuId = skuList[0];
            } else {
                return res.status(400).json({
                    error: 'skuId is required when docType is BOM and multiple SKUs are available',
                    availableSkuIds: skuList,
                });
            }
        }

        if (route.error && route.route !== 'bom') return res.status(400).json({ error: route.error });

        const normalizedTarget = String(target || '').trim().toLowerCase();
        if (normalizedTarget && !['machinery', 'process-area', 'processarea'].includes(normalizedTarget)) {
            return res.status(400).json({ error: 'target must be one of: machinery, process-area' });
        }

        let submodelId = normalizedTarget === 'process-area' || normalizedTarget === 'processarea'
            ? submodels.processArea
            : submodels.machinery;
        if (route.route === 'maintenance') submodelId = submodels.maintenance;
        if (route.route === 'bom') submodelId = `https://tiemaccorporation.com/ids/Submodel/BOM_${resolvedSkuId}_${submodels.suffix}`;

        const encodedSmId = encodeBase64Url(submodelId);
        const baseUrl = `${BASYX_BASE_URL}/submodels/${encodedSmId}/submodel-elements`;
        const resolvedContentType = file.mimetype || 'application/octet-stream';

        const fileElement = {
            idShort: route.idShort,
            modelType: 'File',
            contentType: resolvedContentType,
            value: '',
        };
        await upsertFileElement(baseUrl, route.idShort, fileElement, submodelId);

        const formData = new FormData();
        formData.append('file', file.buffer, { filename: file.originalname, contentType: resolvedContentType });
        formData.append('fileName', file.originalname);
        await axios.put(`${baseUrl}/${route.idShort}/attachment`, formData, {
            headers: formData.getHeaders(),
        });

        const metaIdShort = `${route.idShort}_Meta`;
        const now = new Date().toISOString();
        const metaElement = {
            idShort: metaIdShort,
            modelType: 'SubmodelElementCollection',
            value: [
                { idShort: 'Title', modelType: 'Property', valueType: 'xs:string', value: docTitle || '' },
                { idShort: 'OriginalFilename', modelType: 'Property', valueType: 'xs:string', value: file.originalname },
                { idShort: 'Version', modelType: 'Property', valueType: 'xs:string', value: docVersion || '' },
                { idShort: 'EffectiveDate', modelType: 'Property', valueType: 'xs:string', value: effectiveDate || '' },
                { idShort: 'UploadedBy', modelType: 'Property', valueType: 'xs:string', value: uploadedBy || '' },
                { idShort: 'UploadedAt', modelType: 'Property', valueType: 'xs:dateTime', value: now },
                { idShort: 'Vendor', modelType: 'Property', valueType: 'xs:string', value: vendor || '' },
                { idShort: 'Description', modelType: 'Property', valueType: 'xs:string', value: description || '' },
                { idShort: 'Tags', modelType: 'Property', valueType: 'xs:string', value: tags || '' },
                { idShort: 'ContentType', modelType: 'Property', valueType: 'xs:string', value: resolvedContentType },
                { idShort: 'RelatedAsset', modelType: 'Property', valueType: 'xs:string', value: submodelId },
                ...unapprovedDocumentMeta(),
            ],
        };

        try {
            await axios.post(`${BASYX_BASE_URL}/submodels/${encodedSmId}/submodel-elements`, metaElement, {
                headers: { 'Content-Type': 'application/json' },
            });
        } catch (metaErr) {
            if (metaErr && metaErr.response && metaErr.response.status === 409) {
                await axios.put(`${baseUrl}/${metaIdShort}`, metaElement, {
                    headers: { 'Content-Type': 'application/json' },
                });
            } else {
                throw metaErr;
            }
        }

        return res.json({
            ok: true,
            vcppsId,
            submodelId,
            idShort: route.idShort,
            skuId: route.route === 'bom' ? resolvedSkuId : null,
            target: route.route === 'bom'
                ? 'bom'
                : route.route === 'maintenance'
                    ? 'maintenance'
                    : (submodelId === submodels.processArea ? 'process-area' : 'machinery'),
        });
    } catch (err) {
        const details = err && err.response ? err.response.data : undefined;
        return res.status(500).json({ error: err.message, details });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/documents:
 *   get:
 *     summary: List uploaded documents for one simulation
 *     description: >
 *       Lists all File elements (with metadata) across Machinery HandoverDocumentation,
 *       ProcessArea HandoverDocumentationPA, Maintenance, and BOM submodels for all SKUs.
 *       Response includes `availableSkuIds` for client-side SKU selection.
 *       Each document also includes `approvedForAi`, `approverRole`, `approverUserId`,
 *       and `approverName`. Missing approval metadata means not approved.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Documents found }
 *       401: { description: Unauthorized }
 *       404: { description: vCPPS not found }
 *       500: { description: Server error }
 */
app.get('/vcpps/:vcppsId/documents', async (req, res) => {
    try {
        const { vcppsId } = req.params;
        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) return res.status(404).json({ error: 'vCPPS not found' });

        const submodels = deriveDocumentSubmodels(doc.payload || {});
        if (!submodels) {
            return res.status(400).json({ error: 'Unable to derive submodel IDs from vcppsId record' });
        }

        const skuList = getSkuListFromPayload(doc.payload || {});
        const entries = [
            { section: 'machinery', submodelId: submodels.machinery },
            { section: 'processArea', submodelId: submodels.processArea },
            { section: 'maintenance', submodelId: submodels.maintenance },
            ...skuList.map((skuId) => ({
                section: 'bom',
                skuId,
                submodelId: `https://tiemaccorporation.com/ids/Submodel/BOM_${skuId}_${submodels.suffix}`,
            })),
        ];

        const strict = req.query.strict === 'true';
        const grouped = {};
        const all = [];
        for (const entry of entries) {
            const docsForSubmodel = await fetchSubmodelFiles(entry.submodelId, strict);
            const mapped = docsForSubmodel.map((d) => ({ ...d, section: entry.section, skuId: entry.skuId || null }));
            grouped[entry.submodelId] = mapped;
            all.push(...mapped);
        }

        return res.json({
            vcppsId,
            ...(strict
                ? {
                      complete: true,
                      tenantId: doc.payload.tenantId,
                      aasShellId: `https://tiemaccorporation.com/ids/AAS/SimulationAAS_${submodels.suffix}`,
                  }
                : {}),
            availableSkuIds: skuList,
            submodels: entries,
            count: all.length,
            documents: all,
            grouped,
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

/**
 * @swagger
 * /vcpps/{vcppsId}/documents/{submodel}/{idShort}/download:
 *   get:
 *     summary: Download a document attachment
 *     description: |
 *       Redirects to the BaSyx attachment URL for the given document.
 *
 *       | What you uploaded | `submodel` value | `idShort` value |
 *       |---|---|---|
 *       | OperatingManual to machinery | `machinery` | `OperatingManual` |
 *       | SafetyDataSheet to machinery | `machinery` | `SafetyDataSheet` |
 *       | Certifications to machinery | `machinery` | `Certifications` |
 *       | Drawings to machinery | `machinery` | `Drawings` |
 *       | SOP to machinery | `machinery` | `SOP` |
 *       | VendorManual to machinery | `machinery` | `VendorManual` |
 *       | Other to machinery | `machinery` | `Other` |
 *       | Any doc to process-area | `process-area` | same `idShort` as above |
 *       | MaintenanceDoc | `maintenance` | `MaintenanceDoc` |
 *       | BOMSourceFile for SKU1 | `bom-SKU1` | `SourceFile` |
 *
 *       BOM formats:
 *       - `submodel=bom-SKU1` (recommended): `skuId` query is optional
 *       - `submodel=bom` (legacy): pass `skuId` as query parameter
 *
 *       Note: Swagger UI may show binary response as text preview; use the Download button to save the actual file.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: submodel
 *         required: true
 *         description: Use one of `machinery`, `process-area`, `maintenance`, `bom`, or `bom-{skuId}` (e.g. `bom-SKU1`)
 *         schema: { type: string, example: process-area }
 *       - in: path
 *         name: idShort
 *         required: true
 *         description: Valid values depend on submodel. For maintenance use only `MaintenanceDoc`; for BOM use only `SourceFile`.
 *         schema: { type: string, example: MaintenanceDoc }
 *       - in: query
 *         name: skuId
 *         required: false
 *         description: Required only when `submodel=bom` (legacy style).
 *         schema: { type: string }
 *     responses:
 *       200: { description: Binary file stream from BaSyx attachment endpoint }
 *       400: { description: Invalid submodel or missing skuId for BOM }
 *       401: { description: Unauthorized }
 *       404: { description: vCPPS not found }
 *       500: { description: Server error }
 */
/**
 * @swagger
 * /vcpps/{vcppsId}/documents/{submodel}/{idShort}/ai-approval:
 *   post:
 *     summary: Write AI approval back onto the same AAS document record
 *     description: >
 *       Workbench and Tenant Admin approvals update the same document metadata.
 *       The caller must identify the acting user with userId or email.
 *       The user must resolve to role Admin through /user-context (tenant_admin).
 *       approvedForAi true stores role Admin plus that user's id and name.
 *       approvedForAi false clears the approval on the same record.
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: vcppsId
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: submodel
 *         required: true
 *         schema: { type: string, example: machinery }
 *       - in: path
 *         name: idShort
 *         required: true
 *         schema: { type: string, example: OperatingManual }
 *       - in: query
 *         name: skuId
 *         required: false
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [approvedForAi]
 *             properties:
 *               approvedForAi: { type: boolean }
 *               userId: { type: string, description: Users.user_id of the approving Admin }
 *               email: { type: string, description: Used when userId is omitted }
 *     responses:
 *       200: { description: Same document approval record updated }
 *       400: { description: Missing fields or invalid submodel }
 *       403: { description: Acting user is not Admin }
 *       404: { description: User, vCPPS, or document metadata not found }
 */
app.post('/vcpps/:vcppsId/documents/:submodel/:idShort/ai-approval', express.json(), async (req, res) => {
    try {
        const { vcppsId, submodel, idShort } = req.params;
        const approvedForAi = req.body && req.body.approvedForAi;
        const userId = req.body && typeof req.body.userId === 'string' ? req.body.userId.trim() : '';
        const email = req.body && typeof req.body.email === 'string' ? req.body.email.trim() : '';
        const skuId = typeof req.query.skuId === 'string' ? req.query.skuId : '';
        if (typeof approvedForAi !== 'boolean') {
            return res.status(400).json({ error: 'approvedForAi boolean is required' });
        }
        if (!userId && !email) {
            return res.status(400).json({ error: 'Provide userId or email for the approving user' });
        }
        const safeIdShort = sanitizeIdShort(idShort);
        if (!safeIdShort || safeIdShort.endsWith('_Meta')) {
            return res.status(400).json({ error: 'idShort is invalid' });
        }

        let user = null;
        if (userId) {
            user = await User.findOne({ user_id: userId }, 'user_id user_email user_username user_name company_id -_id').lean();
        }
        if (!user && email) {
            user = await User.findOne({ user_email: email }, 'user_id user_email user_username user_name company_id -_id').lean();
        }
        if (!user) return res.status(404).json({ error: 'User context not found' });

        const approvalRole = await resolveDocumentApprovalRole(user);
        if (approvalRole.role !== 'Admin') {
            return res.status(403).json({ error: 'Only an Admin can approve a document for AI use', role: approvalRole.role });
        }

        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) return res.status(404).json({ error: 'vCPPS not found' });
        const submodels = deriveDocumentSubmodels(doc.payload || {});
        if (!submodels) {
            return res.status(400).json({ error: 'Unable to derive submodel IDs from vcppsId record' });
        }
        const target = resolveDocumentSubmodelId(submodels, submodel, skuId);
        if (target.error) return res.status(target.status).json({ error: target.error });

        const encodedSmId = encodeBase64Url(target.submodelId);
        const metaIdShort = `${safeIdShort}_Meta`;
        const metaUrl = `${BASYX_BASE_URL}/submodels/${encodedSmId}/submodel-elements/${metaIdShort}`;
        let existing;
        try {
            const current = await axios.get(metaUrl);
            existing = current.data;
        } catch (err) {
            if (err && err.response && err.response.status === 404) {
                return res.status(404).json({ error: 'Document metadata not found' });
            }
            throw err;
        }

        const nextValue = mergeMetaProperties(
            existing && existing.value,
            approvalMetaProperties(approvedForAi, {
                userId: user.user_id || userId,
                name: user.user_name || user.user_username || user.user_email || '',
            })
        );
        await axios.put(metaUrl, {
            idShort: metaIdShort,
            modelType: 'SubmodelElementCollection',
            value: nextValue,
        }, { headers: { 'Content-Type': 'application/json' } });

        const meta = {};
        for (const child of nextValue) {
            if (child && child.modelType === 'Property') meta[child.idShort] = child.value || '';
        }
        return res.json({
            ok: true,
            vcppsId,
            submodelId: target.submodelId,
            idShort: safeIdShort,
            ...mapDocumentApproval(meta),
        });
    } catch (err) {
        const details = err && err.response ? err.response.data : undefined;
        return res.status(500).json({ error: err.message, details });
    }
});

app.get('/vcpps/:vcppsId/documents/:submodel/:idShort/download', async (req, res) => {
    try {
        const { vcppsId, submodel, idShort } = req.params;
        let skuId = typeof req.query.skuId === 'string' ? req.query.skuId : '';
        const doc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        if (!doc) return res.status(404).json({ error: 'vCPPS not found' });

        const submodels = deriveDocumentSubmodels(doc.payload || {});
        if (!submodels) {
            return res.status(400).json({ error: 'Unable to derive submodel IDs from vcppsId record' });
        }

        const target = resolveDocumentSubmodelId(submodels, submodel, skuId);
        if (target.error) return res.status(target.status).json({ error: target.error });
        const targetSubmodelId = target.submodelId;

        const downloadUrl = `${BASYX_BASE_URL}/submodels/${encodeBase64Url(targetSubmodelId)}/submodel-elements/${idShort}/attachment`;
        const upstream = await axios.get(downloadUrl, {
            responseType: 'arraybuffer',
            validateStatus: () => true,
        });

        if (upstream.status >= 400) {
            const bodyText = Buffer.isBuffer(upstream.data)
                ? upstream.data.toString('utf-8')
                : String(upstream.data || '');
            return res.status(upstream.status).send(bodyText);
        }

        let contentType = upstream.headers && upstream.headers['content-type']
            ? upstream.headers['content-type']
            : 'application/octet-stream';
        // BaSyx sometimes returns 'application/json' as content-type even for binary files.
        // When that happens, sniff the buffer for PDF magic bytes; otherwise serve as octet-stream.
        if (String(contentType).toLowerCase().includes('application/json')) {
            const buf = Buffer.isBuffer(upstream.data) ? upstream.data : Buffer.from(upstream.data);
            if (buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
                contentType = 'application/pdf';
            } else {
                contentType = 'application/octet-stream';
            }
        }
        const safeName = `${sanitizeIdShort(idShort) || 'document'}${extensionForContentType(contentType)}`;

        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        return res.status(200).send(Buffer.from(upstream.data));
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// ---- Start ----
async function startServer() {
    await mongoose.connect(MONGO_URI);
    console.log('✅ MongoDB connected');
    return app.listen(PORT, () => {
        console.log(`🚀 vCPPS API running on port ${PORT}`);
    });
}

if (require.main === module) {
    startServer().catch((err) => {
        console.error('❌ MongoDB connection error:', err.message);
        process.exit(1);
    });
}

module.exports = { app, startServer, User, Vcpps };

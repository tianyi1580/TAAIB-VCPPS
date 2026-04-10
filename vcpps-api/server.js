require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const swaggerUi = require('swagger-ui-express');
const swaggerJsdoc = require('swagger-jsdoc');

const app = express();
const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI;
const API_KEY = process.env.API_KEY;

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
 * /tenants:
 *   get:
 *     summary: List all tenants (users)
 *     description: >
 *       Returns all tenant/user records from the `Users` collection.
 *       This endpoint is intended for discovery/mapping and returns core
 *       identity + tenancy fields used by the vCPPS platform.
 *
 *       Example:
 *
 *       `curl -sS "https://api.tiemac.com/tenants" -H "X-API-Key: YOUR_API_KEY"`
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Array of tenant objects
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
// GET /tenants - list of all users (tenants)
app.get('/tenants', async (req, res) => {
    try {
        const users = await User.find({}, 'user_id user_email user_username user_name company_id user_plan -_id').lean();
        res.json(users);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /tenant-context?userId=...&email=... - resolve one tenant by identity
app.get('/tenant-context', async (req, res) => {
    try {
        const userId = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
        const email = typeof req.query.email === 'string' ? req.query.email.trim() : '';
        if (!userId && !email) {
            return res.status(400).json({ error: 'Provide userId or email query param' });
        }

        let user = null;
        if (userId) {
            user = await User.findOne({ user_id: userId }, 'user_id user_email company_id user_plan -_id').lean();
        }
        if (!user && email) {
            user = await User.findOne({ user_email: email }, 'user_id user_email company_id user_plan -_id').lean();
        }
        if (!user) {
            return res.status(404).json({ error: 'Tenant context not found' });
        }

        return res.json({
            user_id: user.user_id || null,
            user_email: user.user_email || null,
            company_id: user.company_id || null,
            user_plan: user.user_plan || null,
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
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

// ---- Start ----

mongoose.connect(MONGO_URI).then(() => {
    console.log('✅ MongoDB connected');
    app.listen(PORT, () => {
        console.log(`🚀 vCPPS API running on port ${PORT}`);
    });
}).catch(err => {
    console.error('❌ MongoDB connection error:', err.message);
    process.exit(1);
});

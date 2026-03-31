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

/**
 * @swagger
 * /vcpps-list:
 *   get:
 *     summary: List all vCPPS instances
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
 * /vcpps/{vcppsId}:
 *   patch:
 *     summary: Update simulation status and/or AI control
 *     description: >
 *       Patches only `payload.aiControl` and/or `payload.status` in MongoDB (uibuilder / Node-RED shape).
 *       `aiControl` is the string `yes` or `no` (same as the frontend); stored in Mongo as `yes`/`no`.
 *       JSON booleans `true`/`false` in the body are accepted and normalized to `yes`/`no`.
 *       Changing `status` is allowed only when AI is on: `payload.aiControl === "yes"` on the document, or
 *       `aiControl: "yes"` in the same request.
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
 *                 description: FE format; when yes, external AI may update status via this API
 *           examples:
 *             enableAi:
 *               summary: Turn on AI control (FE)
 *               value:
 *                 aiControl: 'yes'
 *             statusWhenAiOn:
 *               summary: Same request as enabling AI
 *               value:
 *                 aiControl: 'yes'
 *                 status: running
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

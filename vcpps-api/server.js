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
            description: 'API for querying vCPPS tenants and instances',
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

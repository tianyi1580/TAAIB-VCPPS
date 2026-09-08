const axios = require('axios');

const GATEWAY_URL = (process.env.GATEWAY_URL || 'http://aas-projection-gateway:5010').replace(/\/$/, '');
const GATEWAY_API_KEY = process.env.GATEWAY_API_KEY || process.env.API_KEY || '';

function gatewayClient() {
    if (!GATEWAY_API_KEY) {
        throw new Error('GATEWAY_API_KEY is not configured on dashboard server');
    }
    return axios.create({
        baseURL: GATEWAY_URL,
        timeout: Number(process.env.GATEWAY_TIMEOUT_MS || 300000),
        headers: {
            'Content-Type': 'application/json',
            'X-API-Key': GATEWAY_API_KEY,
        },
        validateStatus: () => true,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
    });
}

async function requireVerifiedBearer(req, res) {
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ')) {
        res.status(401).json({ status: false, message: 'Authorization Bearer token required' });
        return false;
    }
    try {
        const { getAuthContext } = require('../subscription/middleware/subscriptionAuth');
        const ctx = await getAuthContext(req);
        if (!ctx?.userId) {
            res.status(401).json({ status: false, message: 'Invalid or expired access token' });
            return false;
        }
        req.auth = ctx;
        return true;
    } catch (err) {
        res.status(401).json({ status: false, message: err.message || 'Invalid access token' });
        return false;
    }
}

function forwardUserId(req) {
    return req.headers['x-user-id'] || req.body?.userID || req.body?.userId || '';
}

const proxyGatewayHealth = async (req, res) => {
    if (!(await requireVerifiedBearer(req, res))) return;
    try {
        const client = gatewayClient();
        const upstream = await client.get('/api/aas-gateway/health');
        return res.status(upstream.status).json(upstream.data);
    } catch (err) {
        console.error('[dashboard] gateway health proxy failed:', err.message);
        return res.status(502).json({ status: false, message: 'Gateway unreachable' });
    }
};

const proxySimulationProject = async (req, res) => {
    if (!(await requireVerifiedBearer(req, res))) return;
    try {
        const client = gatewayClient();
        const userId = forwardUserId(req);
        const upstream = await client.post('/api/aas-gateway/simulation/project', req.body, {
            headers: userId ? { 'X-User-Id': userId } : {},
        });
        return res.status(upstream.status).json(upstream.data);
    } catch (err) {
        console.error('[dashboard] gateway simulation/project proxy failed:', err.message);
        return res.status(502).json({ status: false, message: 'Gateway unreachable' });
    }
};

const proxyGatewayJobStatus = async (req, res) => {
    if (!(await requireVerifiedBearer(req, res))) return;
    try {
        const client = gatewayClient();
        const upstream = await client.get(`/api/aas-gateway/jobs/${encodeURIComponent(req.params.jobId)}`);
        return res.status(upstream.status).json(upstream.data);
    } catch (err) {
        console.error('[dashboard] gateway job status proxy failed:', err.message);
        return res.status(502).json({ status: false, message: 'Gateway unreachable' });
    }
};

/** Server-side Create Simulation path (Industry Explorer provision). No HTTP session. */
async function projectSimulationInternal(body, userId) {
    const client = gatewayClient();
    const upstream = await client.post('/api/aas-gateway/simulation/project', body, {
        headers: userId ? { 'X-User-Id': userId } : {},
    });
    return { status: upstream.status, data: upstream.data };
}

async function getGatewayJobInternal(jobId) {
    const client = gatewayClient();
    const upstream = await client.get(`/api/aas-gateway/jobs/${encodeURIComponent(jobId)}`);
    return { status: upstream.status, data: upstream.data };
}

module.exports = {
    proxyGatewayHealth,
    proxySimulationProject,
    proxyGatewayJobStatus,
    projectSimulationInternal,
    getGatewayJobInternal,
};

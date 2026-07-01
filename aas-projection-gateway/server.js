require('dotenv').config();

const express = require('express');
const { connectDB } = require('./db');
const { ensureDefaultApiKeyFromEnv, requireApiKey } = require('./lib/auth');
const { acceptSimulationProject } = require('./services/simulationProjectService');
const { getJobStatus } = require('./services/jobQueryService');

const PORT = Number(process.env.PORT || 5010);
const MONGO_URI = process.env.MONGO_URI;

const app = express();
app.use(express.json({ limit: '200mb' }));
app.use(express.urlencoded({ limit: '200mb', extended: true }));

// Public: internal/docker health only. Not exposed on public internet (expose: 5010 in compose).
app.get('/api/aas-gateway/health', (_req, res) => {
    res.json({ ok: true, service: 'taaib-aas-projection-gateway' });
});

// All routes below require X-API-Key (same pattern as vcpps-api).
app.use(requireApiKey());

app.post('/api/aas-gateway/simulation/project', async (req, res) => {
    try {
        const receivedBy = req.headers['x-user-id'] || req.body?.userID || req.body?.userId || '';
        const result = await acceptSimulationProject(req.body, String(receivedBy));
        return res.status(202).json(result);
    } catch (err) {
        if (err.code === 'SAVE_LOCK_ACTIVE') {
            return res.status(409).json({
                accepted: false,
                message: err.message,
                activeJobId: err.activeJobId,
            });
        }
        console.error('[aas-gateway] simulation/project failed:', err);
        return res.status(500).json({
            accepted: false,
            message: err.message || 'Internal server error',
        });
    }
});

app.get('/api/aas-gateway/jobs/:jobId', async (req, res) => {
    try {
        const job = await getJobStatus(req.params.jobId);
        if (!job) {
            return res.status(404).json({ message: 'Job not found' });
        }
        return res.json(job);
    } catch (err) {
        console.error('[aas-gateway] jobs/:jobId failed:', err);
        return res.status(500).json({ message: err.message || 'Internal server error' });
    }
});

async function start() {
    await connectDB(MONGO_URI);
    await ensureDefaultApiKeyFromEnv();
    const Task = require('./models/Task');
    const Fragment = require('./models/Fragment');
    console.log('[aas-gateway] Mongo collections:', {
        build: 'b2-projection-v5-pa-submodels',
        tasks: Task.collection.collectionName,
        fragments: Fragment.collection.collectionName,
        db: require('mongoose').connection.name,
        host: require('mongoose').connection.host,
    });
    app.listen(PORT, () => {
        console.log(`[aas-gateway] listening on port ${PORT}`);
    });
}

start().catch((err) => {
    console.error('[aas-gateway] startup failed:', err);
    process.exit(1);
});

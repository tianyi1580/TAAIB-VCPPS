require('dotenv').config();
const express = require('express');
const connectDB = require('./db');
const multer = require('multer');
const {
    verifyuser,
    savesimulation,
    getsimulations,
    getsimulationsPaged,
    verifyusernew,
    saveuser,
    decodetoken,
    getsimulation,
    savesimulationdraft,
    getsimulationdrafts,
    getsimulationdraftsPaged,
    getsimulationdraft,
    deletesimulationdraft,
    deletesimulation,
    uploaddocument,
    approveAasDocumentForAi,
    getsimulationsbycompany} = require("./users/users");
const { simulationDeleteAuth } = require('./middleware/simulationDeleteAuth');
const {
    proxyGatewayHealth,
    proxySimulationProject,
    proxyGatewayJobStatus,
} = require('./users/gatewayProxy');

const { subscriptionRouter, initSubscriptionModule } = require('./subscription');
const {
  enforceSimulationCreate,
  enforceSimulationRetrieval,
  recordSimulationCreated,
} = require('./subscription/enforcement/simulationLimits');
const { requireFeatureAccess } = require('./subscription/enforcement/featureAccess');
const { requireTenantRolePermission } = require('./subscription/enforcement/tenantRoleEnforcement');
const { requireAuth } = require('./subscription/middleware/subscriptionAuth');
const { requireCompanyAccess } = require('./subscription/services/tenantIsolation');
const { defaultCompanyId } = require('./subscription/enforcement/featureAccess');
const { attachCompanyForSimRead } = require('./middleware/simReadAccess');
const webhookRoutes = require('./subscription/routes/webhookRoutes');
const { registrationRateLimit } = require('./subscription/middleware/rateLimit');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

const app = express();
const PORT = process.env.PORT || 3000;

const requireSimulationView = requireFeatureAccess({ featureKey: 'simulation_module', scope: 'view' });
const requireSimulationCreate = requireFeatureAccess({ featureKey: 'simulation_module', scope: 'create' });
const requireSimulationCreateRole = requireTenantRolePermission('canCreateSimulation', defaultCompanyId);
const requireSimulationViewRole = requireTenantRolePermission('canViewSimulation', defaultCompanyId);
const requireSimulationDeleteRole = requireTenantRolePermission('canDeleteSimulation', defaultCompanyId);
const requireUploadRole = requireTenantRolePermission('canUploadData', (req) =>
  req.body?.companyID || req.body?.companyId || req.query?.companyId);
const requireHistoricalUpload = requireFeatureAccess({
  featureKey: 'historical_data_upload',
  scope: 'upload',
  getCompanyId: (req) => req.body?.companyID || req.body?.companyId || req.query?.companyId,
});
const requireBasyxVisual = requireFeatureAccess({
  featureKey: 'basyx_visual_access',
  scope: 'view',
  getCompanyId: (req) => req.body?.companyID || req.body?.companyId || req.query?.companyId || req.headers['x-company-id'],
});
const requirePrivateCloud = requireFeatureAccess({
  featureKey: 'private_cloud_tenancy',
  scope: 'view',
  getCompanyId: (req) => req.body?.companyID || req.body?.companyId || req.query?.companyId || req.headers['x-company-id'],
});
const requireOip3d = requireFeatureAccess({
  featureKey: 'oip_3d_visualization',
  scope: 'view',
  getCompanyId: (req) => req.body?.companyID || req.body?.companyId || req.query?.companyId || req.headers['x-company-id'],
});
const requireOip3dExecute = requireFeatureAccess({
  featureKey: 'oip_3d_visualization',
  scope: 'execute',
  getCompanyId: (req) => req.body?.companyID || req.body?.companyId || req.query?.companyId || req.headers['x-company-id'],
});
const requireRuntimeIoConnect = requireFeatureAccess({
  featureKey: 'runtime_io_machine',
  scope: 'connect',
  getCompanyId: (req) => req.body?.companyID || req.body?.companyId || req.query?.companyId || req.headers['x-company-id'],
});
const requireFeatureCompanyAccess = requireCompanyAccess((req) =>
  req.body?.companyID || req.body?.companyId || req.query?.companyId || req.query?.companyID || req.headers['x-company-id']
);

// Stripe webhooks require raw body — mount BEFORE express.json()
// Mount at both paths: direct local dev uses /api/subscription; production nginx strips /api prefix.
function mountSubscriptionApi(prefix) {
  const base = prefix ? `${prefix}/subscription` : '/subscription';
  app.use(`${base}/webhooks`, webhookRoutes);
}
mountSubscriptionApi('/api');
mountSubscriptionApi('');

app.use(express.json({ limit: '200mb' }));
app.use(express.urlencoded({ limit: '200mb', extended: true }));

// Subscription module — dual mount for nginx /api strip in production
app.use('/api/subscription', subscriptionRouter);
app.use('/subscription', subscriptionRouter);

// Starter document public catalog (Phase E–G).
// Dual mount: local/dev uses /api/public; production nginx strips /api → /public/...
// SPA HTML for /public/starter-use-cases is served by dashboard nginx static, not Node.
const starterDocumentPublicRoutes = require('./subscription/routes/starterDocumentPublicRoutes');
app.use('/api/public', starterDocumentPublicRoutes);
app.use('/public', starterDocumentPublicRoutes);

// Azure Backup Admin gateway (CP05). Prefer nginx keep-prefix → /api/admin/backup/v1.
// Dual mount also covers generic /api strip → /admin/backup/v1.
const azureBackupProxyRoutes = require('./azure-backup/backupProxyRoutes');
app.use('/api/admin/backup/v1', azureBackupProxyRoutes);
app.use('/admin/backup/v1', azureBackupProxyRoutes);

// External ERP APIs (Bearer or X-API-Key). Dual mount for nginx /api strip.
const externalV1Router = require('./external/v1/externalV1Routes');
app.use('/api/external/v1', externalV1Router);
app.use('/external/v1', externalV1Router);

// Grafana Phase 1: first-vCPPS outbox hook (Node-RED -> dashboard server)
const grafanaInternalRoutes = require('./subscription/routes/grafanaInternalRoutes');
app.use('/api/internal/grafana', grafanaInternalRoutes);
app.use('/internal/grafana', grafanaInternalRoutes);

// Edge hosts (intelligence, …): nginx auth_request after oauth2-proxy
const edgeAccessRoutes = require('./subscription/routes/edgeAccessRoutes');
app.use('/api/subscription/internal', edgeAccessRoutes);
app.use('/subscription/internal', edgeAccessRoutes);

app.get('/api', (req, res) => {
    res.send('Hello from Node.js with MongoDB!');
});

app.post('/verifyuser', registrationRateLimit, async (req, res) => {
    await verifyusernew(req, res);
});

app.post("/decode", registrationRateLimit, async (req, res) => {
    await decodetoken(req, res);
});

app.post('/saveuser', registrationRateLimit, requireAuth, async (req, res) => {
    await saveuser(req, res);
});

app.post('/savesimulation', requireAuth, requireFeatureCompanyAccess, requireSimulationCreate, requireSimulationCreateRole, async (req, res) => {
    try {
        const { companyID } = req.body;
        const block = await enforceSimulationCreate(companyID);
        if (block?.blocked) return res.status(block.statusCode).json(block.body);
        const result = await savesimulation(req, res);
        if (result?.ok && result.newSimulation) {
            await recordSimulationCreated(companyID);
        }
    } catch (err) {
        res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/getsimulations', requireAuth, attachCompanyForSimRead, async (req, res) => {
    try {
        await getsimulations(req, res);
    } catch (err) {
        console.error('[getsimulations]', err);
        if (!res.headersSent) res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/getsimulations-paged', requireAuth, attachCompanyForSimRead, async (req, res) => {
    try {
        await getsimulationsPaged(req, res);
    } catch (err) {
        console.error('[getsimulations-paged]', err);
        if (!res.headersSent) res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/getsimulation', requireAuth, attachCompanyForSimRead, async (req, res) => {
    try {
        const { companyID, smid } = req.body;
        if (companyID && smid) {
            const SimulationHistory = require('./models/SimulationHistory');
            const records = await SimulationHistory.find({ simulationSMID: smid });
            const simulation = records[0];
            if (simulation) {
                const block = await enforceSimulationRetrieval(companyID, simulation);
                if (block?.blocked) return res.status(block.statusCode).json(block.body);
            } else {
                const block = await enforceSimulationRetrieval(companyID, { createdAt: new Date() });
                if (block?.blocked) return res.status(block.statusCode).json(block.body);
            }
        } else {
            const block = await enforceSimulationRetrieval(companyID, { createdAt: new Date() });
            if (block?.blocked) return res.status(block.statusCode).json(block.body);
        }
        await getsimulation(req, res);
    } catch (err) {
        res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/getsimulationsbycompany', requireAuth, attachCompanyForSimRead, async (req, res) => {
    try {
        await getsimulationsbycompany(req, res);
    } catch (err) {
        console.error('[getsimulationsbycompany]', err);
        if (!res.headersSent) res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/savesimulationdraft', requireAuth, requireFeatureCompanyAccess, requireSimulationCreate, requireSimulationCreateRole, async (req, res) => {
    await savesimulationdraft(req, res);
});

app.post('/getsimulationdrafts', requireAuth, attachCompanyForSimRead, async (req, res) => {
    try {
        await getsimulationdrafts(req, res);
    } catch (err) {
        console.error('[getsimulationdrafts]', err);
        if (!res.headersSent) res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/getsimulationdrafts-paged', requireAuth, attachCompanyForSimRead, async (req, res) => {
    try {
        await getsimulationdraftsPaged(req, res);
    } catch (err) {
        console.error('[getsimulationdrafts-paged]', err);
        if (!res.headersSent) res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/getsimulationdraft', requireAuth, attachCompanyForSimRead, async (req, res) => {
    try {
        await getsimulationdraft(req, res);
    } catch (err) {
        console.error('[getsimulationdraft]', err);
        if (!res.headersSent) res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/deletesimulationdraft', requireAuth, requireFeatureCompanyAccess, requireSimulationCreate, requireSimulationCreateRole, async (req, res) => {
    await deletesimulationdraft(req, res);
});

app.post('/deletesimulation', requireAuth, requireFeatureCompanyAccess, simulationDeleteAuth, async (req, res) => {
    try {
        // Delete is gated by simulationDeleteAuth (simulation_admin / tenant_admin / platform admin).
        // Plan-level delete scope caused false blocks for legacy and internal users; do not re-check here.
        await deletesimulation(req, res);
    } catch (err) {
        res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/aas-documents/ai-approval', requireAuth, async (req, res) => {
    try {
        await approveAasDocumentForAi(req, res);
    } catch (err) {
        if (!res.headersSent) res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/uploaddocument', requireAuth, requireFeatureCompanyAccess, upload.single('file'), requireHistoricalUpload, requireUploadRole, async (req, res) => {
    try {
        await uploaddocument(req, res);
        if (res.headersSent && res.statusCode < 400) {
            const { incrementHistoricalUploadUsage } = require('./subscription/services/entitlementService');
            const companyId = req.body?.companyID || req.body?.companyId || req.query?.companyId;
            await incrementHistoricalUploadUsage(companyId);
        }
    } catch (err) {
        if (!res.headersSent) {
            res.status(500).json({ status: false, message: err.message });
        }
    }
});

// Private cloud / OIP / Runtime I/O entitlement gates (plan-level enforcement)
app.get('/subscription-features/private-cloud/status', requireAuth, requireFeatureCompanyAccess, requirePrivateCloud, (req, res) => {
  res.json({ status: true, feature: 'private_cloud_tenancy', allowed: true });
});
app.get('/subscription-features/oip3d/status', requireAuth, requireFeatureCompanyAccess, requireOip3d, (req, res) => {
  res.json({ status: true, feature: 'oip_3d_visualization', allowed: true });
});
app.post('/subscription-features/oip3d/session', requireAuth, requireFeatureCompanyAccess, requireOip3dExecute, async (req, res) => {
  try {
    const { recordOip3dSession } = require('./subscription/services/runtimeIoService');
    const companyId = req.body?.companyID || req.body?.companyId || req.query?.companyId;
    const result = await recordOip3dSession(companyId);
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(403).json({ status: false, message: err.message });
  }
});
app.post('/subscription-features/runtime-io/connect', requireAuth, requireFeatureCompanyAccess, requireRuntimeIoConnect, async (req, res) => {
  try {
    const { connectRuntimeMachine } = require('./subscription/services/runtimeIoService');
    const companyId = req.body?.companyID || req.body?.companyId || req.query?.companyId;
    const result = await connectRuntimeMachine(companyId, req.body?.machineId);
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(403).json({ status: false, message: err.message });
  }
});
app.post('/subscription-features/runtime-io/disconnect', requireAuth, requireFeatureCompanyAccess, requireRuntimeIoConnect, async (req, res) => {
  try {
    const { disconnectRuntimeMachine } = require('./subscription/services/runtimeIoService');
    const companyId = req.body?.companyID || req.body?.companyId || req.query?.companyId;
    const result = await disconnectRuntimeMachine(companyId, req.body?.machineId);
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// AAS Projection Gateway proxy (browser → dashboard server → internal gateway + API key)
app.get('/aas-gateway/health', requireAuth, requireFeatureCompanyAccess, requireBasyxVisual, proxyGatewayHealth);
app.post('/aas-gateway/simulation/project', requireAuth, requireFeatureCompanyAccess, requireBasyxVisual, proxySimulationProject);
app.get('/aas-gateway/jobs/:jobId', requireAuth, requireFeatureCompanyAccess, requireBasyxVisual, proxyGatewayJobStatus);

app.get('/', (req, res) => {
    res.send('Hello from Node.js with MongoDB!');
});

connectDB(process.env.MONGO_URI).then(async () => {
    await initSubscriptionModule();
    app.listen(PORT, () => {
        console.log(`Server running on http://localhost:${PORT}`);
    });
});

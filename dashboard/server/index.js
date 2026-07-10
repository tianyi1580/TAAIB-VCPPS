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
    getsimulationsbycompany} = require("./users/users");
const { simulationDeleteAuth } = require('./middleware/simulationDeleteAuth');
const {
    proxyGatewayHealth,
    proxySimulationProject,
    proxyGatewayJobStatus,
} = require('./users/gatewayProxy');

const { subscriptionRouter, initSubscriptionModule } = require('./subscription');
const { enforceSimulationCreate, enforceSimulationRetrieval, recordSimulationCreated } = require('./subscription/enforcement/simulationLimits');
const webhookRoutes = require('./subscription/routes/webhookRoutes');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

const app = express();
const PORT = process.env.PORT || 3000;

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

app.get('/api', (req, res) => {
    res.send('Hello from Node.js with MongoDB!');
});

app.post('/verifyuser', async (req, res) => {
    await verifyusernew(req, res);
});

app.post("/decode", async (req, res) => {
    await decodetoken(req, res);
});

app.post('/saveuser', async (req, res) => {
    await saveuser(req, res);
});

app.post('/savesimulation', async (req, res) => {
    try {
        const { companyID } = req.body;
        const block = await enforceSimulationCreate(companyID);
        if (block?.blocked) return res.status(block.statusCode).json(block.body);
        await savesimulation(req, res);
        await recordSimulationCreated(companyID);
    } catch (err) {
        res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/getsimulations', async (req, res) => {
    await getsimulations(req, res);
});

app.post('/getsimulations-paged', async (req, res) => {
    await getsimulationsPaged(req, res);
});

app.post('/getsimulation', async (req, res) => {
    try {
        const { companyID, smid } = req.body;
        if (companyID && smid) {
            const SimulationHistory = require('./models/SimulationHistory');
            const records = await SimulationHistory.find({ simulationSMID: smid });
            const simulation = records[0];
            if (simulation) {
                const block = await enforceSimulationRetrieval(companyID, simulation);
                if (block?.blocked) return res.status(block.statusCode).json(block.body);
            }
        }
        await getsimulation(req, res);
    } catch (err) {
        res.status(500).json({ status: false, message: err.message });
    }
});

app.post('/getsimulationsbycompany', async (req, res) => {
    await getsimulationsbycompany(req, res);
});

app.post('/savesimulationdraft', async (req, res) => {
    await savesimulationdraft(req, res);
});

app.post('/getsimulationdrafts', async (req, res) => {
    await getsimulationdrafts(req, res);
});

app.post('/getsimulationdrafts-paged', async (req, res) => {
    await getsimulationdraftsPaged(req, res);
});

app.post('/getsimulationdraft', async (req, res) => {
    await getsimulationdraft(req, res);
});

app.post('/deletesimulationdraft', async (req, res) => {
    await deletesimulationdraft(req, res);
});

app.post('/deletesimulation', simulationDeleteAuth, async (req, res) => {
    await deletesimulation(req, res);
});

app.post('/uploaddocument', upload.single('file'), async (req, res) => {
    await uploaddocument(req, res);
});

// AAS Projection Gateway proxy (browser → dashboard server → internal gateway + API key)
app.get('/aas-gateway/health', proxyGatewayHealth);
app.post('/aas-gateway/simulation/project', proxySimulationProject);
app.get('/aas-gateway/jobs/:jobId', proxyGatewayJobStatus);

app.get('/', (req, res) => {
    res.send('Hello from Node.js with MongoDB!');
});

connectDB(process.env.MONGO_URI).then(async () => {
    await initSubscriptionModule();
    app.listen(PORT, () => {
        console.log(`Server running on http://localhost:${PORT}`);
    });
});

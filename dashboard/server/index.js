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
    uploaddocument,
    getsimulationsbycompany} = require("./users/users");
const {
    proxyGatewayHealth,
    proxySimulationProject,
    proxyGatewayJobStatus,
} = require('./users/gatewayProxy');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
//app.use(express.json());

app.use(express.json({ limit: '200mb' }));
app.use(express.urlencoded({ limit: '200mb', extended: true }));
// Routes


app.get('/api', (req, res) => {
    res.send('Hello from Node.js with MongoDB!');
});

app.post('/verifyuser', async (req, res) => {

    await verifyusernew(req, res);
});

app.post("/decode",async(req,res)=>{

    await decodetoken(req,res)
});

app.post('/saveuser', async (req, res) => {

    await saveuser(req, res);
});

app.post('/savesimulation', async (req, res) => {

    await savesimulation(req, res);

});
app.post('/getsimulations', async (req, res) => {

    await getsimulations(req, res);

});
app.post('/getsimulations-paged', async (req, res) => {
    await getsimulationsPaged(req, res);
});
app.post('/getsimulation', async (req, res) => {

    await getsimulation(req, res);

});
app.post('/getsimulationsbycompany', async (req, res) => {

    await getsimulationsbycompany(req, res);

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
// Start
connectDB(process.env.MONGO_URI).then(() => {
    app.listen(PORT, () => {
        console.log(`🚀 Server running on http://localhost:${PORT}`);
    });
});

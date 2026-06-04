require('dotenv').config();
const express = require('express');
const connectDB = require('./db');
const multer = require('multer');
const { subscriptionRoutes, initSubscriptionModule } = require('./subscription');
const { handlePaymentWebhook } = require('./subscription/routes/webhookHandler');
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

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

const app = express();
const PORT = process.env.PORT || 3000;

// Payment webhooks need raw body (before JSON parser)
app.post(
  '/api/subscription/webhooks/:providerType',
  express.raw({ type: 'application/json' }),
  handlePaymentWebhook
);

app.use(express.json({ limit: '200mb' }));
app.use(express.urlencoded({ limit: '200mb', extended: true }));

app.use('/api/subscription', subscriptionRoutes);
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
app.get('/', (req, res) => {
    res.send('Hello from Node.js with MongoDB!');
});
// Start
connectDB(process.env.MONGO_URI).then(async () => {
    await initSubscriptionModule();
    app.listen(PORT, () => {
        console.log(`🚀 Server running on http://localhost:${PORT}`);
    });
});

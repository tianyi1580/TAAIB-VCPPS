require('dotenv').config();
const express = require('express');
const connectDB = require('./db');
const {verifyuser,savesimulation,getsimulations,verifyusernew,saveuser, decodetoken} = require("./users/users");

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());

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
app.get('/', (req, res) => {
    res.send('Hello from Node.js with MongoDB!');
});
// Start
connectDB(process.env.MONGO_URI).then(() => {
    app.listen(PORT, () => {
        console.log(`🚀 Server running on http://localhost:${PORT}`);
    });
});

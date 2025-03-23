require('dotenv').config();
const express = require('express');
const connectDB = require('./db');
const {verifyuser} = require("./users/users");

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());

// Routes
app.get('/', (req, res) => {
    res.send('Hello from Node.js with MongoDB!');
});

app.get('/api', (req, res) => {
    res.send('Hello from Node.js with MongoDB!');
});

app.post('/api/verifyuser', (req, res) => {

    verifyuser(req, res);
});

// Start
connectDB(process.env.MONGO_URI).then(() => {
    app.listen(PORT, () => {
        console.log(`🚀 Server running on http://localhost:${PORT}`);
    });
});

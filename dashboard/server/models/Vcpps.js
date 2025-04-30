// models/SimulationMapping.js
const mongoose = require('mongoose');

const vcppsSchema = new mongoose.Schema({
    topic: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: false },
    _socketId: { type: String },
    _msgid: { type: String }
});

module.exports = mongoose.model('Vcpps', vcppsSchema);

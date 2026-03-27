// models/SimulationMapping.js
const mongoose = require('mongoose');

const simulationHistorySchema = new mongoose.Schema({
    userID: { type: String, required: true },
    companyID: { type: String, required: true },
    sensorSMID: { type: String, required: false, default: "" },
    actuatorSMID: { type: String, required: false, default: "" },
    simulationSMID: { type: String, required: false, default: "" },
    companySMID: { type: String, required: false, default: "" },
    plcSMID: { type: String, required: false, default: "" },
    processAreaSMID: { type: String, required: false, default: "" },
    machinarySMID: { type: String, required: false, default: "" },
    simulationName: { type: String, required: false, default: "" },
    draftName: { type: String, required: false, default: "" },
    draftSchemaVersion: { type: Number, required: false, default: 1 },
    currentStep: { type: Number, required: false, default: 0 },
    steps: [{ type: String, required: false }],
    isDraft: { type: Boolean, required: false, default: false },
    multiplier:{type:String , required:false},
    metadata: { type: Object },
    simulationData: [{ type: mongoose.Schema.Types.Mixed,required:false }],
    productionTime:{type:String , required:false},
    target:{type:String , required:false},
    productionTarget:{type:String , required:false},
    plcs:  [{ type: mongoose.Schema.Types.Mixed,required:false }],
}, { timestamps: true });

module.exports = mongoose.model('SimulationHistory', simulationHistorySchema);

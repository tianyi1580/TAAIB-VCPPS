// models/SimulationMapping.js
const mongoose = require('mongoose');

const simulationHistorySchema = new mongoose.Schema({
    userID: { type: String, required: true },
    companyID: { type: String, required: true },
    sensorSMID: { type: String, required: true },
    actuatorSMID: { type: String, required: true },
    simulationSMID: { type: String, required: true },
    companySMID: { type: String, required: true },
    plcSMID: { type: String, required: true },
    processAreaSMID: { type: String, required: true },
    machinarySMID: { type: String, required: true },
    vcppsPASMID: { type: String, required: false },
    vcppsMachinarySMID: { type: String, required: false },
    simulationName: { type: String, required: true },
    simulationDescription: { type: String, required: false, default: '' },


    draftName: { type: String, required: false, default: "" },
    draftSchemaVersion: { type: Number, required: false, default: 1 },
    currentStep: { type: Number, required: false, default: 0 },
    steps: [{ type: String, required: false }],
    isDraft: { type: Boolean, required: false, default: false },
    multiplier:{type:String , required:false},
    metadata: { type: Object },
    // When the inline document would exceed MongoDB's 16 MB limit, the heavy
    // fields (metadata, simulationData, plcs) are offloaded to GridFS and this
    // references that blob. getsimulation rehydrates them transparently.
    payloadFileId: { type: String, default: null },
    simulationData: [{ type: mongoose.Schema.Types.Mixed,required:false }],
    productionTime:{type:String , required:false},
    target:{type:String , required:false},
    productionTarget:{type:String , required:false},
    plcs:  [{ type: mongoose.Schema.Types.Mixed,required:false }],
    status: { type: String, required: false, default: 'created' },
}, { timestamps: true });

module.exports = mongoose.model('SimulationHistory', simulationHistorySchema);

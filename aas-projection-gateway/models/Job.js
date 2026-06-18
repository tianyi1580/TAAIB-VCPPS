const mongoose = require('mongoose');

const jobSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    operationType: { type: String, required: true },
    tenantId: { type: String, default: '' },
    companyId: { type: String, default: '' },
    vcppsId: { type: String, default: '' },
    simulationId: { type: String, default: '' },
    versionId: { type: String, default: '' },
    status: { type: String, required: true, default: 'RECEIVED' },
    currentStage: { type: String, default: '' },
    totalTasks: { type: Number, default: 0 },
    completedTasks: { type: Number, default: 0 },
    failedRetryableTasks: { type: Number, default: 0 },
    failedTerminalTasks: { type: Number, default: 0 },
    processAreaCount: { type: Number, default: 0 },
    payloadHash: { type: String, default: '' },
    lockKey: { type: String, default: '', index: true },
    createdBy: { type: String, default: '' },
    errors: [{ type: mongoose.Schema.Types.Mixed }],
    completedAt: { type: Date, default: null },
}, {
    collection: 'aas_gateway_jobs',
    timestamps: true,
});

module.exports = mongoose.model('AasGatewayJob', jobSchema);

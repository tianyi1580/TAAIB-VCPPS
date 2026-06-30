const mongoose = require('mongoose');

const taskSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    jobId: { type: String, required: true, index: true },
    operationType: { type: String, required: true },
    targetSystem: { type: String, default: 'BASYX' },
    taskType: { type: String, required: true },
    fragmentId: { type: String, default: '' },
    targetIdShort: { type: String, default: '' },
    fragmentPayload: { type: mongoose.Schema.Types.Mixed },
    tenantId: { type: String, default: '' },
    companyId: { type: String, default: '' },
    vcppsId: { type: String, default: '' },
    versionId: { type: String, default: '' },
    processAreaId: { type: String, default: '' },
    status: { type: String, required: true, default: 'PENDING' },
    priority: { type: Number, default: 50 },
    dependsOn: [{ type: String }],
    attemptCount: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 4 },
    nextRetryAt: { type: Date, default: null },
    idempotencyKey: { type: String, default: '', index: true },
    lastError: { type: String, default: null },
}, {
    collection: 'aas_gateway_tasks',
    timestamps: true,
});

module.exports = mongoose.model('AasGatewayTask', taskSchema);

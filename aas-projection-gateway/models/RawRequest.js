const mongoose = require('mongoose');

const rawRequestSchema = new mongoose.Schema({
    jobId: { type: String, required: true, index: true },
    operationType: { type: String, required: true },
    tenantId: { type: String, default: '' },
    companyId: { type: String, default: '' },
    vcppsId: { type: String, default: '' },
    payloadHash: { type: String, default: '' },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    receivedBy: { type: String, default: '' },
    receivedAt: { type: Date, default: Date.now },
}, { collection: 'aas_gateway_raw_requests' });

module.exports = mongoose.model('AasGatewayRawRequest', rawRequestSchema);

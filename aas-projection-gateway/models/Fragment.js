const mongoose = require('mongoose');

const fragmentSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    jobId: { type: String, required: true, index: true },
    operationType: { type: String, required: true },
    tenantId: { type: String, default: '' },
    companyId: { type: String, default: '' },
    vcppsId: { type: String, default: '' },
    versionId: { type: String, default: '' },
    fragmentType: { type: String, required: true },
    processAreaId: { type: String, default: '' },
    targetIdShort: { type: String, default: '' },
    fragmentHash: { type: String, default: '' },
    fragmentPayload: { type: mongoose.Schema.Types.Mixed, required: true },
}, {
    collection: 'aas_gateway_fragments',
    timestamps: true,
});

module.exports = mongoose.model('AasGatewayFragment', fragmentSchema);

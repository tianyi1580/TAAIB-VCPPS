const mongoose = require('mongoose');

const apiKeySchema = new mongoose.Schema({
    keyHash: { type: String, required: true, unique: true, index: true },
    label: { type: String, required: true },
    active: { type: Boolean, default: true },
    scopes: [{ type: String }],
    createdAt: { type: Date, default: Date.now },
    lastUsedAt: { type: Date, default: null },
}, { collection: 'aas_gateway_api_keys' });

module.exports = mongoose.model('AasGatewayApiKey', apiKeySchema);

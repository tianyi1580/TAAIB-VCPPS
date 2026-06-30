const mongoose = require('mongoose');

const keycloakResourceMappingSchema = new mongoose.Schema(
  {
    featureKey: { type: String, required: true, unique: true, index: true },
    featureLabel: { type: String, required: true },
    keycloakResourceName: { type: String, required: true },
    scopes: [{ type: String }],
    appliesToPlanCodes: [{ type: String }],
    isActive: { type: Boolean, default: true },
    description: { type: String },
    lastSyncedToKeycloakAt: { type: Date },
    syncStatus: { type: String, enum: ['pending', 'synced', 'failed'], default: 'pending' },
    syncFailureReason: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('KeycloakResourceMapping', keycloakResourceMappingSchema, 'keycloak_resource_mappings');

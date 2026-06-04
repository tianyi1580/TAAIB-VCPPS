const mongoose = require('mongoose');

const keycloakResourceMappingSchema = new mongoose.Schema(
  {
    featureKey: { type: String, required: true, unique: true },
    featureLabel: { type: String, required: true },
    keycloakResourceName: { type: String, required: true },
    scopes: [{ type: String }],
    description: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model(
  'KeycloakResourceMapping',
  keycloakResourceMappingSchema,
  'keycloak_resource_mappings'
);

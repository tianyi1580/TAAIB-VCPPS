const KeycloakResourceMapping = require('../models/KeycloakResourceMapping');

const DEFAULT_MAPPINGS = [
  {
    featureKey: 'dashboard_access',
    featureLabel: 'Dashboard',
    keycloakResourceName: 'dashboard',
    scopes: ['view'],
  },
  {
    featureKey: 'create_simulation',
    featureLabel: 'Create Simulation',
    keycloakResourceName: 'simulation',
    scopes: ['view', 'create'],
  },
  {
    featureKey: 'basyx_visual_access',
    featureLabel: 'BaSyx Visual Access',
    keycloakResourceName: 'basyx',
    scopes: ['view'],
  },
  {
    featureKey: 'historical_upload',
    featureLabel: 'Historical Upload',
    keycloakResourceName: 'documents',
    scopes: ['upload'],
  },
  {
    featureKey: 'runtime_connectivity',
    featureLabel: 'Runtime Connectivity',
    keycloakResourceName: 'runtime',
    scopes: ['execute'],
  },
];

async function seedKeycloakMappings() {
  for (const m of DEFAULT_MAPPINGS) {
    await KeycloakResourceMapping.findOneAndUpdate({ featureKey: m.featureKey }, m, {
      upsert: true,
      new: true,
    });
  }
  console.log('Keycloak resource mappings seeded');
}

module.exports = { seedKeycloakMappings };

const KeycloakResourceMapping = require('../models/KeycloakResourceMapping');
const { PLAN_CODES } = require('../config');

const KEYCLOAK_MAPPINGS = [
  {
    featureKey: 'simulation_module',
    featureLabel: 'Simulation Module',
    keycloakResourceName: 'simulation_module',
    scopes: ['view', 'create', 'edit', 'delete', 'execute'],
    appliesToPlanCodes: [PLAN_CODES.LEVEL_0, PLAN_CODES.LEVEL_1, PLAN_CODES.LEVEL_2, PLAN_CODES.LEVEL_3, PLAN_CODES.LEVEL_4, PLAN_CODES.LEVEL_5, PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'Create, view, and run CPPS simulations',
  },
  {
    featureKey: 'smart_manufacturing_module',
    featureLabel: 'Smart Manufacturing Module',
    keycloakResourceName: 'smart_manufacturing_module',
    scopes: ['view', 'execute'],
    appliesToPlanCodes: [PLAN_CODES.LEVEL_0, PLAN_CODES.LEVEL_1, PLAN_CODES.LEVEL_2, PLAN_CODES.LEVEL_3, PLAN_CODES.LEVEL_4, PLAN_CODES.LEVEL_5, PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'vCPPS Smart Manufacturing module access',
  },
  {
    featureKey: 'intelligence_layer_module',
    featureLabel: 'Intelligence Layer Module',
    keycloakResourceName: 'intelligence_layer_module',
    scopes: ['view', 'execute'],
    appliesToPlanCodes: [PLAN_CODES.LEVEL_0, PLAN_CODES.LEVEL_1, PLAN_CODES.LEVEL_2, PLAN_CODES.LEVEL_3, PLAN_CODES.LEVEL_4, PLAN_CODES.LEVEL_5, PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'AI / analytics intelligence layer access',
  },
  {
    featureKey: 'grafana_visual_access',
    featureLabel: 'Grafana Visual Access',
    keycloakResourceName: 'grafana_visual_access',
    scopes: ['view'],
    appliesToPlanCodes: [PLAN_CODES.LEVEL_0, PLAN_CODES.LEVEL_1, PLAN_CODES.LEVEL_2, PLAN_CODES.LEVEL_3, PLAN_CODES.LEVEL_4, PLAN_CODES.LEVEL_5, PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'Grafana dashboard visual access',
  },
  {
    featureKey: 'basyx_visual_access',
    featureLabel: 'BaSyx (AAS) Visual Access',
    keycloakResourceName: 'basyx_visual_access',
    scopes: ['view'],
    appliesToPlanCodes: [PLAN_CODES.LEVEL_2, PLAN_CODES.LEVEL_3, PLAN_CODES.LEVEL_4, PLAN_CODES.LEVEL_5, PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'BaSyx Asset Administration Shell visual access (Level 2+)',
  },
  {
    featureKey: 'mongodb_visual_access',
    featureLabel: 'MongoDB Visual Access',
    keycloakResourceName: 'mongodb_visual_access',
    scopes: ['view'],
    appliesToPlanCodes: [PLAN_CODES.LEVEL_3, PLAN_CODES.LEVEL_4, PLAN_CODES.LEVEL_5, PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'MongoDB Express visual access (Level 3+)',
  },
  {
    featureKey: 'influxdb_visual_access',
    featureLabel: 'InfluxDB Visual Access',
    keycloakResourceName: 'influxdb_visual_access',
    scopes: ['view'],
    appliesToPlanCodes: [PLAN_CODES.LEVEL_3, PLAN_CODES.LEVEL_4, PLAN_CODES.LEVEL_5, PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'InfluxDB visual access (Level 3+)',
  },
  {
    featureKey: 'oip_3d_visualization',
    featureLabel: 'OIP 3D Visualization Module',
    keycloakResourceName: 'oip_3d_visualization_module',
    scopes: ['view', 'execute'],
    appliesToPlanCodes: [PLAN_CODES.LEVEL_4, PLAN_CODES.LEVEL_5, PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'Open Industry Project 3D Visualization (Level 4+)',
  },
  {
    featureKey: 'historical_data_upload',
    featureLabel: 'Historical Plant Data Upload',
    keycloakResourceName: 'historical_data_upload',
    scopes: ['upload', 'view', 'download'],
    appliesToPlanCodes: [PLAN_CODES.LEVEL_5, PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'Upload historical plant data (Level 5+)',
  },
  {
    featureKey: 'private_cloud_tenancy',
    featureLabel: 'Private Cloud Tenancy',
    keycloakResourceName: 'private_cloud_tenancy',
    scopes: ['view'],
    appliesToPlanCodes: [PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'Private cloud deployment (Pilot/Full Scale)',
  },
  {
    featureKey: 'runtime_io_machine',
    featureLabel: 'Runtime I/O Machine Module',
    keycloakResourceName: 'runtime_io_machine_module',
    scopes: ['view', 'connect', 'execute'],
    appliesToPlanCodes: [PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'Physical CPPS machine connectivity (Pilot: 1 machine, Full Scale: unlimited)',
  },
  {
    featureKey: 'tenant_user_management',
    featureLabel: 'Tenant User Management',
    keycloakResourceName: 'tenant_user_management',
    scopes: ['view', 'admin', 'manage_users'],
    appliesToPlanCodes: [PLAN_CODES.LEVEL_0, PLAN_CODES.LEVEL_1, PLAN_CODES.LEVEL_2, PLAN_CODES.LEVEL_3, PLAN_CODES.LEVEL_4, PLAN_CODES.LEVEL_5, PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'Tenant admin manages users within plan limits',
  },
  {
    featureKey: 'tenant_billing_view',
    featureLabel: 'Billing View',
    keycloakResourceName: 'tenant_billing_view',
    scopes: ['view'],
    appliesToPlanCodes: [PLAN_CODES.LEVEL_0, PLAN_CODES.LEVEL_1, PLAN_CODES.LEVEL_2, PLAN_CODES.LEVEL_3, PLAN_CODES.LEVEL_4, PLAN_CODES.LEVEL_5, PLAN_CODES.PILOT, PLAN_CODES.FULL_SCALE],
    description: 'View subscription and billing status',
  },
  {
    featureKey: 'platform_subscription_admin',
    featureLabel: 'Subscription Administration',
    keycloakResourceName: 'platform_subscription_admin',
    scopes: ['view', 'admin', 'approve', 'manage_billing'],
    appliesToPlanCodes: [],
    description: 'Platform-level subscription administration (platform_admin role only)',
  },
];

async function seedKeycloakMappings() {
  console.log('Seeding Keycloak resource mappings...');
  for (const mapping of KEYCLOAK_MAPPINGS) {
    await KeycloakResourceMapping.findOneAndUpdate(
      { featureKey: mapping.featureKey },
      { $set: mapping },
      { upsert: true, new: true }
    );
    console.log(`  Seeded mapping: ${mapping.featureKey}`);
  }
  console.log('Keycloak mappings seeded successfully.');
}

module.exports = { seedKeycloakMappings };

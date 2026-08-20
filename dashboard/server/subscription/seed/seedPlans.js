const SubscriptionPlan = require('../models/SubscriptionPlan');
const PlanEntitlement = require('../models/PlanEntitlement');
const { KEYCLOAK_RESOURCES } = require('../config');

const PLANS = [
  {
    planCode: 'level0',
    planName: 'Level 0',
    planDisplayName: 'Level 0 — Trial',
    level: 0,
    keycloakRoleName: 'level0',
    requiresPayment: false,
    requiresManualApproval: true,
    requiresManualQuote: false,
    maxUsers: 1,
    unlimitedUsers: false,
    maxSimulationsPerMonth: 1,
    unlimitedSimulations: false,
    trialDurationDays: 3,
    dataRetentionPolicy: 'trial_3_days',
    displayPrice: 0,
    currency: 'USD',
    billingType: 'free',
    planVisibility: 'public',
    description: '1 user, 1 simulation with 3-day access. No BaSyx, MongoDB, or InfluxDB access.',
    allowedFeatures: [KEYCLOAK_RESOURCES.SIMULATION_MODULE, KEYCLOAK_RESOURCES.SMART_MANUFACTURING_MODULE, KEYCLOAK_RESOURCES.INTELLIGENCE_LAYER_MODULE, KEYCLOAK_RESOURCES.GRAFANA_VISUAL_ACCESS],
    consultationHoursIncluded: 0,
    physicalMachineConnectivityLimit: 'none',
    sortOrder: 0,
  },
  {
    planCode: 'level1',
    planName: 'Level 1',
    planDisplayName: 'Level 1 — Starter',
    level: 1,
    keycloakRoleName: 'level1',
    requiresPayment: false,
    requiresManualApproval: true,
    maxUsers: 1,
    unlimitedUsers: false,
    maxSimulationsPerMonth: 1,
    unlimitedSimulations: false,
    displayPrice: 0,
    currency: 'USD',
    billingType: 'free',
    planVisibility: 'public',
    description: '1 user, 1 simulation/month. Saved simulation access included. Duration configurable by Super Admin (Access duration days).',
    allowedFeatures: [KEYCLOAK_RESOURCES.SIMULATION_MODULE, KEYCLOAK_RESOURCES.SMART_MANUFACTURING_MODULE, KEYCLOAK_RESOURCES.INTELLIGENCE_LAYER_MODULE, KEYCLOAK_RESOURCES.GRAFANA_VISUAL_ACCESS],
    sortOrder: 1,
  },
  {
    planCode: 'level2',
    planName: 'Level 2',
    planDisplayName: 'Level 2 — Basic',
    level: 2,
    keycloakRoleName: 'level2',
    requiresPayment: true,
    requiresManualApproval: true,
    maxUsers: 1,
    unlimitedUsers: false,
    maxSimulationsPerMonth: 2,
    unlimitedSimulations: false,
    billingType: 'monthly',
    planVisibility: 'public',
    description: '1 user, 2 simulations/month. Includes BaSyx visual access.',
    allowedFeatures: [KEYCLOAK_RESOURCES.SIMULATION_MODULE, KEYCLOAK_RESOURCES.SMART_MANUFACTURING_MODULE, KEYCLOAK_RESOURCES.INTELLIGENCE_LAYER_MODULE, KEYCLOAK_RESOURCES.GRAFANA_VISUAL_ACCESS, KEYCLOAK_RESOURCES.BASYX_VISUAL_ACCESS],
    sortOrder: 2,
  },
  {
    planCode: 'level3',
    planName: 'Level 3',
    planDisplayName: 'Level 3 — Standard',
    level: 3,
    keycloakRoleName: 'level3',
    requiresPayment: true,
    requiresManualApproval: true,
    maxUsers: 1,
    unlimitedUsers: false,
    maxSimulationsPerMonth: 3,
    unlimitedSimulations: false,
    billingType: 'monthly',
    planVisibility: 'public',
    description: '1 user, 3 simulations/month. Includes MongoDB and InfluxDB visual access.',
    allowedFeatures: [KEYCLOAK_RESOURCES.SIMULATION_MODULE, KEYCLOAK_RESOURCES.SMART_MANUFACTURING_MODULE, KEYCLOAK_RESOURCES.INTELLIGENCE_LAYER_MODULE, KEYCLOAK_RESOURCES.GRAFANA_VISUAL_ACCESS, KEYCLOAK_RESOURCES.BASYX_VISUAL_ACCESS, KEYCLOAK_RESOURCES.MONGODB_VISUAL_ACCESS, KEYCLOAK_RESOURCES.INFLUXDB_VISUAL_ACCESS],
    sortOrder: 3,
  },
  {
    planCode: 'level4',
    planName: 'Level 4',
    planDisplayName: 'Level 4 — Professional',
    level: 4,
    keycloakRoleName: 'level4',
    requiresPayment: true,
    requiresManualApproval: true,
    maxUsers: 5,
    unlimitedUsers: false,
    maxSimulationsPerMonth: 5,
    unlimitedSimulations: false,
    billingType: 'monthly',
    planVisibility: 'public',
    description: '5 users, 5 simulations/month. Includes OIP 3D Visualization.',
    allowedFeatures: [KEYCLOAK_RESOURCES.SIMULATION_MODULE, KEYCLOAK_RESOURCES.SMART_MANUFACTURING_MODULE, KEYCLOAK_RESOURCES.INTELLIGENCE_LAYER_MODULE, KEYCLOAK_RESOURCES.GRAFANA_VISUAL_ACCESS, KEYCLOAK_RESOURCES.BASYX_VISUAL_ACCESS, KEYCLOAK_RESOURCES.MONGODB_VISUAL_ACCESS, KEYCLOAK_RESOURCES.INFLUXDB_VISUAL_ACCESS, KEYCLOAK_RESOURCES.OIP_3D_VISUALIZATION],
    sortOrder: 4,
  },
  {
    planCode: 'level5',
    planName: 'Level 5',
    planDisplayName: 'Level 5 — Advanced',
    level: 5,
    keycloakRoleName: 'level5',
    requiresPayment: true,
    requiresManualApproval: true,
    maxUsers: 15,
    unlimitedUsers: false,
    maxSimulationsPerMonth: 10,
    unlimitedSimulations: false,
    billingType: 'monthly',
    planVisibility: 'public',
    description: '15 users, 10 simulations/month. Includes historical plant data upload.',
    allowedFeatures: [KEYCLOAK_RESOURCES.SIMULATION_MODULE, KEYCLOAK_RESOURCES.SMART_MANUFACTURING_MODULE, KEYCLOAK_RESOURCES.INTELLIGENCE_LAYER_MODULE, KEYCLOAK_RESOURCES.GRAFANA_VISUAL_ACCESS, KEYCLOAK_RESOURCES.BASYX_VISUAL_ACCESS, KEYCLOAK_RESOURCES.MONGODB_VISUAL_ACCESS, KEYCLOAK_RESOURCES.INFLUXDB_VISUAL_ACCESS, KEYCLOAK_RESOURCES.OIP_3D_VISUALIZATION, KEYCLOAK_RESOURCES.HISTORICAL_DATA_UPLOAD],
    sortOrder: 5,
  },
  {
    planCode: 'pilot',
    planName: 'Pilot',
    planDisplayName: 'Pilot Deployment',
    level: 10,
    keycloakRoleName: 'Pilot',
    requiresPayment: false,
    requiresManualApproval: true,
    requiresManualQuote: true,
    maxUsers: 999999,
    unlimitedUsers: true,
    maxSimulationsPerMonth: 999999,
    unlimitedSimulations: true,
    billingType: 'pilot_fixed_term',
    planVisibility: 'invite_only',
    description: 'Unlimited users and simulations. Private cloud, 1 physical machine, custom setup.',
    allowedFeatures: [KEYCLOAK_RESOURCES.SIMULATION_MODULE, KEYCLOAK_RESOURCES.SMART_MANUFACTURING_MODULE, KEYCLOAK_RESOURCES.INTELLIGENCE_LAYER_MODULE, KEYCLOAK_RESOURCES.GRAFANA_VISUAL_ACCESS, KEYCLOAK_RESOURCES.BASYX_VISUAL_ACCESS, KEYCLOAK_RESOURCES.MONGODB_VISUAL_ACCESS, KEYCLOAK_RESOURCES.INFLUXDB_VISUAL_ACCESS, KEYCLOAK_RESOURCES.OIP_3D_VISUALIZATION, KEYCLOAK_RESOURCES.HISTORICAL_DATA_UPLOAD, KEYCLOAK_RESOURCES.PRIVATE_CLOUD_TENANCY, KEYCLOAK_RESOURCES.RUNTIME_IO_MACHINE],
    privateCloudTenancy: true,
    physicalMachineConnectivityLimit: 'one',
    customSetupIncluded: true,
    sortOrder: 10,
  },
  {
    planCode: 'full_scale',
    planName: 'Full Scale',
    planDisplayName: 'Full Scale Deployment',
    level: 11,
    keycloakRoleName: 'Full Scale',
    requiresPayment: true,
    requiresManualApproval: true,
    requiresManualQuote: true,
    maxUsers: 999999,
    unlimitedUsers: true,
    maxSimulationsPerMonth: 999999,
    unlimitedSimulations: true,
    billingType: 'enterprise_custom',
    planVisibility: 'invite_only',
    description: 'Unlimited users, machines, simulations. 25h consultation included. Custom deployment.',
    allowedFeatures: [KEYCLOAK_RESOURCES.SIMULATION_MODULE, KEYCLOAK_RESOURCES.SMART_MANUFACTURING_MODULE, KEYCLOAK_RESOURCES.INTELLIGENCE_LAYER_MODULE, KEYCLOAK_RESOURCES.GRAFANA_VISUAL_ACCESS, KEYCLOAK_RESOURCES.BASYX_VISUAL_ACCESS, KEYCLOAK_RESOURCES.MONGODB_VISUAL_ACCESS, KEYCLOAK_RESOURCES.INFLUXDB_VISUAL_ACCESS, KEYCLOAK_RESOURCES.OIP_3D_VISUALIZATION, KEYCLOAK_RESOURCES.HISTORICAL_DATA_UPLOAD, KEYCLOAK_RESOURCES.PRIVATE_CLOUD_TENANCY, KEYCLOAK_RESOURCES.RUNTIME_IO_MACHINE],
    privateCloudTenancy: true,
    physicalMachineConnectivityLimit: 'unlimited',
    customSetupIncluded: true,
    consultationHoursIncluded: 25,
    sortOrder: 11,
  },
];

const PLAN_ENTITLEMENTS = [
  { featureKey: 'simulation_module', featureLabel: 'Simulation Module', keycloakResourceName: KEYCLOAK_RESOURCES.SIMULATION_MODULE, scopes: ['view', 'create', 'edit', 'delete', 'execute'], minLevel: 0 },
  { featureKey: 'smart_manufacturing_module', featureLabel: 'Smart Manufacturing Module', keycloakResourceName: KEYCLOAK_RESOURCES.SMART_MANUFACTURING_MODULE, scopes: ['view', 'execute'], minLevel: 0 },
  { featureKey: 'intelligence_layer_module', featureLabel: 'Intelligence Layer Module', keycloakResourceName: KEYCLOAK_RESOURCES.INTELLIGENCE_LAYER_MODULE, scopes: ['view', 'execute'], minLevel: 0 },
  { featureKey: 'grafana_visual_access', featureLabel: 'Grafana Visual Access', keycloakResourceName: KEYCLOAK_RESOURCES.GRAFANA_VISUAL_ACCESS, scopes: ['view'], minLevel: 0 },
  { featureKey: 'basyx_visual_access', featureLabel: 'BaSyx (AAS) Visual Access', keycloakResourceName: KEYCLOAK_RESOURCES.BASYX_VISUAL_ACCESS, scopes: ['view'], minLevel: 2 },
  { featureKey: 'mongodb_visual_access', featureLabel: 'MongoDB Visual Access', keycloakResourceName: KEYCLOAK_RESOURCES.MONGODB_VISUAL_ACCESS, scopes: ['view'], minLevel: 3 },
  { featureKey: 'influxdb_visual_access', featureLabel: 'InfluxDB Visual Access', keycloakResourceName: KEYCLOAK_RESOURCES.INFLUXDB_VISUAL_ACCESS, scopes: ['view'], minLevel: 3 },
  { featureKey: 'oip_3d_visualization', featureLabel: 'OIP 3D Visualization', keycloakResourceName: KEYCLOAK_RESOURCES.OIP_3D_VISUALIZATION, scopes: ['view', 'execute'], minLevel: 4 },
  { featureKey: 'historical_data_upload', featureLabel: 'Historical Plant Data Upload', keycloakResourceName: KEYCLOAK_RESOURCES.HISTORICAL_DATA_UPLOAD, scopes: ['upload', 'view'], minLevel: 5 },
  { featureKey: 'private_cloud_tenancy', featureLabel: 'Private Cloud Tenancy', keycloakResourceName: KEYCLOAK_RESOURCES.PRIVATE_CLOUD_TENANCY, scopes: ['view'], minLevel: 10 },
  { featureKey: 'runtime_io_machine', featureLabel: 'Runtime I/O Machine Module', keycloakResourceName: KEYCLOAK_RESOURCES.RUNTIME_IO_MACHINE, scopes: ['view', 'connect', 'execute'], minLevel: 10 },
];

async function seedSubscriptionPlans() {
  console.log('Seeding subscription plans...');
  for (const planData of PLANS) {
    const existing = await SubscriptionPlan.findOne({ planCode: planData.planCode }).lean();
    const dataToSet = { ...planData };
    // Preserve Super Admin–configured access duration across re-seeds
    if (existing && Object.prototype.hasOwnProperty.call(existing, 'trialDurationDays')) {
      dataToSet.trialDurationDays = existing.trialDurationDays;
    }
    const plan = await SubscriptionPlan.findOneAndUpdate(
      { planCode: planData.planCode },
      { $set: dataToSet },
      { upsert: true, new: true }
    );

    for (const ent of PLAN_ENTITLEMENTS) {
      const enabled = plan.level >= ent.minLevel;
      await PlanEntitlement.findOneAndUpdate(
        { planId: plan._id, featureKey: ent.featureKey },
        {
          $set: {
            planId: plan._id,
            featureKey: ent.featureKey,
            featureLabel: ent.featureLabel,
            keycloakResourceName: ent.keycloakResourceName,
            enabled,
            scopes: enabled ? ent.scopes : [],
          },
        },
        { upsert: true, new: true }
      );
    }
    console.log(`  Seeded plan: ${planData.planCode}`);
  }
  console.log('Subscription plans seeded successfully.');
}

/** Merge canonical scopes into enabled plan entitlements (idempotent; safe on every startup). */
async function repairPlanEntitlementScopes() {
  for (const ent of PLAN_ENTITLEMENTS) {
    await PlanEntitlement.updateMany(
      { featureKey: ent.featureKey, enabled: true },
      { $addToSet: { scopes: { $each: ent.scopes } } },
    );
  }
  const simEnt = PLAN_ENTITLEMENTS.find((e) => e.featureKey === 'simulation_module');
  let simulationModuleUpdated = 0;
  if (simEnt) {
    const result = await PlanEntitlement.updateMany(
      { featureKey: 'simulation_module', enabled: true },
      { $set: { scopes: simEnt.scopes } },
    );
    simulationModuleUpdated = result.modifiedCount || 0;
  }
  return { simulationModuleUpdated };
}

module.exports = { seedSubscriptionPlans, repairPlanEntitlementScopes, PLANS, PLAN_ENTITLEMENTS };

const SubscriptionPlan = require('../models/SubscriptionPlan');
const PlanEntitlement = require('../models/PlanEntitlement');

const DEFAULT_FEATURES = [
  { featureKey: 'dashboard_access', featureLabel: 'Dashboard', scopes: ['view'] },
  { featureKey: 'create_simulation', featureLabel: 'Create Simulation', scopes: ['view', 'create'] },
  { featureKey: 'basyx_visual_access', featureLabel: 'BaSyx Visual Access', scopes: ['view'] },
  { featureKey: 'historical_upload', featureLabel: 'Historical Upload', scopes: ['upload'] },
  { featureKey: 'runtime_connectivity', featureLabel: 'Runtime Connectivity', scopes: ['execute'] },
];

const PLANS = [
  { planCode: 'level0', planName: 'Level 0', level: 0, keycloakRoleName: 'level0', maxUsers: 1, maxSimulationsPerMonth: 2, requiresPayment: false },
  { planCode: 'level1', planName: 'Level 1', level: 1, keycloakRoleName: 'level1', maxUsers: 2, maxSimulationsPerMonth: 5, requiresPayment: false },
  { planCode: 'level2', planName: 'Level 2', level: 2, keycloakRoleName: 'level2', maxUsers: 5, maxSimulationsPerMonth: 10, requiresPayment: true },
  { planCode: 'level3', planName: 'Level 3', level: 3, keycloakRoleName: 'level3', maxUsers: 10, maxSimulationsPerMonth: 25, requiresPayment: true },
  { planCode: 'level4', planName: 'Level 4', level: 4, keycloakRoleName: 'level4', maxUsers: 25, maxSimulationsPerMonth: 50, requiresPayment: true },
  { planCode: 'level5', planName: 'Level 5', level: 5, keycloakRoleName: 'level5', maxUsers: 50, maxSimulationsPerMonth: 100, requiresPayment: true },
  { planCode: 'pilot', planName: 'Pilot', level: 10, keycloakRoleName: 'Pilot', maxUsers: 5, maxSimulationsPerMonth: 20, requiresPayment: false },
  { planCode: 'full_scale', planName: 'Full Scale', level: 11, keycloakRoleName: 'Full Scale', maxUsers: 100, maxSimulationsPerMonth: 500, requiresPayment: true },
];

async function seedSubscriptionPlans() {
  for (const p of PLANS) {
    const plan = await SubscriptionPlan.findOneAndUpdate(
      { planCode: p.planCode },
      { ...p, isVisible: true },
      { upsert: true, new: true }
    );

    for (const f of DEFAULT_FEATURES) {
      const enabled = p.level >= 1 || f.featureKey === 'dashboard_access';
      await PlanEntitlement.findOneAndUpdate(
        { planId: plan._id, featureKey: f.featureKey },
        {
          planId: plan._id,
          featureKey: f.featureKey,
          featureLabel: f.featureLabel,
          enabled: f.featureKey === 'dashboard_access' ? true : enabled && p.level >= (f.featureKey === 'create_simulation' ? 0 : 2),
          scopes: f.scopes,
        },
        { upsert: true, new: true }
      );
    }
  }
  console.log('Subscription plans seeded');
}

module.exports = { seedSubscriptionPlans, PLANS };

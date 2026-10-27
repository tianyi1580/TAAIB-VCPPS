const express = require('express');
const publicRoutes = require('./routes/publicRoutes');
const adminRoutes = require('./routes/adminRoutes');
const tenantRoutes = require('./routes/tenantRoutes');
const webhookRoutes = require('./routes/webhookRoutes');
const configRoutes = require('./routes/configRoutes');
const upgradeRoutes = require('./routes/upgradeRoutes');
const { requirePlatformAdmin } = require('./middleware/subscriptionAuth');

const subscriptionRouter = express.Router();

// Webhooks use raw body — must be mounted before json middleware
subscriptionRouter.use('/webhooks', webhookRoutes);

subscriptionRouter.use('/public', publicRoutes);
subscriptionRouter.use('/admin', adminRoutes);
subscriptionRouter.use('/tenant', tenantRoutes);
subscriptionRouter.use('/config', requirePlatformAdmin, configRoutes);
subscriptionRouter.use('/upgrade-requests', upgradeRoutes);

async function initSubscriptionModule() {
  if (process.env.SUBSCRIPTION_AUTO_SEED === 'true') {
    const { seedSubscriptionPlans } = require('./seed/seedPlans');
    const { seedKeycloakMappings } = require('./seed/seedKeycloakMappings');
    await seedSubscriptionPlans();
    await seedKeycloakMappings();
  }

  try {
    const { repairPlanEntitlementScopes } = require('./seed/seedPlans');
    const repaired = await repairPlanEntitlementScopes();
    if (repaired?.simulationModuleUpdated) {
      console.log(`[subscription] repaired simulation_module scopes on ${repaired.simulationModuleUpdated} plan entitlements`);
    }
  } catch (err) {
    console.warn('[subscription] plan entitlement scope repair failed:', err.message);
  }

  try {
    const SubscriptionTenant = require('./models/SubscriptionTenant');
    const backfill = await SubscriptionTenant.updateMany(
      { tiemacInternal: { $ne: true }, notesToAdmin: /legacy_internal_access/i },
      { $set: { tiemacInternal: true } }
    );
    if (backfill?.modifiedCount) {
      console.log(`[subscription] backfilled tiemacInternal on ${backfill.modifiedCount} Activate-internal tenants`);
    }
  } catch (err) {
    console.warn('[subscription] tiemacInternal backfill failed:', err.message);
  }

  try {
    const { startLifecycleCron } = require('./services/lifecycleCronService');
    startLifecycleCron();
  } catch (err) {
    console.warn('[subscription] lifecycle cron start failed:', err.message);
  }

  try {
    const { startGrafanaOutboxWorker } = require('./services/grafanaService');
    startGrafanaOutboxWorker();
  } catch (err) {
    console.warn('[subscription] grafana worker start failed:', err.message);
  }

  try {
    const { startStarterDocumentProcessingWorker } = require('./services/starterDocuments/starterDocumentProcessingWorker');
    startStarterDocumentProcessingWorker();
  } catch (err) {
    console.warn('[subscription] starter document worker start failed:', err.message);
  }

  try {
    const { ensureInitialized } = require('./services/platformContentService');
    await ensureInitialized();
  } catch (err) {
    console.warn('[subscription] platform content seed initialization failed:', err.message);
  }
}

module.exports = { subscriptionRouter, initSubscriptionModule };

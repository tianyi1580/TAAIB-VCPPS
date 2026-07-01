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
}

module.exports = { subscriptionRouter, initSubscriptionModule };

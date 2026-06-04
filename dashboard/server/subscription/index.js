const subscriptionRoutes = require('./routes');
const { seedSubscriptionPlans } = require('./seed/seedPlans');
const { seedKeycloakMappings } = require('./seed/seedKeycloakMappings');

async function initSubscriptionModule() {
  if (process.env.SUBSCRIPTION_AUTO_SEED === 'true') {
    await seedSubscriptionPlans();
    await seedKeycloakMappings();
  }
}

module.exports = {
  subscriptionRoutes,
  initSubscriptionModule,
};

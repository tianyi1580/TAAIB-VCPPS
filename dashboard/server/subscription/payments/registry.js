const StripePaymentProvider = require('./stripe/StripePaymentProvider');

const registry = new Map();

function registerProvider(ProviderClass) {
  registry.set(ProviderClass.providerType, new ProviderClass());
}

function getProvider(providerType) {
  const provider = registry.get(providerType);
  if (!provider) throw new Error(`Unknown payment provider: ${providerType}`);
  return provider;
}

function listProviderTypes() {
  return Array.from(registry.keys());
}

registerProvider(StripePaymentProvider);

module.exports = { registerProvider, getProvider, listProviderTypes };

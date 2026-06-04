const { PAYMENT_PROVIDER_TYPES } = require('../config');
const StripePaymentProvider = require('./stripe/StripePaymentProvider');

const providers = new Map();

function registerProvider(providerClass) {
  const instance = new providerClass();
  providers.set(providerClass.providerType, instance);
  return instance;
}

registerProvider(StripePaymentProvider);

function getPaymentProvider(providerType) {
  const provider = providers.get(providerType);
  if (!provider) {
    throw new Error(`Unsupported payment provider: ${providerType}`);
  }
  return provider;
}

function listProviderTypes() {
  return Array.from(providers.keys());
}

module.exports = {
  getPaymentProvider,
  listProviderTypes,
  PAYMENT_PROVIDER_TYPES,
};

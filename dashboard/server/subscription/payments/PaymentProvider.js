/**
 * Base class for payment providers.
 * To add a new provider: extend this class, implement all methods, register in registry.js.
 * The core checkout/webhook flow never needs to change when adding providers.
 */
class PaymentProvider {
  static get providerType() {
    throw new Error('providerType must be defined as a static getter');
  }

  async validateCredentials(_credentials) {
    return { valid: true };
  }

  maskConfiguration(config) {
    return {
      providerType: config.providerType,
      mode: config.mode,
      isConfigured: config.isConfigured,
      lastUpdatedAt: config.lastUpdatedAt,
    };
  }

  async createCheckoutSession(_ctx) {
    throw new Error('createCheckoutSession not implemented');
  }

  async parseWebhookEvent(_rawBody, _signature, _secret) {
    throw new Error('parseWebhookEvent not implemented');
  }

  async handleWebhookEvent(_event, _tenantService) {
    throw new Error('handleWebhookEvent not implemented');
  }
}

module.exports = PaymentProvider;

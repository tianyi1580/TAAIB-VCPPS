/**
 * Base contract for payment providers.
 * Add a new provider by extending this class and registering in registry.js.
 */
class PaymentProvider {
  static get providerType() {
    throw new Error('providerType must be defined');
  }

  /** Validate credentials before save */
  async validateConfiguration(_credentials) {
    return { valid: true };
  }

  /** Build encrypted credential blob from UI payload */
  buildCredentialsPayload(credentials) {
    return credentials;
  }

  /** Parse decrypted credentials for API calls */
  parseCredentials(decryptedJson) {
    return JSON.parse(decryptedJson);
  }

  /** Mask config for API responses */
  maskConfiguration(config) {
    return {
      configurationId: config.configurationId,
      providerType: config.providerType,
      label: config.label,
      mode: config.mode,
      status: config.status,
      publishableKeyMasked: config.publishableKey ? `****${config.publishableKey.slice(-4)}` : null,
      connectedAt: config.connectedAt,
      disconnectedAt: config.disconnectedAt,
      lastUsedAt: config.lastUsedAt,
    };
  }

  async createCheckoutSession(_ctx) {
    throw new Error('createCheckoutSession not implemented');
  }

  async handleWebhook(_ctx) {
    throw new Error('handleWebhook not implemented');
  }

  async verifyWebhookSignature(_rawBody, _signature, _webhookSecret) {
    return false;
  }
}

module.exports = PaymentProvider;

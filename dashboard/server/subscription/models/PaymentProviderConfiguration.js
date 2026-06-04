const mongoose = require('mongoose');
const { PAYMENT_CONFIG_STATUS } = require('../config');

/**
 * Provider-agnostic payment configuration.
 * providerType selects the implementation (stripe, future providers).
 * credentialsEncrypted stores provider-specific secrets as encrypted JSON string.
 */
const paymentProviderConfigurationSchema = new mongoose.Schema(
  {
    configurationId: { type: String, required: true, unique: true },
    providerType: { type: String, required: true, index: true },
    label: { type: String, required: true },
    mode: { type: String, enum: ['test', 'live'], required: true },
    publishableKey: { type: String },
    credentialsEncrypted: {
      ciphertext: String,
      iv: String,
      tag: String,
    },
    webhookSigningSecretEncrypted: {
      ciphertext: String,
      iv: String,
      tag: String,
    },
    status: {
      type: String,
      enum: Object.values(PAYMENT_CONFIG_STATUS),
      default: PAYMENT_CONFIG_STATUS.INACTIVE,
    },
    connectedAt: { type: Date },
    disconnectedAt: { type: Date },
    lastUsedAt: { type: Date },
    createdBy: { type: String },
    updatedBy: { type: String },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

paymentProviderConfigurationSchema.index({ providerType: 1, mode: 1, status: 1 });

module.exports = mongoose.model(
  'PaymentProviderConfiguration',
  paymentProviderConfigurationSchema,
  'payment_provider_configurations'
);

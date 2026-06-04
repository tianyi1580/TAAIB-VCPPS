const crypto = require('crypto');
const PaymentProviderConfiguration = require('../models/PaymentProviderConfiguration');
const PaymentPlanMapping = require('../models/PaymentPlanMapping');
const { PAYMENT_CONFIG_STATUS, PAYMENT_PROVIDER_TYPES } = require('../config');
const { encrypt, decrypt, maskSecret } = require('../crypto/encryption');
const { getPaymentProvider } = require('../payments/registry');
const { writeAudit } = require('./auditService');

async function getActiveConfiguration(providerType, mode) {
  return PaymentProviderConfiguration.findOne({
    providerType,
    mode,
    status: PAYMENT_CONFIG_STATUS.ACTIVE,
  }).sort({ updatedAt: -1 });
}

async function getDecryptedCredentials(config) {
  const provider = getPaymentProvider(config.providerType);
  const json = decrypt(config.credentialsEncrypted);
  return provider.parseCredentials(json);
}

async function getDecryptedWebhookSecret(config) {
  if (!config.webhookSigningSecretEncrypted?.ciphertext) return null;
  return decrypt(config.webhookSigningSecretEncrypted);
}

async function connectProvider({
  providerType,
  label,
  mode,
  publishableKey,
  credentials,
  actorEmail,
  activate = true,
}) {
  const provider = getPaymentProvider(providerType);
  const validation = await provider.validateConfiguration(credentials);
  if (!validation.valid) {
    throw new Error(validation.message || 'Invalid payment provider credentials');
  }

  const credPayload = provider.buildCredentialsPayload(credentials);
  const configurationId = `${providerType}_${mode}_${crypto.randomBytes(4).toString('hex')}`;

  if (activate) {
    await PaymentProviderConfiguration.updateMany(
      { providerType, mode, status: PAYMENT_CONFIG_STATUS.ACTIVE },
      { $set: { status: PAYMENT_CONFIG_STATUS.INACTIVE, updatedBy: actorEmail } }
    );
  }

  const doc = await PaymentProviderConfiguration.create({
    configurationId,
    providerType,
    label,
    mode,
    publishableKey,
    credentialsEncrypted: encrypt(JSON.stringify(credPayload)),
    webhookSigningSecretEncrypted: credentials.webhookSigningSecret
      ? encrypt(credentials.webhookSigningSecret)
      : undefined,
    status: activate ? PAYMENT_CONFIG_STATUS.ACTIVE : PAYMENT_CONFIG_STATUS.INACTIVE,
    connectedAt: new Date(),
    createdBy: actorEmail,
    updatedBy: actorEmail,
  });

  await writeAudit({
    actorEmail,
    action: 'payment_provider.connect',
    resourceType: 'payment_provider_configuration',
    resourceId: configurationId,
    details: { providerType, label, mode, activate },
  });

  return provider.maskConfiguration(doc);
}

async function activateConfiguration(configurationId, actorEmail) {
  const config = await PaymentProviderConfiguration.findOne({ configurationId });
  if (!config || config.status === PAYMENT_CONFIG_STATUS.DISCONNECTED) {
    throw new Error('Configuration not found or disconnected');
  }
  await PaymentProviderConfiguration.updateMany(
    { providerType: config.providerType, mode: config.mode, status: PAYMENT_CONFIG_STATUS.ACTIVE },
    { $set: { status: PAYMENT_CONFIG_STATUS.INACTIVE } }
  );
  config.status = PAYMENT_CONFIG_STATUS.ACTIVE;
  config.updatedBy = actorEmail;
  await config.save();
  await writeAudit({
    actorEmail,
    action: 'payment_provider.activate',
    resourceType: 'payment_provider_configuration',
    resourceId: configurationId,
  });
  const provider = getPaymentProvider(config.providerType);
  return provider.maskConfiguration(config);
}

async function disconnectConfiguration(configurationId, actorEmail) {
  const config = await PaymentProviderConfiguration.findOne({ configurationId });
  if (!config) throw new Error('Configuration not found');
  config.status = PAYMENT_CONFIG_STATUS.DISCONNECTED;
  config.disconnectedAt = new Date();
  config.updatedBy = actorEmail;
  await config.save();
  await writeAudit({
    actorEmail,
    action: 'payment_provider.disconnect',
    resourceType: 'payment_provider_configuration',
    resourceId: configurationId,
  });
  const provider = getPaymentProvider(config.providerType);
  return provider.maskConfiguration(config);
}

async function listConfigurations(providerType) {
  const query = providerType ? { providerType } : {};
  const configs = await PaymentProviderConfiguration.find(query).sort({ createdAt: -1 });
  return configs.map((c) => {
    const provider = getPaymentProvider(c.providerType);
    return provider.maskConfiguration(c);
  });
}

async function upsertPlanMapping({ planId, providerType, configurationId, externalProductId, externalPriceId }) {
  return PaymentPlanMapping.findOneAndUpdate(
    { planId, providerType, configurationId },
    { externalProductId, externalPriceId, isActive: true },
    { upsert: true, new: true }
  );
}

async function createCheckoutForTenant(tenant, plan, successUrl, cancelUrl) {
  const providerType = PAYMENT_PROVIDER_TYPES.STRIPE;
  const config = await getActiveConfiguration(providerType, process.env.STRIPE_MODE || 'test');
  if (!config) throw new Error('No active payment provider configuration');

  const mapping = await PaymentPlanMapping.findOne({
    planId: plan._id,
    providerType,
    configurationId: config.configurationId,
    isActive: true,
  });
  if (!mapping) throw new Error('No payment plan mapping for this plan');

  const credentials = await getDecryptedCredentials(config);
  const provider = getPaymentProvider(providerType);
  const session = await provider.createCheckoutSession({
    credentials,
    customerEmail: tenant.primaryContactEmail,
    priceId: mapping.externalPriceId,
    successUrl,
    cancelUrl,
    metadata: { tenantId: String(tenant._id), planId: String(plan._id) },
  });

  config.lastUsedAt = new Date();
  await config.save();

  return session;
}

module.exports = {
  getActiveConfiguration,
  getDecryptedCredentials,
  getDecryptedWebhookSecret,
  connectProvider,
  activateConfiguration,
  disconnectConfiguration,
  listConfigurations,
  upsertPlanMapping,
  createCheckoutForTenant,
  maskSecret,
};

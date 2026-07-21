const configService = require('./configService');
const { getProvider, listProviderTypes } = require('../payments/registry');
const PaymentPlanMapping = require('../models/PaymentPlanMapping');
const BillingEvent = require('../models/BillingEvent');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const TenantSubscription = require('../models/TenantSubscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const { writeAudit } = require('./auditService');
const { mapBillingTypeToInterval } = require('./billingPolicyService');
const { CONFIG_KEYS, TENANT_LIFECYCLE } = require('../config');

async function getStripeCredentials() {
  const secretKey = await configService.getConfig(CONFIG_KEYS.STRIPE_SECRET_KEY);
  const webhookSecret = await configService.getConfig(CONFIG_KEYS.STRIPE_WEBHOOK_SECRET);
  const publishableKey = await configService.getConfig(CONFIG_KEYS.STRIPE_PUBLISHABLE_KEY);
  const mode = await configService.getConfig(CONFIG_KEYS.STRIPE_MODE);
  return { secretKey, webhookSecret, publishableKey, mode: mode || 'test' };
}

async function validateStripeConfig(credentials, adminEmail) {
  const provider = getProvider('stripe');
  const result = await provider.validateCredentials(credentials);
  if (!result.valid) throw new Error(result.message);
  await writeAudit({ actorEmail: adminEmail, actionType: 'stripe_config.validate', targetEntityType: 'platform_configuration', summary: 'Stripe credentials validated' });
  return result;
}

async function createCheckoutSession({ tenantId, planId, successUrl, cancelUrl, actorEmail, billingInterval }) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');

  // Manual approval must gate payment: checkout only after approve-for-payment.
  const checkoutAllowed = [
    TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT,
    TENANT_LIFECYCLE.PAYMENT_PENDING,
  ];
  if (!checkoutAllowed.includes(tenant.lifecycleStatus)) {
    throw new Error(
      `Checkout is only available after approval. Current status: ${tenant.lifecycleStatus}`
    );
  }

  const effectivePlanId = planId || tenant.approvedPlanId;
  if (!effectivePlanId) throw new Error('No approved plan assigned for checkout');
  if (tenant.approvedPlanId && String(effectivePlanId) !== String(tenant.approvedPlanId)) {
    throw new Error('Checkout plan must match the approved subscription plan');
  }

  const mapping = await PaymentPlanMapping.findOne({ planId: effectivePlanId, isActiveMapping: true });
  if (!mapping || !mapping.stripePriceId) throw new Error('No Stripe plan mapping configured for this plan');

  const credentials = await getStripeCredentials();
  if (!credentials.secretKey) throw new Error('Stripe is not configured. Please set Stripe keys in Platform Admin.');

  const provider = getProvider('stripe');
  const resolvedInterval = billingInterval || mapping.billingType;
  const session = await provider.createCheckoutSession({
    secretKey: credentials.secretKey,
    customerEmail: tenant.primaryContactEmail,
    priceId: mapping.stripePriceId,
    successUrl,
    cancelUrl,
    metadata: { tenantId: String(tenantId), planId: String(effectivePlanId) },
  });

  await TenantSubscription.findOneAndUpdate(
    { tenantId },
    {
      checkoutSessionId: session.sessionId,
      paymentStatus: 'pending',
      paymentProviderType: 'stripe',
      planId: effectivePlanId,
      billingInterval: mapBillingTypeToInterval(resolvedInterval),
    },
    { upsert: true }
  );

  tenant.lifecycleStatus = TENANT_LIFECYCLE.PAYMENT_PENDING;
  await tenant.save();

  await writeAudit({
    tenantId,
    actorEmail: actorEmail || tenant.primaryContactEmail,
    actionType: 'tenant.checkout_started',
    targetEntityType: 'subscription_tenant',
    targetEntityId: String(tenantId),
    summary: `Stripe checkout started for plan ${effectivePlanId}`,
    details: { planId: String(effectivePlanId), sessionId: session.sessionId },
  });

  return session;
}

async function handleWebhook(rawBody, signature, providerType = 'stripe') {
  const credentials = await getStripeCredentials();
  if (!credentials.webhookSecret) throw new Error('Stripe webhook secret not configured');

  const provider = getProvider(providerType);
  const event = await provider.parseWebhookEvent(rawBody, signature, credentials.webhookSecret);

  const existing = await BillingEvent.findOne({ externalEventId: event.id });
  if (existing) return { duplicate: true, eventId: event.id };

  const tenantId = event.data?.object?.metadata?.tenantId;
  const billingEvent = await BillingEvent.create({
    providerType,
    externalEventId: event.id,
    eventType: event.type,
    tenantId: tenantId || undefined,
    eventSummary: `Stripe event: ${event.type}`,
    processedAt: new Date(),
  });

  try {
    await provider.handleWebhookEvent(event, {});
    billingEvent.eventStatus = 'processed';
    billingEvent.billingStateAfterEvent = 'updated';
  } catch (err) {
    billingEvent.eventStatus = 'failed';
    billingEvent.errorMessage = err.message;
  }
  await billingEvent.save();

  return { handled: true, eventType: event.type };
}

async function upsertPlanMapping({ planId, planCode, planName, stripeProductId, stripePriceId, billingType, displayPrice, currency, requiresManualQuote, adminEmail }) {
  const plan = await SubscriptionPlan.findById(planId);
  if (!plan) throw new Error('Plan not found');

  const mapping = await PaymentPlanMapping.findOneAndUpdate(
    { planId, providerType: 'stripe' },
    { planId, planCode: planCode || plan.planCode, planName: planName || plan.planName, providerType: 'stripe', stripeProductId, stripePriceId, billingType, displayPrice, currency, requiresManualQuote, isActiveMapping: true, lastUpdatedBy: adminEmail },
    { upsert: true, new: true }
  );
  await writeAudit({ actorEmail: adminEmail, actionType: 'stripe_plan_mapping.update', targetEntityType: 'payment_plan_mapping', targetEntityId: String(planId), summary: `Updated Stripe mapping for plan ${plan.planCode}` });
  return mapping;
}

async function getPlanMappings() {
  return PaymentPlanMapping.find({}).populate('planId').sort({ 'planId.level': 1 });
}

/** Remove all Stripe product/price mappings (used when Stripe account config is cleared). */
async function clearAllPlanMappings({ adminEmail, providerType = 'stripe' } = {}) {
  const result = await PaymentPlanMapping.deleteMany(
    providerType ? { providerType } : {}
  );
  const deletedCount = result.deletedCount || 0;
  await writeAudit({
    actorEmail: adminEmail,
    actionType: 'stripe_plan_mapping.clear_all',
    targetEntityType: 'payment_plan_mapping',
    summary: `Cleared ${deletedCount} Stripe plan mapping(s) with Stripe configuration`,
    details: { deletedCount, providerType },
  });
  return { deletedCount };
}

module.exports = {
  getStripeCredentials,
  validateStripeConfig,
  createCheckoutSession,
  handleWebhook,
  upsertPlanMapping,
  getPlanMappings,
  clearAllPlanMappings,
  listProviderTypes,
};

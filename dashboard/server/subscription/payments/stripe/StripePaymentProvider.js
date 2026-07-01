const PaymentProvider = require('../PaymentProvider');

let _Stripe = null;
function getStripe(secretKey) {
  if (!_Stripe) _Stripe = require('stripe');
  return new _Stripe(secretKey);
}

class StripePaymentProvider extends PaymentProvider {
  static get providerType() {
    return 'stripe';
  }

  async validateCredentials(credentials) {
    if (!credentials?.secretKey) return { valid: false, message: 'Stripe secret key is required' };
    try {
      const stripe = getStripe(credentials.secretKey);
      await stripe.balance.retrieve();
      return { valid: true };
    } catch (err) {
      return { valid: false, message: err.message || 'Invalid Stripe credentials' };
    }
  }

  async createCheckoutSession({ secretKey, customerEmail, priceId, successUrl, cancelUrl, metadata }) {
    const stripe = getStripe(secretKey);
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer_email: customerEmail,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: metadata || {},
    });
    return { sessionId: session.id, url: session.url };
  }

  async parseWebhookEvent(rawBody, signature, webhookSecret) {
    if (!_Stripe) _Stripe = require('stripe');
    return _Stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  }

  async handleWebhookEvent(event, tenantService) {
    const obj = event.data?.object || {};
    const tenantId = obj.metadata?.tenantId;

    switch (event.type) {
      case 'checkout.session.completed':
        if (tenantId) {
          const { provisionTenant } = require('../../services/provisioningService');
          const SubscriptionTenant = require('../../models/SubscriptionTenant');
          const TenantSubscription = require('../../models/TenantSubscription');
          const { TENANT_LIFECYCLE } = require('../../config');
          const tenant = await SubscriptionTenant.findById(tenantId);
          if (tenant) {
            tenant.lifecycleStatus = TENANT_LIFECYCLE.PAYMENT_CONFIRMED;
            tenant.stripeCustomerId = obj.customer;
            await tenant.save();
            await TenantSubscription.findOneAndUpdate(
              { tenantId },
              { paymentStatus: 'paid', externalCustomerId: obj.customer, externalSubscriptionId: obj.subscription, checkoutSessionId: obj.id },
            );
            await provisionTenant(tenantId, 'stripe_webhook');
          }
        }
        break;

      case 'invoice.paid':
        break;

      case 'invoice.payment_failed':
        if (tenantId) {
          const SubscriptionTenant = require('../../models/SubscriptionTenant');
          await SubscriptionTenant.findByIdAndUpdate(tenantId, {
            'syncStatus.basyx.status': 'payment_failed',
          });
        }
        break;

      case 'customer.subscription.deleted':
        if (tenantId) {
          const SubscriptionTenant = require('../../models/SubscriptionTenant');
          const { TENANT_LIFECYCLE } = require('../../config');
          await SubscriptionTenant.findByIdAndUpdate(tenantId, { lifecycleStatus: TENANT_LIFECYCLE.SUSPENDED });
        }
        break;

      default:
        break;
    }
    return { handled: true, type: event.type };
  }
}

module.exports = StripePaymentProvider;

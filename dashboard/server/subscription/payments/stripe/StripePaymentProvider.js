const crypto = require('crypto');
const PaymentProvider = require('../PaymentProvider');
const { PAYMENT_PROVIDER_TYPES } = require('../../config');

let StripeSdk = null;

function loadStripe(secretKey) {
  if (!StripeSdk) {
    StripeSdk = require('stripe');
  }
  return new StripeSdk(secretKey);
}

class StripePaymentProvider extends PaymentProvider {
  static get providerType() {
    return PAYMENT_PROVIDER_TYPES.STRIPE;
  }

  buildCredentialsPayload(credentials) {
    return {
      secretKey: credentials.secretKey,
      webhookSigningSecret: credentials.webhookSigningSecret || '',
    };
  }

  parseCredentials(decryptedJson) {
    return JSON.parse(decryptedJson);
  }

  maskConfiguration(config) {
    const base = super.maskConfiguration(config);
    return { ...base, providerType: PAYMENT_PROVIDER_TYPES.STRIPE };
  }

  async validateConfiguration(credentials) {
    if (!credentials?.secretKey) {
      return { valid: false, message: 'Stripe secret key is required' };
    }
    try {
      const stripe = loadStripe(credentials.secretKey);
      await stripe.balance.retrieve();
      return { valid: true };
    } catch (err) {
      return { valid: false, message: err.message || 'Invalid Stripe credentials' };
    }
  }

  async createCheckoutSession({ credentials, customerEmail, priceId, successUrl, cancelUrl, metadata }) {
    const stripe = loadStripe(credentials.secretKey);
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer_email: customerEmail,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: metadata || {},
    });
    return {
      sessionId: session.id,
      url: session.url,
    };
  }

  verifyWebhookSignature(rawBody, signature, webhookSecret) {
    if (!webhookSecret || !signature) return false;
    try {
      const Stripe = require('stripe');
      Stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
      return true;
    } catch {
      return false;
    }
  }

  parseWebhookEvent(rawBody, signature, webhookSecret) {
    const Stripe = require('stripe');
    return Stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  }

  async handleWebhook({ event, tenantService }) {
    const type = event.type;
    const data = event.data?.object || {};
    const tenantId = data.metadata?.tenantId;

    switch (type) {
      case 'checkout.session.completed':
        if (tenantId) {
          await tenantService.onPaymentConfirmed(tenantId, {
            checkoutSessionId: data.id,
            customerId: data.customer,
            subscriptionId: data.subscription,
          });
        }
        break;
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        if (tenantId) {
          await tenantService.onSubscriptionUpdated(tenantId, {
            subscriptionId: data.id,
            status: data.status,
          });
        }
        break;
      case 'invoice.paid':
      case 'invoice.payment_failed':
        break;
      default:
        break;
    }
    return { handled: true, eventType: type };
  }
}

module.exports = StripePaymentProvider;

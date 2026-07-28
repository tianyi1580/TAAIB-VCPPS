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
          const { sendPaymentConfirmationEmail } = require('../../services/emailService');
          const SubscriptionTenant = require('../../models/SubscriptionTenant');
          const SubscriptionPlan = require('../../models/SubscriptionPlan');
          const TenantSubscription = require('../../models/TenantSubscription');
          const { TENANT_LIFECYCLE } = require('../../config');
          const configService = require('../../services/configService');
          const { CONFIG_KEYS } = require('../../config');

          const tenant = await SubscriptionTenant.findById(tenantId);
          if (tenant) {
            tenant.lifecycleStatus = TENANT_LIFECYCLE.PAYMENT_CONFIRMED;
            tenant.stripeCustomerId = obj.customer;
            await tenant.save();
            await TenantSubscription.findOneAndUpdate(
              { tenantId },
              {
                paymentStatus: 'paid',
                subscriptionStatus: 'active',
                externalCustomerId: obj.customer,
                externalSubscriptionId: obj.subscription,
                checkoutSessionId: obj.id,
                activatedAt: new Date(),
              },
            );
            const { plan } = await provisionTenant(tenantId, 'stripe_webhook');

            // Retrieve Stripe invoice for hosted invoice URL
            let invoiceUrl = null;
            let amountPaid = obj.amount_total;
            let currency = obj.currency;
            try {
              if (obj.invoice) {
                const secretKey = await configService.getConfig(CONFIG_KEYS.STRIPE_SECRET_KEY);
                if (secretKey) {
                  const stripe = getStripe(secretKey);
                  const invoice = await stripe.invoices.retrieve(obj.invoice);
                  invoiceUrl = invoice.hosted_invoice_url || null;
                  amountPaid = invoice.amount_paid ?? amountPaid;
                  currency = invoice.currency ?? currency;
                }
              }
            } catch (err) {
              console.warn('[StripeProvider] Could not retrieve invoice for email:', err.message);
            }

            // Build feature list from plan entitlements
            const features = [];
            if (plan) {
              if (plan.maxUsers) features.push(`Up to ${plan.unlimitedUsers ? 'unlimited' : plan.maxUsers} users`);
              if (plan.maxSimulationsPerMonth) features.push(`Up to ${plan.unlimitedSimulations ? 'unlimited' : plan.maxSimulationsPerMonth} simulations/month`);
              if (plan.features?.simulation) features.push('Simulation module');
              if (plan.features?.smartManufacturing) features.push('Smart Manufacturing module');
              if (plan.features?.intelligenceLayer) features.push('Intelligence Layer module');
            }

            try {
              await sendPaymentConfirmationEmail({
                to: tenant.primaryContactEmail,
                legalName: tenant.legalName || tenant.displayName,
                planName: plan?.planDisplayName || plan?.planCode || 'Subscription',
                planCode: plan?.planCode || '',
                amountPaid,
                currency,
                invoiceUrl,
                features,
              });
            } catch (err) {
              console.warn('[StripeProvider] Payment confirmation email failed (non-blocking):', err.message);
            }
          }
        }
        break;

      case 'invoice.paid':
        // Send invoice email on renewal payments (recurring billing)
        if (tenantId) {
          const { sendPaymentConfirmationEmail } = require('../../services/emailService');
          const SubscriptionTenant = require('../../models/SubscriptionTenant');
          const SubscriptionPlan = require('../../models/SubscriptionPlan');
          const TenantSubscription = require('../../models/TenantSubscription');
          try {
            const tenant = await SubscriptionTenant.findById(tenantId).populate('approvedPlanId');
            if (tenant) {
              await TenantSubscription.findOneAndUpdate(
                { tenantId },
                {
                  paymentStatus: 'paid',
                  subscriptionStatus: 'active',
                  renewalDate: obj.period_end ? new Date(obj.period_end * 1000) : undefined,
                },
                { upsert: true }
              );
              const plan = await SubscriptionPlan.findById(tenant.approvedPlanId);
              await sendPaymentConfirmationEmail({
                to: tenant.primaryContactEmail,
                legalName: tenant.legalName || tenant.displayName,
                planName: plan?.planDisplayName || 'Subscription',
                planCode: plan?.planCode || '',
                amountPaid: obj.amount_paid,
                currency: obj.currency,
                invoiceUrl: obj.hosted_invoice_url || null,
                features: [],
              });
              const { syncGovernanceNonBlocking } = require('../../services/basyxSyncService');
              await syncGovernanceNonBlocking(tenantId, 'stripe.invoice.paid');
            }
          } catch (err) {
            console.warn('[StripeProvider] Renewal invoice email failed (non-blocking):', err.message);
          }
        }
        break;

      case 'invoice.payment_failed':
        if (tenantId) {
          const { applyFailedPaymentPolicy } = require('../../services/billingPolicyService');
          await applyFailedPaymentPolicy(tenantId);
        }
        break;

      case 'customer.subscription.created':
        if (tenantId) {
          const TenantSubscription = require('../../models/TenantSubscription');
          const effectiveEndDate = obj.current_period_end ? new Date(obj.current_period_end * 1000) : undefined;
          const effectiveStartDate = obj.current_period_start ? new Date(obj.current_period_start * 1000) : undefined;
          await TenantSubscription.findOneAndUpdate(
            { tenantId },
            {
              externalSubscriptionId: obj.id,
              renewalDate: effectiveEndDate,
              effectiveEndDate,
              effectiveStartDate,
              subscriptionStatus: obj.status || 'active',
            },
            { upsert: true }
          );
          const { syncGovernanceNonBlocking } = require('../../services/basyxSyncService');
          await syncGovernanceNonBlocking(tenantId, 'stripe.customer.subscription.created');
        }
        break;

      case 'charge.dispute.created':
      case 'charge.dispute.funds_withdrawn':
        if (tenantId) {
          const { applyChargeDisputePolicy } = require('../../services/billingPolicyService');
          await applyChargeDisputePolicy(tenantId, { eventType: event.type });
        }
        break;

      case 'customer.subscription.updated':
        if (tenantId) {
          const TenantSubscription = require('../../models/TenantSubscription');
          const effectiveEndDate = obj.current_period_end ? new Date(obj.current_period_end * 1000) : undefined;
          const effectiveStartDate = obj.current_period_start ? new Date(obj.current_period_start * 1000) : undefined;
          await TenantSubscription.findOneAndUpdate(
            { tenantId },
            {
              externalSubscriptionId: obj.id,
              renewalDate: effectiveEndDate,
              effectiveEndDate,
              effectiveStartDate,
              subscriptionStatus: obj.cancel_at_period_end ? 'cancel_scheduled' : 'active',
            },
            { upsert: true }
          );
          const { syncGovernanceNonBlocking } = require('../../services/basyxSyncService');
          await syncGovernanceNonBlocking(tenantId, 'stripe.customer.subscription.updated');
        }
        break;

      case 'customer.subscription.deleted':
        if (tenantId) {
          const { cancelTenant } = require('../../services/tenantService');
          await cancelTenant(tenantId, 'Stripe subscription deleted/cancelled', 'stripe_webhook');
        }
        break;

      default:
        break;
    }
    return { handled: true, type: event.type };
  }
}

module.exports = StripePaymentProvider;

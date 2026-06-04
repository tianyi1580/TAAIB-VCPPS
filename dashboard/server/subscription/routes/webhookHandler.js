const paymentService = require('../services/paymentService');
const tenantService = require('../services/tenantService');
const { getPaymentProvider } = require('../payments/registry');
const BillingEvent = require('../models/BillingEvent');

async function handlePaymentWebhook(req, res) {
  try {
    const { providerType } = req.params;
    const provider = getPaymentProvider(providerType);
    const signature = req.headers['stripe-signature'];
    const mode = process.env.STRIPE_MODE || 'test';
    const config = await paymentService.getActiveConfiguration(providerType, mode);
    if (!config) return res.status(400).send('No active config');

    const webhookSecret = await paymentService.getDecryptedWebhookSecret(config);
    const event = provider.parseWebhookEvent(req.body, signature, webhookSecret);

    const existing = await BillingEvent.findOne({ externalEventId: event.id });
    if (existing) return res.json({ received: true, duplicate: true });

    await BillingEvent.create({
      providerType,
      externalEventId: event.id,
      eventType: event.type,
      tenantId: event.data?.object?.metadata?.tenantId,
      payloadSummary: { type: event.type },
      status: 'processed',
    });

    await provider.handleWebhook({ event, tenantService });
    res.json({ received: true });
  } catch (err) {
    console.error('Webhook error', err.message);
    res.status(400).json({ status: false, message: err.message });
  }
}

module.exports = { handlePaymentWebhook };

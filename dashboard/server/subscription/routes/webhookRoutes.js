const express = require('express');
const paymentService = require('../services/paymentService');
const configService = require('../services/configService');
const { CONFIG_KEYS, CONFIG_TYPES } = require('../config');

const router = express.Router();

// POST /api/subscription/webhooks/stripe — raw body must be preserved
router.post('/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const signature = req.headers['stripe-signature'];
    const result = await paymentService.handleWebhook(req.body, signature, 'stripe');
    // Track last webhook for admin display
    const now = new Date().toISOString();
    const status = result.duplicate ? 'duplicate' : (result.handled ? 'ok' : 'processed');
    configService.setConfig(CONFIG_KEYS.STRIPE_LAST_WEBHOOK_AT, now, { adminEmail: 'stripe_webhook', configType: CONFIG_TYPES.STRIPE, isSensitive: false }).catch(() => {});
    configService.setConfig(CONFIG_KEYS.STRIPE_LAST_WEBHOOK_STATUS, status, { adminEmail: 'stripe_webhook', configType: CONFIG_TYPES.STRIPE, isSensitive: false }).catch(() => {});
    if (result.duplicate) return res.json({ received: true, duplicate: true });
    res.json({ received: true, ...result });
  } catch (err) {
    console.error('[webhook] Stripe error:', err.message);
    res.status(400).json({ received: false, message: err.message });
  }
});

module.exports = router;

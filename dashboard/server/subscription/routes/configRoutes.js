const express = require('express');
const configService = require('../services/configService');
const { writeAudit } = require('../services/auditService');
const { CONFIG_TYPES, CONFIG_KEYS } = require('../config');
const { requireBillingAdmin } = require('../middleware/subscriptionAuth');

const router = express.Router();

// GET masked value for a specific config key
router.get('/:configKey', async (req, res) => {
  try {
    const masked = await configService.getConfigMasked(req.params.configKey);
    res.json({ status: true, config: masked });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// GET all configs by type (masked)
router.get('/', async (req, res) => {
  try {
    const { configType } = req.query;
    const configs = await configService.getConfigGroupMasked(configType);
    res.json({ status: true, configs });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// PUT set a config value (encrypted in DB)
router.put('/:configKey', async (req, res) => {
  try {
    const { value, configType, description, isSensitive } = req.body;
    if (value === undefined || value === '') {
      return res.status(400).json({ status: false, message: 'value is required' });
    }
    await configService.setConfig(req.params.configKey, value, {
      adminEmail: req.auth.email,
      configType: configType || CONFIG_TYPES.GENERAL,
      description,
      isSensitive: isSensitive !== false,
    });
    await writeAudit({
      actorEmail: req.auth.email,
      actorRole: 'platform_admin',
      actionType: 'platform_config.update',
      targetEntityType: 'platform_configuration',
      targetEntityId: req.params.configKey,
      summary: `Updated platform config: ${req.params.configKey}`,
    });
    const masked = await configService.getConfigMasked(req.params.configKey);
    res.json({ status: true, config: masked });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// Bulk set Stripe config — billing admin only
router.post('/bulk/stripe', requireBillingAdmin, async (req, res) => {
  try {
    const { secretKey, publishableKey, webhookSecret, mode, currency, paymentActivationPolicy, failedPaymentPolicy } = req.body;
    const tasks = [];
    if (secretKey) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_SECRET_KEY, secretKey, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE }));
    if (publishableKey) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_PUBLISHABLE_KEY, publishableKey, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false }));
    if (webhookSecret) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_WEBHOOK_SECRET, webhookSecret, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE }));
    if (mode) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_MODE, mode, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false }));
    if (currency) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_DEFAULT_CURRENCY, currency, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false }));
    if (paymentActivationPolicy) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_PAYMENT_ACTIVATION_POLICY, paymentActivationPolicy, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false }));
    if (failedPaymentPolicy) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_FAILED_PAYMENT_POLICY, failedPaymentPolicy, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false }));
    await Promise.all(tasks);

    await writeAudit({
      actorEmail: req.auth.email,
      actorRole: 'platform_admin',
      actionType: 'stripe_config.update',
      targetEntityType: 'platform_configuration',
      summary: 'Updated Stripe configuration',
    });

    const configs = await configService.getConfigGroupMasked(CONFIG_TYPES.STRIPE);
    res.json({ status: true, configs });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// Bulk set SMTP config
router.post('/bulk/smtp', async (req, res) => {
  try {
    const { host, port, user, pass, from, secure } = req.body;
    const tasks = [];
    if (host) tasks.push(configService.setConfig(CONFIG_KEYS.SMTP_HOST, host, { adminEmail: req.auth.email, configType: CONFIG_TYPES.SMTP, isSensitive: false }));
    if (port) tasks.push(configService.setConfig(CONFIG_KEYS.SMTP_PORT, port, { adminEmail: req.auth.email, configType: CONFIG_TYPES.SMTP, isSensitive: false }));
    if (user) tasks.push(configService.setConfig(CONFIG_KEYS.SMTP_USER, user, { adminEmail: req.auth.email, configType: CONFIG_TYPES.SMTP, isSensitive: false }));
    if (pass) tasks.push(configService.setConfig(CONFIG_KEYS.SMTP_PASS, pass, { adminEmail: req.auth.email, configType: CONFIG_TYPES.SMTP }));
    if (from) tasks.push(configService.setConfig(CONFIG_KEYS.SMTP_FROM, from, { adminEmail: req.auth.email, configType: CONFIG_TYPES.SMTP, isSensitive: false }));
    if (secure !== undefined) tasks.push(configService.setConfig(CONFIG_KEYS.SMTP_SECURE, secure, { adminEmail: req.auth.email, configType: CONFIG_TYPES.SMTP, isSensitive: false }));
    await Promise.all(tasks);

    await writeAudit({
      actorEmail: req.auth.email,
      actorRole: 'platform_admin',
      actionType: 'smtp_config.update',
      targetEntityType: 'platform_configuration',
      summary: 'Updated SMTP configuration',
    });

    const configs = await configService.getConfigGroupMasked(CONFIG_TYPES.SMTP);
    res.json({ status: true, configs });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

module.exports = router;

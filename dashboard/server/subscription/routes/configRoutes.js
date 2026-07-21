const express = require('express');
const configService = require('../services/configService');
const { writeAudit } = require('../services/auditService');
const { CONFIG_TYPES, CONFIG_KEYS } = require('../config');
const { requireBillingAdmin, requireWriteAdmin } = require('../middleware/subscriptionAuth');

async function testStripeConnection(secretKey) {
  try {
    const Stripe = require('stripe');
    const stripe = new Stripe(secretKey, { apiVersion: '2023-10-16' });
    await stripe.balance.retrieve();
    return { ok: true, testedAt: new Date().toISOString() };
  } catch (err) {
    return { ok: false, error: err.message, testedAt: new Date().toISOString() };
  }
}

async function testSmtpConnection({ host, port, user, pass, secure }) {
  try {
    const nodemailer = require('nodemailer');
    const transporter = nodemailer.createTransport({
      host, port: Number(port || 587), secure: secure === 'true',
      auth: user ? { user, pass } : undefined,
    });
    await transporter.verify();
    return { ok: true, testedAt: new Date().toISOString() };
  } catch (err) {
    return { ok: false, error: err.message, testedAt: new Date().toISOString() };
  }
}

const router = express.Router();

function requireConfigWrite(req, res, next) {
  const key = String(req.params.configKey || '');
  const configType = req.body?.configType || '';
  const isStripe = key.startsWith('stripe_') || configType === CONFIG_TYPES.STRIPE;
  const isSmtp = key.startsWith('smtp_') || configType === CONFIG_TYPES.SMTP;
  if (isStripe) return requireBillingAdmin(req, res, next);
  if (isSmtp) return requireWriteAdmin(req, res, next);
  return requireWriteAdmin(req, res, next);
}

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
router.put('/:configKey', requireConfigWrite, async (req, res) => {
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
    const { secretKey, publishableKey, webhookSecret, mode, currency, paymentActivationPolicy, failedPaymentPolicy, defaultBillingInterval } = req.body;
    const tasks = [];
    if (secretKey) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_SECRET_KEY, secretKey, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE }));
    if (publishableKey) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_PUBLISHABLE_KEY, publishableKey, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false }));
    if (webhookSecret) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_WEBHOOK_SECRET, webhookSecret, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE }));
    if (mode) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_MODE, mode, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false }));
    if (currency) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_DEFAULT_CURRENCY, currency, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false }));
    if (paymentActivationPolicy) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_PAYMENT_ACTIVATION_POLICY, paymentActivationPolicy, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false }));
    if (failedPaymentPolicy) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_FAILED_PAYMENT_POLICY, failedPaymentPolicy, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false }));
    if (defaultBillingInterval) tasks.push(configService.setConfig(CONFIG_KEYS.STRIPE_DEFAULT_BILLING_INTERVAL, defaultBillingInterval, { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false }));
    await Promise.all(tasks);

    // Test Stripe connection after saving keys
    let connectionResult = null;
    const keyToTest = secretKey || await configService.getConfig(CONFIG_KEYS.STRIPE_SECRET_KEY);
    if (keyToTest) {
      connectionResult = await testStripeConnection(keyToTest);
      await configService.setConfig('stripe_connection_status',
        JSON.stringify(connectionResult),
        { adminEmail: req.auth.email, configType: CONFIG_TYPES.STRIPE, isSensitive: false });
    }

    await writeAudit({
      actorEmail: req.auth.email,
      actorRole: 'platform_admin',
      actionType: 'stripe_config.update',
      targetEntityType: 'platform_configuration',
      summary: 'Updated Stripe configuration',
    });

    const configs = await configService.getConfigGroupMasked(CONFIG_TYPES.STRIPE);
    res.json({ status: true, configs, connectionResult });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// DELETE Stripe config — clears all Stripe keys AND plan product/price mappings
router.delete('/bulk/stripe', requireBillingAdmin, async (req, res) => {
  try {
    const stripeKeys = [
      CONFIG_KEYS.STRIPE_SECRET_KEY, CONFIG_KEYS.STRIPE_PUBLISHABLE_KEY,
      CONFIG_KEYS.STRIPE_WEBHOOK_SECRET, CONFIG_KEYS.STRIPE_MODE,
      CONFIG_KEYS.STRIPE_DEFAULT_CURRENCY, CONFIG_KEYS.STRIPE_PAYMENT_ACTIVATION_POLICY,
      CONFIG_KEYS.STRIPE_FAILED_PAYMENT_POLICY, CONFIG_KEYS.STRIPE_DEFAULT_BILLING_INTERVAL, 'stripe_connection_status',
    ];
    await Promise.all(stripeKeys.map((k) => configService.deleteConfig(k, req.auth.email)));

    const paymentService = require('../services/paymentService');
    const mappingResult = await paymentService.clearAllPlanMappings({
      adminEmail: req.auth.email,
      providerType: 'stripe',
    });

    await writeAudit({
      actorEmail: req.auth.email,
      actorRole: 'platform_admin',
      actionType: 'stripe_config.delete',
      targetEntityType: 'platform_configuration',
      summary: `Cleared all Stripe configuration and ${mappingResult.deletedCount} plan mapping(s)`,
      details: { mappingsDeleted: mappingResult.deletedCount },
    });
    res.json({
      status: true,
      message: 'Stripe configuration and plan mappings cleared',
      mappingsDeleted: mappingResult.deletedCount,
    });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// Bulk set SMTP config — subscription / super admin only
router.post('/bulk/smtp', requireWriteAdmin, async (req, res) => {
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

    // Test SMTP connection after saving
    let smtpConnectionResult = null;
    const smtpHost = host || await configService.getConfig(CONFIG_KEYS.SMTP_HOST);
    if (smtpHost) {
      const smtpPass = pass || await configService.getConfig(CONFIG_KEYS.SMTP_PASS);
      smtpConnectionResult = await testSmtpConnection({
        host: smtpHost,
        port: port || await configService.getConfig(CONFIG_KEYS.SMTP_PORT),
        user: user || await configService.getConfig(CONFIG_KEYS.SMTP_USER),
        pass: smtpPass,
        secure: secure !== undefined ? secure : await configService.getConfig(CONFIG_KEYS.SMTP_SECURE),
      });
      await configService.setConfig('smtp_connection_status',
        JSON.stringify(smtpConnectionResult),
        { adminEmail: req.auth.email, configType: CONFIG_TYPES.SMTP, isSensitive: false });
    }

    await writeAudit({
      actorEmail: req.auth.email,
      actorRole: 'platform_admin',
      actionType: 'smtp_config.update',
      targetEntityType: 'platform_configuration',
      summary: 'Updated SMTP configuration',
    });

    const configs = await configService.getConfigGroupMasked(CONFIG_TYPES.SMTP);
    res.json({ status: true, configs, connectionResult: smtpConnectionResult });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// DELETE SMTP config — clears all SMTP keys
router.delete('/bulk/smtp', requireWriteAdmin, async (req, res) => {
  try {
    const smtpKeys = [
      CONFIG_KEYS.SMTP_HOST, CONFIG_KEYS.SMTP_PORT, CONFIG_KEYS.SMTP_USER,
      CONFIG_KEYS.SMTP_PASS, CONFIG_KEYS.SMTP_FROM, CONFIG_KEYS.SMTP_SECURE,
      'smtp_connection_status',
    ];
    await Promise.all(smtpKeys.map((k) => configService.deleteConfig(k, req.auth.email)));
    await writeAudit({ actorEmail: req.auth.email, actorRole: 'platform_admin', actionType: 'smtp_config.delete', targetEntityType: 'platform_configuration', summary: 'Cleared all SMTP configuration' });
    res.json({ status: true, message: 'SMTP configuration cleared' });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

module.exports = router;

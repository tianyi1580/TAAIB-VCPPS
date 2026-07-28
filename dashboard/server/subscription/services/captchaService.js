const axios = require('axios');
const configService = require('./configService');
const { CONFIG_KEYS } = require('../config');

async function getTurnstileSiteKey() {
  return (
    await configService.getConfig(CONFIG_KEYS.TURNSTILE_SITE_KEY)
  ) || process.env.TURNSTILE_SITE_KEY || '';
}

async function getTurnstileSecretKey() {
  return (
    await configService.getConfig(CONFIG_KEYS.TURNSTILE_SECRET_KEY)
  ) || process.env.TURNSTILE_SECRET_KEY || '';
}

async function verifyTurnstileToken(token, remoteip) {
  const secret = await getTurnstileSecretKey();
  if (!secret) {
    return { ok: true, skipped: true, reason: 'turnstile_not_configured' };
  }
  if (!token) {
    return { ok: false, reason: 'missing_turnstile_token' };
  }

  const body = new URLSearchParams();
  body.set('secret', secret);
  body.set('response', token);
  if (remoteip) body.set('remoteip', remoteip);

  const resp = await axios.post('https://challenges.cloudflare.com/turnstile/v0/siteverify', body.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 10000,
    validateStatus: (s) => s < 500,
  });

  if (resp.status !== 200 || resp.data?.success !== true) {
    return {
      ok: false,
      reason: 'turnstile_verification_failed',
      details: resp.data,
    };
  }

  return { ok: true, challengeTs: resp.data.challenge_ts || null, hostname: resp.data.hostname || null };
}

module.exports = {
  getTurnstileSiteKey,
  getTurnstileSecretKey,
  verifyTurnstileToken,
};

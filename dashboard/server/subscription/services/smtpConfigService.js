/**
 * SMTP environment helpers for Gmail (development) and Brevo (production).
 * Kept separate so unit tests can verify each phase without Express.
 */
const SMTP_ENVIRONMENTS = new Set(['development', 'production']);

const SMTP_PRESETS = {
  development: {
    host: 'smtp.gmail.com',
    port: '587',
    secure: 'false',
    usernameLabel: 'SMTP username',
    passwordLabel: 'SMTP password',
    usernamePlaceholder: 'e.g., yourname@gmail.com',
  },
  production: {
    host: 'smtp-relay.brevo.com',
    port: '587',
    secure: 'false',
    usernameLabel: 'Brevo Login',
    passwordLabel: 'Brevo SMTP Key value (Master Password)',
    usernamePlaceholder: 'e.g., 97f91e001@smtp-brevo.com',
  },
};

function normalizeSmtpEnvironment(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return SMTP_ENVIRONMENTS.has(normalized) ? normalized : null;
}

function inferSmtpEnvironmentFromHost(host) {
  const hostLc = String(host || '').toLowerCase();
  if (hostLc.includes('brevo') || hostLc.includes('sendinblue')) return 'production';
  if (hostLc.includes('gmail')) return 'development';
  return null;
}

function resolveSmtpEnvironment({ environment, host } = {}) {
  if (environment !== undefined && environment !== null && environment !== '') {
    const normalized = normalizeSmtpEnvironment(environment);
    if (!normalized) {
      const err = new Error('environment must be development or production');
      err.statusCode = 400;
      throw err;
    }
    return normalized;
  }
  return inferSmtpEnvironmentFromHost(host);
}

function getSmtpPreset(mode) {
  const env = normalizeSmtpEnvironment(mode) || 'development';
  return { ...SMTP_PRESETS[env], environment: env };
}

/**
 * Validate SMTP bulk-save payload (positive + negative cases).
 * @param {object} body
 * @param {{ requirePassword?: boolean }} options - requirePassword when no prior smtp_pass exists
 */
function validateSmtpSavePayload(body = {}, options = {}) {
  const errors = [];
  const host = String(body.host || '').trim();
  const user = String(body.user || '').trim();
  const pass = body.pass === undefined || body.pass === null ? '' : String(body.pass);
  const portRaw = body.port === undefined || body.port === null || body.port === ''
    ? '587'
    : String(body.port).trim();
  const port = Number(portRaw);
  const secure = body.secure;
  const from = body.from === undefined || body.from === null ? '' : String(body.from).trim();

  let environment = null;
  try {
    environment = resolveSmtpEnvironment({
      environment: body.environment,
      host,
    });
  } catch (err) {
    errors.push(err.message);
  }

  if (!host) errors.push('SMTP server (host) is required');
  if (!user) {
    errors.push(
      environment === 'production'
        ? 'Brevo Login (username) is required'
        : 'SMTP username is required',
    );
  }
  if (options.requirePassword && !pass.trim()) {
    errors.push(
      environment === 'production'
        ? 'Brevo SMTP Key is required on first save'
        : 'SMTP password is required on first save',
    );
  }
  if (!Number.isFinite(port) || port < 1 || port > 65535) {
    errors.push('SMTP port must be a number between 1 and 65535');
  }
  if (secure !== undefined && secure !== null && secure !== ''
    && secure !== true && secure !== false
    && secure !== 'true' && secure !== 'false') {
    errors.push('SMTP secure must be true/false (SSL/TLS vs STARTTLS)');
  }
  if (from && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)) {
    errors.push('From address must be a valid email');
  }

  if (errors.length) {
    const err = new Error(errors[0]);
    err.statusCode = 400;
    err.errors = errors;
    throw err;
  }

  return {
    host,
    user,
    pass: pass || undefined,
    port: String(port),
    secure: secure === true || secure === 'true' ? 'true' : 'false',
    from: from || undefined,
    environment: environment || inferSmtpEnvironmentFromHost(host) || 'development',
  };
}

function buildNodemailerTransportOptions({ host, port, user, pass, secure } = {}) {
  const useTls = secure === 'true' || secure === true;
  return {
    host,
    port: Number(port || (useTls ? 465 : 587)),
    secure: useTls,
    requireTLS: !useTls,
    auth: user ? { user, pass } : undefined,
  };
}

async function testSmtpConnection({ host, port, user, pass, secure } = {}) {
  try {
    const nodemailer = require('nodemailer');
    const transporter = nodemailer.createTransport(
      buildNodemailerTransportOptions({ host, port, user, pass, secure }),
    );
    await transporter.verify();
    return { ok: true, testedAt: new Date().toISOString() };
  } catch (err) {
    return { ok: false, error: err.message, testedAt: new Date().toISOString() };
  }
}

/** Keys cleared by DELETE /bulk/smtp */
function getSmtpConfigKeysToClear(CONFIG_KEYS) {
  return [
    CONFIG_KEYS.SMTP_HOST,
    CONFIG_KEYS.SMTP_PORT,
    CONFIG_KEYS.SMTP_USER,
    CONFIG_KEYS.SMTP_PASS,
    CONFIG_KEYS.SMTP_FROM,
    CONFIG_KEYS.SMTP_SECURE,
    CONFIG_KEYS.SMTP_ENVIRONMENT,
    'smtp_connection_status',
  ];
}

module.exports = {
  SMTP_ENVIRONMENTS,
  SMTP_PRESETS,
  normalizeSmtpEnvironment,
  inferSmtpEnvironmentFromHost,
  resolveSmtpEnvironment,
  getSmtpPreset,
  validateSmtpSavePayload,
  buildNodemailerTransportOptions,
  testSmtpConnection,
  getSmtpConfigKeysToClear,
};

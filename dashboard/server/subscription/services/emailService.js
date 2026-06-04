const nodemailer = require('nodemailer');

function getVerifyBaseUrl() {
  return (
    process.env.SUBSCRIPTION_VERIFY_BASE_URL ||
    process.env.APP_PUBLIC_URL ||
    'https://client.tiemac.com'
  ).replace(/\/$/, '');
}

function isEmailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
}

function createTransport() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  });
}

async function sendVerificationEmail({ to, companyName, token }) {
  const verifyUrl = `${getVerifyBaseUrl()}/subscription/verify-email?token=${encodeURIComponent(token)}`;
  const subject = `Verify your TAAIB vCPPS registration — ${companyName}`;
  const text = [
    `Hello,`,
    ``,
    `Please verify your email to complete registration for ${companyName} on the TAAIB vCPPS platform.`,
    ``,
    `Verification link (valid 48 hours):`,
    verifyUrl,
    ``,
    `If you did not request this, you can ignore this email.`,
  ].join('\n');

  const html = `
    <p>Please verify your email to complete registration for <strong>${companyName}</strong>.</p>
    <p><a href="${verifyUrl}">Verify email</a></p>
    <p style="color:#666;font-size:12px">Link expires in 48 hours.</p>
  `;

  if (!isEmailConfigured()) {
    console.log(`[subscription-email] SMTP not configured. Verification link for ${to}: ${verifyUrl}`);
    return { sent: false, verifyUrl, mode: 'log' };
  }

  const transport = createTransport();
  await transport.sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject,
    text,
    html,
  });
  return { sent: true, verifyUrl, mode: 'smtp' };
}

module.exports = { sendVerificationEmail, getVerifyBaseUrl, isEmailConfigured };

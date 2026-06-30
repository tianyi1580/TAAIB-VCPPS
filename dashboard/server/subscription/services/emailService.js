const configService = require('./configService');
const { CONFIG_KEYS } = require('../config');

async function getSmtpTransport() {
  const nodemailer = require('nodemailer');
  const host = await configService.getConfig(CONFIG_KEYS.SMTP_HOST);
  const port = await configService.getConfig(CONFIG_KEYS.SMTP_PORT);
  const user = await configService.getConfig(CONFIG_KEYS.SMTP_USER);
  const pass = await configService.getConfig(CONFIG_KEYS.SMTP_PASS);
  const secure = await configService.getConfig(CONFIG_KEYS.SMTP_SECURE);

  if (!host) return null;

  return nodemailer.createTransport({
    host,
    port: Number(port || 587),
    secure: secure === 'true',
    auth: user ? { user, pass } : undefined,
  });
}

async function getFromAddress() {
  return (await configService.getConfig(CONFIG_KEYS.SMTP_FROM)) || 'noreply@tiemac.com';
}

async function getAppBaseUrl() {
  return (await configService.getConfig(CONFIG_KEYS.APP_PUBLIC_URL)) || 'https://client.tiemac.com';
}

async function sendVerificationEmail({ to, legalName, token }) {
  const baseUrl = await getAppBaseUrl();
  const verifyUrl = `${baseUrl.replace(/\/$/, '')}/subscription/verify-email?token=${encodeURIComponent(token)}`;

  const subject = `Verify your email — TAAIB vCPPS Registration for ${legalName}`;
  const html = `
    <h2>Email Verification</h2>
    <p>Thank you for registering <strong>${legalName}</strong> on the TAAIB vCPPS Platform.</p>
    <p>Please verify your email address to proceed with your application:</p>
    <p><a href="${verifyUrl}" style="padding:10px 20px;background:#ECBE41;color:#000;text-decoration:none;border-radius:4px;">Verify Email</a></p>
    <p>This link expires in 48 hours.</p>
    <p>If you did not request this, please ignore this email.</p>
  `;

  const transport = await getSmtpTransport();
  if (!transport) {
    console.log(`[emailService] SMTP not configured. Verification link for ${to}: ${verifyUrl}`);
    return { sent: false, verifyUrl, mode: 'log' };
  }

  const from = await getFromAddress();
  await transport.sendMail({ from, to, subject, html });
  return { sent: true, verifyUrl, mode: 'smtp' };
}

async function sendInvitationEmail({ to, invitedBy, tenantName, role, token }) {
  const baseUrl = await getAppBaseUrl();
  const acceptUrl = `${baseUrl.replace(/\/$/, '')}/subscription/accept-invitation?token=${encodeURIComponent(token)}`;

  const subject = `You've been invited to join ${tenantName} on TAAIB vCPPS`;
  const html = `
    <h2>Invitation to TAAIB vCPPS</h2>
    <p><strong>${invitedBy}</strong> has invited you to join <strong>${tenantName}</strong> as a <strong>${role}</strong>.</p>
    <p><a href="${acceptUrl}" style="padding:10px 20px;background:#ECBE41;color:#000;text-decoration:none;border-radius:4px;">Accept Invitation</a></p>
    <p>This invitation expires in 7 days.</p>
  `;

  const transport = await getSmtpTransport();
  if (!transport) {
    console.log(`[emailService] SMTP not configured. Invitation link for ${to}: ${acceptUrl}`);
    return { sent: false, acceptUrl, mode: 'log' };
  }

  const from = await getFromAddress();
  await transport.sendMail({ from, to, subject, html });
  return { sent: true, acceptUrl, mode: 'smtp' };
}

module.exports = { sendVerificationEmail, sendInvitationEmail, getAppBaseUrl };

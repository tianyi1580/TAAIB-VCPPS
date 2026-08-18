const configService = require('./configService');
const { CONFIG_KEYS } = require('../config');
const { buildNodemailerTransportOptions } = require('./smtpConfigService');

async function getSmtpTransport() {
  const nodemailer = require('nodemailer');
  const host = await configService.getConfig(CONFIG_KEYS.SMTP_HOST);
  const port = await configService.getConfig(CONFIG_KEYS.SMTP_PORT);
  const user = await configService.getConfig(CONFIG_KEYS.SMTP_USER);
  const pass = await configService.getConfig(CONFIG_KEYS.SMTP_PASS);
  const secure = await configService.getConfig(CONFIG_KEYS.SMTP_SECURE);

  if (!host) return null;

  return nodemailer.createTransport(
    buildNodemailerTransportOptions({ host, port, user, pass, secure }),
  );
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
    <p>Click the button below to create your password and join. You do not need an existing login.</p>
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

async function sendPaymentConfirmationEmail({ to, legalName, planName, planCode, amountPaid, currency, invoiceUrl, periodStart, periodEnd, features }) {
  const baseUrl = await getAppBaseUrl();
  const dashboardUrl = `${baseUrl.replace(/\/$/, '')}/subscription/dashboard`;
  const planUrl = `${baseUrl.replace(/\/$/, '')}/subscription/plan`;

  const formatAmount = (amount, curr) => {
    if (!amount || amount === 0) return 'N/A';
    const symbol = { USD: '$', EUR: '€', GBP: '£', AED: 'AED', CAD: 'CA$' }[curr?.toUpperCase()] || '';
    return `${symbol}${(amount / 100).toFixed(2)} ${curr?.toUpperCase() || ''}`.trim();
  };

  const featureListHtml = features && features.length
    ? `<ul style="margin:8px 0;padding-left:20px;color:#d1d5db">${features.map((f) => `<li>${f}</li>`).join('')}</ul>`
    : '';

  const periodHtml = (periodStart && periodEnd)
    ? `<p style="color:#9ca3af;font-size:13px">Subscription period: <strong style="color:#e5e7eb">${new Date(periodStart).toLocaleDateString()} – ${new Date(periodEnd).toLocaleDateString()}</strong></p>`
    : '';

  const subject = `Payment confirmed — ${planName} subscription activated on TAAIB vCPPS`;
  const html = `
    <div style="font-family:sans-serif;background:#111827;color:#e5e7eb;padding:32px;border-radius:8px;max-width:600px">
      <h1 style="color:#ECBE41;margin-bottom:4px">Payment Confirmed</h1>
      <p style="color:#9ca3af;margin-top:0">TAAIB vCPPS Platform</p>

      <p>Dear <strong>${legalName}</strong>,</p>
      <p>Your payment has been received and your <strong style="color:#ECBE41">${planName}</strong> subscription is now <strong style="color:#4ade80">active</strong>.</p>

      <div style="background:#1f2937;border:1px solid #374151;border-radius:8px;padding:16px;margin:20px 0">
        <table style="width:100%;border-collapse:collapse">
          <tr><td style="color:#9ca3af;padding:4px 0">Plan</td><td style="text-align:right;color:#ECBE41;font-weight:bold">${planName} (${planCode})</td></tr>
          <tr><td style="color:#9ca3af;padding:4px 0">Amount charged</td><td style="text-align:right;color:#e5e7eb">${formatAmount(amountPaid, currency)}</td></tr>
        </table>
        ${periodHtml}
      </div>

      ${featureListHtml ? `<p style="color:#9ca3af;font-size:13px;margin-bottom:4px">Features included in your plan:</p>${featureListHtml}` : ''}

      <div style="margin:24px 0;display:flex;gap:12px;flex-wrap:wrap">
        <a href="${dashboardUrl}" style="display:inline-block;padding:10px 20px;background:#ECBE41;color:#000;text-decoration:none;border-radius:4px;font-weight:bold">Go to Dashboard</a>
        ${invoiceUrl ? `<a href="${invoiceUrl}" style="display:inline-block;padding:10px 20px;background:#1f2937;color:#ECBE41;border:1px solid #ECBE41;text-decoration:none;border-radius:4px">View Invoice</a>` : ''}
        <a href="${planUrl}" style="display:inline-block;padding:10px 20px;background:#1f2937;color:#9ca3af;border:1px solid #374151;text-decoration:none;border-radius:4px">Manage Subscription</a>
      </div>

      <p style="color:#6b7280;font-size:12px;margin-top:32px;border-top:1px solid #374151;padding-top:16px">
        This is an automated email from TAAIB vCPPS Platform. If you have any questions about your subscription, please contact support.
      </p>
    </div>
  `;

  const transport = await getSmtpTransport();
  if (!transport) {
    console.log(`[emailService] SMTP not configured. Payment confirmation for ${to} (plan: ${planName}, amount: ${formatAmount(amountPaid, currency)})`);
    return { sent: false, mode: 'log' };
  }

  const from = await getFromAddress();
  await transport.sendMail({ from, to, subject, html });
  return { sent: true, mode: 'smtp' };
}

async function sendSignupUnderReviewEmail({ to, legalName, displayName }) {
  const baseUrl = await getAppBaseUrl();
  const loginUrl = `${baseUrl.replace(/\/$/, '')}/`;

  const subject = `Sign-up request received — ${displayName || legalName} is under review`;
  const html = `
    <div style="font-family:sans-serif;background:#111827;color:#e5e7eb;padding:32px;border-radius:8px;max-width:600px">
      <h1 style="color:#ECBE41;margin-bottom:4px">Request Received</h1>
      <p style="color:#9ca3af;margin-top:0">TAAIB vCPPS Platform</p>

      <p>Dear <strong>${legalName}</strong>,</p>
      <p>Thank you for submitting your tenant sign-up request for <strong>${displayName || legalName}</strong>.</p>

      <div style="background:#1f2937;border:1px solid #374151;border-radius:8px;padding:16px;margin:20px 0">
        <p style="margin:0;color:#9ca3af">Current status</p>
        <p style="margin:4px 0 0;font-size:18px;font-weight:bold;color:#fbbf24">Under Review</p>
        <p style="margin:12px 0 0;color:#9ca3af;font-size:13px">
          Your email has been verified and your application is now pending review by a TAAIB Platform Administrator.
          We will notify you by email once a decision has been made.
        </p>
      </div>

      <p style="color:#9ca3af;font-size:13px">Typical review time depends on plan type and compliance checks. No payment is required until your application is approved.</p>

      <p style="color:#6b7280;font-size:12px;margin-top:32px;border-top:1px solid #374151;padding-top:16px">
        This is an automated notification from TAAIB vCPPS Platform. Please do not reply to this email.
        If you did not submit this request, you can safely ignore this message.
      </p>
    </div>
  `;

  const transport = await getSmtpTransport();
  if (!transport) {
    console.log(`[emailService] SMTP not configured. Under-review notification for ${to}`);
    return { sent: false, loginUrl, mode: 'log' };
  }

  const from = await getFromAddress();
  await transport.sendMail({ from, to, subject, html });
  return { sent: true, loginUrl, mode: 'smtp' };
}

async function sendTenantApprovalEmail({ to, legalName, displayName, planName, requiresPayment }) {
  const baseUrl = await getAppBaseUrl();
  const loginUrl = `${baseUrl.replace(/\/$/, '')}/`;
  const dashboardUrl = `${baseUrl.replace(/\/$/, '')}/subscription/dashboard`;

  const subject = `Your tenant account has been approved — ${displayName || legalName}`;
  const html = `
    <div style="font-family:sans-serif;background:#111827;color:#e5e7eb;padding:32px;border-radius:8px;max-width:600px">
      <h1 style="color:#ECBE41;margin-bottom:4px">Account Approved ✓</h1>
      <p style="color:#9ca3af;margin-top:0">TAAIB vCPPS Platform</p>

      <p>Dear <strong>${legalName}</strong>,</p>
      <p>Great news! Your tenant sign-up request for <strong>${displayName || legalName}</strong> has been <strong style="color:#4ade80">approved</strong>.</p>

      <div style="background:#1f2937;border:1px solid #374151;border-radius:8px;padding:16px;margin:20px 0">
        <p style="margin:0;color:#9ca3af">Assigned plan</p>
        <p style="margin:4px 0 0;font-size:18px;font-weight:bold;color:#ECBE41">${planName}</p>
        ${requiresPayment
          ? '<p style="margin:12px 0 0;color:#9ca3af;font-size:13px">Your plan requires payment. You will receive a separate email or notification to complete checkout after signing in.</p>'
          : '<p style="margin:12px 0 0;color:#9ca3af;font-size:13px">Your account has been provisioned and you can now access the platform.</p>'}
      </div>

      <a href="${loginUrl}" style="display:inline-block;padding:12px 24px;background:#ECBE41;color:#000;text-decoration:none;border-radius:4px;font-weight:bold;margin-top:8px">Click Here to Access Your Account</a>
      ${!requiresPayment ? `<p style="margin-top:16px"><a href="${dashboardUrl}" style="color:#ECBE41;font-size:13px">Go directly to your subscription dashboard →</a></p>` : ''}

      <p style="color:#9ca3af;font-size:13px;margin-top:20px">
        Sign in with the email address you used for registration. If this is your first login, check your inbox for a password setup email from Keycloak.
      </p>

      <p style="color:#6b7280;font-size:12px;margin-top:32px;border-top:1px solid #374151;padding-top:16px">
        This is an automated notification from TAAIB vCPPS Platform. Please do not reply to this email.
      </p>
    </div>
  `;

  const transport = await getSmtpTransport();
  if (!transport) {
    console.log(`[emailService] SMTP not configured. Approval notification for ${to} (plan: ${planName})`);
    return { sent: false, loginUrl, mode: 'log' };
  }

  const from = await getFromAddress();
  await transport.sendMail({ from, to, subject, html });
  return { sent: true, loginUrl, mode: 'smtp' };
}

async function sendTenantRejectionEmail({ to, legalName, notes }) {
  const baseUrl = await getAppBaseUrl();
  const signupUrl = `${baseUrl.replace(/\/$/, '')}/subscription/signup`;

  const subject = `Update on your tenant sign-up request — TAAIB vCPPS`;
  const html = `
    <div style="font-family:sans-serif;background:#111827;color:#e5e7eb;padding:32px;border-radius:8px;max-width:600px">
      <h1 style="color:#ECBE41;margin-bottom:4px">Sign-Up Request Update</h1>
      <p style="color:#9ca3af;margin-top:0">TAAIB vCPPS Platform</p>

      <p>Dear <strong>${legalName}</strong>,</p>
      <p>We have reviewed your tenant sign-up request for the TAAIB vCPPS Platform.</p>

      <div style="background:#1f2937;border:1px solid #374151;border-radius:8px;padding:16px;margin:20px 0">
        <p style="margin:0;color:#9ca3af">Decision</p>
        <p style="margin:4px 0 0;color:#f87171;font-weight:bold">Not approved at this time</p>
        ${notes ? `<p style="margin:12px 0 0;color:#9ca3af;font-size:13px">Administrator note: <span style="color:#e5e7eb">${notes}</span></p>` : ''}
      </div>

      <p style="color:#9ca3af;font-size:13px">If you believe this was in error or your circumstances have changed, you may submit a new request.</p>
      <a href="${signupUrl}" style="display:inline-block;padding:10px 20px;background:#1f2937;color:#ECBE41;border:1px solid #ECBE41;text-decoration:none;border-radius:4px;margin-top:8px">Submit a New Request</a>

      <p style="color:#6b7280;font-size:12px;margin-top:32px;border-top:1px solid #374151;padding-top:16px">
        This is an automated notification from TAAIB vCPPS Platform. Please do not reply to this email.
      </p>
    </div>
  `;

  const transport = await getSmtpTransport();
  if (!transport) {
    console.log(`[emailService] SMTP not configured. Rejection notification for ${to}`);
    return { sent: false, mode: 'log' };
  }

  const from = await getFromAddress();
  await transport.sendMail({ from, to, subject, html });
  return { sent: true, mode: 'smtp' };
}

async function sendAccountSignupReceivedEmail({ to, firstName, username }) {
  const subject = 'Sign-up request received — pending administrator review';
  const html = `
    <div style="font-family:sans-serif;background:#111827;color:#e5e7eb;padding:32px;border-radius:8px;max-width:600px">
      <h1 style="color:#ECBE41;margin-bottom:4px">Request Received</h1>
      <p style="color:#9ca3af;margin-top:0">TAAIB vCPPS Platform</p>
      <p>Hello <strong>${firstName || username}</strong>,</p>
      <p>Your account sign-up request has been received and is <strong style="color:#fbbf24">pending review</strong> by a TAAIB Platform Administrator.</p>
      <div style="background:#1f2937;border:1px solid #374151;border-radius:8px;padding:16px;margin:20px 0">
        <p style="margin:0;color:#9ca3af">Username requested</p>
        <p style="margin:4px 0 0;font-size:18px;font-weight:bold;color:#ECBE41">${username}</p>
      </div>
      <p style="color:#9ca3af;font-size:13px">We will email you when your request is approved. After approval you can sign in and complete your organization registration.</p>
    </div>
  `;

  const transport = await getSmtpTransport();
  if (!transport) {
    console.log(`[emailService] SMTP not configured. Account signup received for ${to}`);
    return { sent: false, mode: 'log' };
  }
  const from = await getFromAddress();
  await transport.sendMail({ from, to, subject, html });
  return { sent: true, mode: 'smtp' };
}

async function sendAccountAccessApprovedEmail({ to, firstName, username }) {
  const baseUrl = await getAppBaseUrl();
  const loginUrl = `${baseUrl.replace(/\/$/, '')}/`;

  const subject = 'Your TAAIB vCPPS account has been approved';
  const html = `
    <div style="font-family:sans-serif;background:#111827;color:#e5e7eb;padding:32px;border-radius:8px;max-width:600px">
      <h1 style="color:#ECBE41;margin-bottom:4px">Account Approved ✓</h1>
      <p style="color:#9ca3af;margin-top:0">TAAIB vCPPS Platform</p>
      <p>Hello <strong>${firstName || username}</strong>,</p>
      <p>Your sign-up request has been <strong style="color:#4ade80">approved</strong>. You can now sign in with the username and password you chose.</p>
      <div style="background:#1f2937;border:1px solid #374151;border-radius:8px;padding:16px;margin:20px 0">
        <p style="margin:0;color:#9ca3af">Username</p>
        <p style="margin:4px 0 0;font-size:18px;font-weight:bold;color:#ECBE41">${username}</p>
      </div>
      <a href="${loginUrl}" style="display:inline-block;padding:12px 24px;background:#ECBE41;color:#000;text-decoration:none;border-radius:4px;font-weight:bold;margin-top:8px">Click Here to Sign In</a>
      <p style="color:#9ca3af;font-size:13px;margin-top:20px">After your first login you will complete organization registration, email verification, and subscription setup.</p>
    </div>
  `;

  const transport = await getSmtpTransport();
  if (!transport) {
    console.log(`[emailService] SMTP not configured. Account approved for ${to}`);
    return { sent: false, loginUrl, mode: 'log' };
  }
  const from = await getFromAddress();
  await transport.sendMail({ from, to, subject, html });
  return { sent: true, loginUrl, mode: 'smtp' };
}

async function sendPlatformStaffInviteEmail({
  to,
  firstName,
  username,
  roleLabel,
  temporaryPassword,
  invitedBy,
}) {
  const baseUrl = await getAppBaseUrl();
  const loginUrl = baseUrl.replace(/\/$/, '');

  const passwordBlock = temporaryPassword
    ? `<p style="color:#d1d5db">Temporary password: <code style="background:#1f2937;padding:4px 8px;border-radius:4px;color:#ECBE41">${temporaryPassword}</code></p>
       <p style="color:#9ca3af;font-size:13px">Please change this password after your first login.</p>`
    : `<p style="color:#d1d5db">Use your existing Keycloak password to sign in. A platform role has been added to your account.</p>`;

  const subject = `You've been invited to the TAAIB vCPPS platform team (${roleLabel})`;
  const html = `
    <div style="font-family:sans-serif;background:#111827;color:#e5e7eb;padding:32px;border-radius:8px;max-width:600px">
      <h2 style="color:#ECBE41;margin-top:0">Platform team invitation</h2>
      <p>Hi ${firstName || username},</p>
      <p><strong>${invitedBy}</strong> has invited you to the Tiemac platform team as <strong style="color:#ECBE41">${roleLabel}</strong>.</p>
      <p>Username: <strong>${username}</strong></p>
      ${passwordBlock}
      <p style="margin:24px 0">
        <a href="${loginUrl}" style="padding:10px 20px;background:#ECBE41;color:#000;text-decoration:none;border-radius:4px;font-weight:600">Open TAAIB vCPPS</a>
      </p>
      <p style="color:#9ca3af;font-size:13px">After login, open <strong>/subscription/admin</strong> to access the platform admin portal.</p>
    </div>
  `;

  const transport = await getSmtpTransport();
  if (!transport) {
    console.log(`[emailService] SMTP not configured. Platform invite for ${to}: ${loginUrl} user=${username}`);
    return { sent: false, loginUrl, mode: 'log' };
  }

  const from = await getFromAddress();
  await transport.sendMail({ from, to, subject, html });
  return { sent: true, loginUrl, mode: 'smtp' };
}

module.exports = {
  sendVerificationEmail,
  sendInvitationEmail,
  getAppBaseUrl,
  sendPaymentConfirmationEmail,
  getSmtpTransport,
  getFromAddress,
  sendSignupUnderReviewEmail,
  sendTenantApprovalEmail,
  sendTenantRejectionEmail,
  sendAccountSignupReceivedEmail,
  sendAccountAccessApprovedEmail,
  sendPlatformStaffInviteEmail,
};

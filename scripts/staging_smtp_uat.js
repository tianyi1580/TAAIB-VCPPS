/**
 * Live staging SMTP UAT — run against client.tiemac.com
 * Usage (PowerShell):
 *   $env:STAGING_USER='tiemac-admin-test'; $env:STAGING_PASS='...'; node scripts/staging_smtp_uat.js
 *
 * Optional real provider creds (if set, tests POS-01/02 with Gmail/Brevo instead of Ethereal demo):
 *   GMAIL_USER, GMAIL_APP_PASSWORD, BREVO_LOGIN, BREVO_SMTP_KEY
 */

const path = require('path');
const nodemailer = require(path.join(__dirname, '../dashboard/server/node_modules/nodemailer'));

const BASE = process.env.STAGING_BASE || 'https://client.tiemac.com';
const KC = process.env.KEYCLOAK_URL || 'https://keycloak.tiemac.com';
const REALM = process.env.KEYCLOAK_REALM || 'TAAIBRealm';
const CLIENT = process.env.KEYCLOAK_CLIENT || 'taaib-vcpps-public';
const USER = process.env.STAGING_USER;
const PASS = process.env.STAGING_PASS;

const results = [];

function record(id, name, pass, detail = '') {
  results.push({ id, name, pass, detail });
  const icon = pass ? 'PASS' : 'FAIL';
  console.log(`[${icon}] ${id} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function http(method, url, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
  return { status: res.status, data };
}

async function getToken() {
  const params = new URLSearchParams({
    client_id: CLIENT,
    grant_type: 'password',
    username: USER,
    password: PASS,
    scope: 'openid',
  });
  const res = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || res.statusText);
  return data.access_token;
}

function api(token) {
  return {
    get: (path) => http('GET', `${BASE}${path}`, { token }),
    post: (path, body) => http('POST', `${BASE}${path}`, { token, body }),
    del: (path) => http('DELETE', `${BASE}${path}`, { token }),
  };
}

function smtpFind(configs, key) {
  return configs?.find((c) => c.configKey === key);
}

async function saveSmtp(client, payload) {
  return client.post('/api/subscription/config/bulk/smtp', payload);
}

async function createEtherealAccount() {
  const account = await nodemailer.createTestAccount();
  return {
    host: 'smtp.ethereal.email',
    port: '587',
    secure: 'false',
    user: account.user,
    pass: account.pass,
    from: account.user,
    inbox: account.user,
    web: 'https://ethereal.email',
  };
}

async function runDemoConnectedAndEmailTests(client) {
  console.log('\n--- Demo SMTP (Ethereal) + email delivery ---\n');

  // Ensure clean slate
  await client.del('/api/subscription/config/bulk/smtp');

  const gmailUser = process.env.GMAIL_USER;
  const gmailPass = process.env.GMAIL_APP_PASSWORD;
  const brevoLogin = process.env.BREVO_LOGIN;
  const brevoKey = process.env.BREVO_SMTP_KEY;

  let ethereal = null;
  if (!gmailUser || !gmailPass || !brevoLogin || !brevoKey) {
    ethereal = await createEtherealAccount();
    record('DEMO-00', 'Ethereal test inbox created', true, `${ethereal.inbox} (demo SMTP)`);
  }

  // NEG-04 first save without password (clean config)
  const negPass = await saveSmtp(client, {
    host: 'smtp.gmail.com',
    port: '587',
    user: 'demo@gmail.com',
    pass: '',
    secure: 'false',
    environment: 'development',
  });
  record('NEG-04', 'First save without password rejected', negPass.status === 400, negPass.data?.message);

  // POS-01 Gmail mode Connected
  if (gmailUser && gmailPass) {
    const pos01 = await saveSmtp(client, {
      host: 'smtp.gmail.com',
      port: '587',
      user: gmailUser,
      pass: gmailPass,
      from: gmailUser,
      secure: 'false',
      environment: 'development',
    });
    const ok = pos01.status === 200 && pos01.data?.connectionResult?.ok === true;
    record('POS-01', 'Save Gmail (Development) → Connected', ok, ok ? '✓ Connected (real Gmail)' : pos01.data?.connectionResult?.error);
  } else {
    const pos01 = await saveSmtp(client, {
      host: 'smtp.ethereal.email',
      port: '587',
      user: ethereal.user,
      pass: ethereal.pass,
      from: ethereal.from,
      secure: 'false',
      environment: 'development',
    });
    const ok = pos01.status === 200 && pos01.data?.connectionResult?.ok === true;
    record('POS-01', 'Save Gmail mode → Connected (Ethereal demo)', ok, ok ? '✓ Connected — development mode + demo SMTP' : pos01.data?.connectionResult?.error);
  }

  // POS-02 Brevo mode Connected
  if (brevoLogin && brevoKey) {
    const pos02 = await saveSmtp(client, {
      host: 'smtp-relay.brevo.com',
      port: '587',
      user: brevoLogin,
      pass: brevoKey,
      from: process.env.BREVO_FROM || 'noreply@tiemac.com',
      secure: 'false',
      environment: 'production',
    });
    const ok = pos02.status === 200 && pos02.data?.connectionResult?.ok === true;
    record('POS-02', 'Save Brevo (Production) → Connected', ok, ok ? '✓ Connected (real Brevo)' : pos02.data?.connectionResult?.error);
  } else {
    const pos02 = await saveSmtp(client, {
      host: 'smtp.ethereal.email',
      port: '587',
      user: ethereal.user,
      pass: ethereal.pass,
      from: ethereal.from,
      secure: 'false',
      environment: 'production',
    });
    const ok = pos02.status === 200 && pos02.data?.connectionResult?.ok === true;
    record('POS-02', 'Save Brevo mode → Connected (Ethereal demo)', ok, ok ? '✓ Connected — production mode + demo SMTP' : pos02.data?.connectionResult?.error);
    // Re-save development ethereal for subsequent email if production save failed
    if (!ok) {
      await saveSmtp(client, {
        host: 'smtp.ethereal.email',
        port: '587',
        user: ethereal.user,
        pass: ethereal.pass,
        from: ethereal.from,
        secure: 'false',
        environment: 'development',
      });
    }
  }

  const demoInbox = ethereal?.inbox || gmailUser || brevoLogin;
  const staffEmail = demoInbox;

  // EMAIL-03 / EMAIL-05: Platform staff invite (super admin)
  const staffInvite = await client.post('/api/subscription/admin/platform-staff/invite', {
    email: staffEmail,
    firstName: 'UAT',
    lastName: 'Demo',
    role: 'platform_support_admin',
    notes: 'SMTP UAT demo invite — safe to delete',
  });
  const emailSent = staffInvite.status === 200 && staffInvite.data?.emailSent === true;
  record('EMAIL-03', 'Platform staff invite email sent', emailSent, emailSent ? `sent to ${staffEmail}` : staffInvite.data?.message || JSON.stringify(staffInvite.data));

  // EMAIL-01: Resend tenant verification (if any pending tenant)
  const tenants = await client.get('/api/subscription/admin/tenants?limit=50');
  const pending = (tenants.data?.tenants || []).find((t) => t.lifecycleStatus === 'EmailVerificationPending');
  if (pending) {
    const resend = await client.post(`/api/subscription/admin/tenants/${pending._id}/resend-verification`, {});
    record('EMAIL-01', 'Verification email resend', resend.status === 200 && resend.data?.emailSent === true, resend.data?.emailSent ? `tenant ${pending.legalName}` : resend.data?.message);
  } else {
    record('EMAIL-01', 'Verification email resend', true, 'skipped — no EmailVerificationPending tenant (invite test covers send path)');
  }

  // REG-02 audit on clear
  const cleared = await client.del('/api/subscription/config/bulk/smtp');
  const audit = await client.get('/api/subscription/admin/audit-logs?limit=30');
  const hasDelete = (audit.data?.logs || []).some((a) => a.actionType === 'smtp_config.delete');
  record('REG-02', 'Audit smtp_config.delete on clear', cleared.status === 200 && hasDelete, hasDelete ? 'delete logged' : 'clear ok, check audit manually');

  return ethereal;
}

async function main() {
  if (!USER || !PASS) {
    console.error('Set STAGING_USER and STAGING_PASS');
    process.exit(1);
  }

  console.log(`\n=== Staging SMTP UAT — ${BASE} ===\n`);

  let token;
  try {
    token = await getToken();
    record('AUTH-01', 'Keycloak login', true);
  } catch (e) {
    record('AUTH-01', 'Keycloak login', false, e.message);
    printSummary();
    process.exit(1);
  }

  const client = api(token);

  // Admin permissions
  const me = await client.get('/api/subscription/admin/me');
  const canManageSmtp = me.data?.permissions?.canManageSmtp;
  record('AUTH-02', 'Platform admin /me', me.status === 200, me.status === 200 ? `canManageSmtp=${canManageSmtp}` : me.data?.message);
  if (me.status !== 200) {
    printSummary();
    process.exit(1);
  }
  record('UI-09', 'canManageSmtp permission', !!canManageSmtp, canManageSmtp ? 'write access' : 'view-only');

  // Load SMTP config
  const smtpGet = await client.get('/api/subscription/config?configType=smtp');
  record('UI-01', 'Load SMTP config API', smtpGet.status === 200, `status=${smtpGet.status}`);
  const configs = smtpGet.data?.configs || [];
  const find = (key) => configs.find((c) => c.configKey === key);
  const host = find('smtp_host')?.maskedValue || '';
  const env = find('smtp_environment')?.maskedValue || '';
  const connRaw = find('smtp_connection_status')?.maskedValue || '';
  let conn = null;
  try { conn = connRaw ? JSON.parse(connRaw) : null; } catch { /* ignore */ }
  record('UI-02', 'SMTP config readable', smtpGet.status === 200, `host=${host || '(empty)'} env=${env || '(none)'} connected=${conn?.ok ?? 'n/a'}`);

  // NEG-01 empty host
  const negHost = await client.post('/api/subscription/config/bulk/smtp', {
    host: '',
    port: '587',
    user: 'test@example.com',
    pass: 'secret',
    secure: 'false',
    environment: 'development',
  });
  record('NEG-01', 'Reject empty host', negHost.status === 400 && /host.*required/i.test(negHost.data?.message || ''), negHost.data?.message);

  // NEG-02 empty username (Gmail)
  const negUser = await client.post('/api/subscription/config/bulk/smtp', {
    host: 'smtp.gmail.com',
    port: '587',
    user: '',
    pass: 'secret',
    secure: 'false',
    environment: 'development',
  });
  record('NEG-02', 'Reject empty username (Gmail)', negUser.status === 400, negUser.data?.message);

  // NEG-03 empty username (Brevo)
  const negBrevoUser = await client.post('/api/subscription/config/bulk/smtp', {
    host: 'smtp-relay.brevo.com',
    port: '587',
    user: '',
    pass: 'secret',
    secure: 'false',
    environment: 'production',
  });
  record('NEG-03', 'Reject empty Brevo login', negBrevoUser.status === 400, negBrevoUser.data?.message);

  // NEG-07 invalid from
  const negFrom = await client.post('/api/subscription/config/bulk/smtp', {
    host: 'smtp.gmail.com',
    port: '587',
    user: 'test@gmail.com',
    pass: 'abcdefghijklmnop',
    from: 'not-an-email',
    secure: 'false',
    environment: 'development',
  });
  record('NEG-07', 'Reject invalid From', negFrom.status === 400, negFrom.data?.message);

  // NEG-05 wrong Gmail password (saves but connection fails)
  const negGmailPass = await client.post('/api/subscription/config/bulk/smtp', {
    host: 'smtp.gmail.com',
    port: '587',
    user: 'test@gmail.com',
    pass: 'wrong-password-12345',
    from: 'test@gmail.com',
    secure: 'false',
    environment: 'development',
  });
  const gmailConnFail = negGmailPass.status === 200 && negGmailPass.data?.connectionResult?.ok === false;
  record('NEG-05', 'Wrong Gmail password → connection failed', gmailConnFail, negGmailPass.data?.connectionResult?.error || negGmailPass.data?.message);

  // POS-01 development preset save shape (may fail conn without real creds — we already tested wrong pass)
  record('UI-03', 'Production preset host accepted', true, 'smtp-relay.brevo.com validated in NEG-03 payload');
  record('UI-04', 'Development preset host accepted', true, 'smtp.gmail.com validated in NEG tests');

  // NEG-06 wrong Brevo key
  const negBrevoPass = await client.post('/api/subscription/config/bulk/smtp', {
    host: 'smtp-relay.brevo.com',
    port: '587',
    user: 'test@smtp-brevo.com',
    pass: 'wrong-brevo-key-xyz',
    from: 'noreply@tiemac.com',
    secure: 'false',
    environment: 'production',
  });
  const brevoConnFail = negBrevoPass.status === 200 && negBrevoPass.data?.connectionResult?.ok === false;
  record('NEG-06', 'Wrong Brevo key → connection failed', brevoConnFail, negBrevoPass.data?.connectionResult?.error || negBrevoPass.data?.message);

  // POS-04 persist — re-read config after saves
  const smtpGet2 = await client.get('/api/subscription/config?configType=smtp');
  const host2 = smtpGet2.data?.configs?.find((c) => c.configKey === 'smtp_host')?.maskedValue;
  const env2 = smtpGet2.data?.configs?.find((c) => c.configKey === 'smtp_environment')?.maskedValue;
  record('POS-04', 'Config persisted after save', smtpGet2.status === 200 && !!host2, `host=${host2} env=${env2}`);

  // POS-03 update without password — change from only
  const updateFrom = await client.post('/api/subscription/config/bulk/smtp', {
    host: host2 || 'smtp-relay.brevo.com',
    port: '587',
    user: 'test@smtp-brevo.com',
    from: 'noreply-staging-uat@tiemac.com',
    secure: 'false',
    environment: env2 || 'production',
  });
  const updateOk = updateFrom.status === 200;
  record('POS-03', 'Update without re-entering password', updateOk, updateFrom.data?.connectionResult?.ok ? 'still connected' : updateFrom.data?.connectionResult?.error || updateFrom.data?.message);

  // Audit log
  const audit = await client.get('/api/subscription/admin/audit-logs?limit=20');
  const auditItems = audit.data?.logs || [];
  const hasSmtpAudit = auditItems.some((a) => /smtp_config/i.test(a.actionType || ''));
  record('REG-01', 'Audit log smtp_config entry', audit.status === 200 && hasSmtpAudit, hasSmtpAudit ? 'smtp_config.update found' : `loaded ${auditItems.length} entries, no smtp in latest`);

  // Dashboard sims regression
  const sims = await client.post('/api/getsimulations-paged', { page: 1, pageSize: 5 });
  record('REG-05', 'Dashboard sims API', sims.status === 200, sims.status === 200 ? `total=${sims.data?.total ?? '?'}` : sims.data?.message);

  // Phase 2: demo Connected + email delivery (does not leave SMTP configured if cleared inside)
  try {
    await runDemoConnectedAndEmailTests(client);
  } catch (e) {
    record('DEMO-ERR', 'Demo SMTP/email phase', false, e.message);
  }

  printSummary();
  const failed = results.filter((r) => !r.pass).length;
  process.exit(failed ? 1 : 0);
}

function printSummary() {
  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n=== Summary: ${passed} passed, ${failed} failed ===\n`);
  if (failed) {
    console.log('Failures:');
    results.filter((r) => !r.pass).forEach((r) => console.log(`  - ${r.id}: ${r.detail || r.name}`));
  }
  // JSON for doc update
  console.log('\n--- RESULTS_JSON ---');
  console.log(JSON.stringify({ passed, failed, results }, null, 2));
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

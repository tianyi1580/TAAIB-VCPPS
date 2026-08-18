const express = require('express');
const crypto = require('crypto');
const tenantService = require('../services/tenantService');
const { registrationRateLimit, getIp } = require('../middleware/rateLimit');
const { assessRisk } = require('../services/riskService');
const { requireAuth } = require('../middleware/subscriptionAuth');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const TenantInvitation = require('../models/TenantInvitation');

const router = express.Router();

// POST /api/subscription/public/account-signup
router.post('/account-signup', registrationRateLimit, async (req, res) => {
  try {
    const accountSignupService = require('../services/accountSignupService');
    const request = await accountSignupService.createSignupRequest(req.body);
    const reopened = !!request._reopened;
    res.json({
      status: true,
      requestId: request._id,
      lifecycleStatus: request.status,
      reopened,
      message: reopened
        ? 'Your previous sign-up request was reopened. You will receive an email when an administrator reviews it again.'
        : 'Sign-up request submitted. You will receive an email when an administrator reviews your request.',
    });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/public/register
router.post('/register', registrationRateLimit, async (req, res) => {
  try {
    const { verifyTurnstileToken } = require('../services/captchaService');
    const captcha = await verifyTurnstileToken(req.body.turnstileToken, getIp(req));
    if (!captcha.ok) {
      return res.status(400).json({ status: false, message: 'CAPTCHA verification failed', reason: captcha.reason });
    }
    if (req.body.exportControlConfirmed !== true) {
      return res.status(400).json({ status: false, message: 'Export control confirmation is required' });
    }
    const { fraudFlag, riskNotes } = assessRisk(req.body);
    req.body._fraudFlag = fraudFlag;
    req.body._riskNotes = riskNotes;
    req.body.acceptedTermsIp = getIp(req);
    const result = await tenantService.registerTenant(req.body);
    res.json({
      status: true,
      tenantId: result.tenant._id,
      lifecycleStatus: result.tenant.lifecycleStatus,
      emailSent: result.emailResult?.sent === true,
      verificationLink: result.emailResult?.sent === false ? result.emailResult?.verifyUrl : undefined,
      fraudFlag,
      riskNotes,
    });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

router.get('/runtime-config', async (req, res) => {
  try {
    const { getTurnstileSiteKey } = require('../services/captchaService');
    const turnstileSiteKey = await getTurnstileSiteKey();
    res.json({
      status: true,
      turnstileSiteKey,
      turnstileEnabled: Boolean(turnstileSiteKey),
    });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/public/registration-draft — server-side Save Draft
router.post('/registration-draft', registrationRateLimit, async (req, res) => {
  try {
    const tenant = await tenantService.saveRegistrationDraft(req.body);
    res.json({
      status: true,
      tenantId: tenant._id,
      lifecycleStatus: tenant.lifecycleStatus,
      message: 'Draft saved on server',
    });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// GET /api/subscription/public/verify-email?token=
router.get('/verify-email', async (req, res) => {
  try {
    const tenant = await tenantService.verifyEmail(req.query.token);
    res.json({ status: true, tenantId: tenant._id, lifecycleStatus: tenant.lifecycleStatus });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

// GET /api/subscription/public/plans
router.get('/plans', async (req, res) => {
  try {
    const SubscriptionPlan = require('../models/SubscriptionPlan');
    const plans = await SubscriptionPlan.find({ isActivePlan: true, isPublicPlan: true }).sort({ sortOrder: 1 });
    res.json({ status: true, plans });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// GET /api/subscription/public/invitation?token= - get invitation details before accepting
router.get('/invitation', async (req, res) => {
  try {
    const { token } = req.query;
    const inv = await TenantInvitation.findOne({ token, status: 'Invited' });
    if (!inv) return res.status(404).json({ status: false, message: 'Invitation not found or already used' });
    if (new Date() > inv.expiresAt) {
      inv.status = 'Expired';
      await inv.save();
      return res.status(400).json({ status: false, message: 'Invitation has expired' });
    }
    const SubscriptionTenant = require('../models/SubscriptionTenant');
    const tenant = await SubscriptionTenant.findById(inv.tenantId).select('displayName legalName country');
    res.json({ status: true, invitation: { invitedEmail: inv.invitedEmail, invitedRole: inv.invitedRole, invitedBy: inv.invitedBy, expiresAt: inv.expiresAt, tenant } });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/public/accept-invitation
router.post('/accept-invitation', requireAuth, async (req, res) => {
  try {
    const { token } = req.body;
    const inv = await TenantInvitation.findOne({ token, status: 'Invited' });
    if (!inv) return res.status(404).json({ status: false, message: 'Invitation not found or already used' });
    if (new Date() > inv.expiresAt) {
      inv.status = 'Expired';
      await inv.save();
      return res.status(400).json({ status: false, message: 'Invitation has expired' });
    }

    const callerEmail = String(req.auth.email || '').toLowerCase();
    if (!callerEmail || callerEmail !== String(inv.invitedEmail).toLowerCase()) {
      return res.status(403).json({
        status: false,
        message: 'Signed-in email must match the invitation email',
      });
    }

    const SubscriptionTenant = require('../models/SubscriptionTenant');
    const SubscriptionPlan = require('../models/SubscriptionPlan');
    const tenant = await SubscriptionTenant.findById(inv.tenantId);
    if (!tenant) return res.status(404).json({ status: false, message: 'Tenant not found' });
    if (tenant.lifecycleStatus !== 'Active') {
      return res.status(400).json({
        status: false,
        message: 'Cannot accept invitation until the tenant subscription is active',
      });
    }

    inv.status = 'Accepted';
    inv.acceptedAt = new Date();
    inv.keycloakUserLinked = !!req.auth.userId;
    await inv.save();

    await SubscriptionTenantUser.findOneAndUpdate(
      { tenantId: inv.tenantId, userEmail: inv.invitedEmail },
      {
        tenantId: inv.tenantId,
        companyId: tenant.companyId,
        userEmail: inv.invitedEmail,
        keycloakUserId: req.auth.userId,
        role: inv.invitedRole,
        status: inv.requiresTenantApproval === false ? 'Active' : 'PendingTenantApproval',
        firstName: req.auth.decoded?.given_name || inv.firstName,
        lastName: req.auth.decoded?.family_name || inv.lastName,
        phone: inv.phone,
        phoneCountryCode: inv.phoneCountryCode,
        country: inv.country,
        timezone: inv.timezone,
        mfaRequired: !!inv.mfaRequired,
        invitationId: inv._id,
        activatedAt: inv.requiresTenantApproval === false ? new Date() : undefined,
      },
      { upsert: true, new: true }
    );

    const tenantUser = await SubscriptionTenantUser.findOne({ tenantId: inv.tenantId, userEmail: inv.invitedEmail }).select('_id status');
    if (tenantUser?.status === 'Active') {
      try {
        const { syncTenantUserGrafanaAccessNonBlocking } = require('../services/grafanaService');
        syncTenantUserGrafanaAccessNonBlocking({
          tenantId: inv.tenantId,
          userId: String(tenantUser._id),
          reason: 'invitation_accepted',
        });
      } catch (err) {
        console.warn('[accept-invitation] Grafana sync failed (non-blocking):', err.message);
      }
    }

    // Assign plan Keycloak realm role so invitee gets the same entitlement level
    if (req.auth.userId && tenant.approvedPlanId) {
      try {
        const plan = await SubscriptionPlan.findById(tenant.approvedPlanId);
        if (plan?.keycloakRoleName) {
          const { getKeycloakAdminToken, assignRealmRole, setRequiredActions } = require('../services/keycloakAdminService');
          const adminToken = await getKeycloakAdminToken();
          await assignRealmRole(req.auth.userId, plan.keycloakRoleName, adminToken);
          if (inv.mfaRequired) {
            await setRequiredActions(req.auth.userId, ['CONFIGURE_TOTP'], adminToken);
          }
        }
      } catch (err) {
        console.warn('[accept-invitation] KC role/MFA assign failed (non-blocking):', err.message);
      }
    }

    const { writeAudit } = require('../services/auditService');
    await writeAudit({
      tenantId: inv.tenantId,
      actorEmail: inv.invitedEmail,
      actorRole: inv.invitedRole,
      actionType: 'tenant_user.invitation_accepted',
      targetEntityType: 'tenant_invitation',
      targetEntityId: String(inv._id),
      summary: `Invitation accepted by ${inv.invitedEmail}`,
    });

    res.json({ status: true, message: 'Invitation accepted', tenantId: inv.tenantId });
  } catch (err) {
    res.status(400).json({ status: false, message: err.message });
  }
});

module.exports = router;

const express = require('express');
const tenantService = require('../services/tenantService');
const { registrationRateLimit, getIp } = require('../middleware/rateLimit');
const { assessRisk } = require('../services/riskService');
const TenantInvitation = require('../models/TenantInvitation');
const { acceptInvitation } = require('../services/invitationService');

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
      companyId: result.tenant.companyId,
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

// GET /api/subscription/public/platform-content/navigation
router.get('/platform-content/navigation', async (req, res) => {
  try {
    const platformContentService = require('../services/platformContentService');
    const navigation = await platformContentService.getPublicNavigation();
    res.json({ status: true, ...navigation });
  } catch (err) {
    res.status(err.status || 500).json({ status: false, message: err.message });
  }
});

// GET /api/subscription/public/platform-content/pages/:slug
router.get('/platform-content/pages/:slug', async (req, res) => {
  try {
    const platformContentService = require('../services/platformContentService');
    const result = await platformContentService.getPublishedPage(req.params.slug);
    if (!result) {
      return res.status(404).json({ status: false, error: 'NOT_FOUND', message: 'Content page not found.' });
    }
    return res.json({ status: true, ...result });
  } catch (err) {
    return res.status(err.status || 500).json({ status: false, message: err.message });
  }
});

// GET /api/subscription/public/platform-content/industry-explorer
router.get('/platform-content/industry-explorer', async (req, res) => {
  try {
    const platformContentService = require('../services/platformContentService');
    const result = await platformContentService.getPublishedIndustryExplorer();
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ status: false, message: err.message });
  }
});

// GET /api/subscription/public/landing-home
router.get('/landing-home', async (req, res) => {
  try {
    const landingHomeService = require('../services/landingHomeService');
    const result = await landingHomeService.getPublishedHome();
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ status: false, message: err.message });
  }
});

// GET /api/subscription/public/industry-templates — active Industry Explorer starters for the dropdown
router.get('/industry-templates', async (req, res) => {
  try {
    const industryExplorerService = require('../services/industryExplorerService');
    const catalog = await industryExplorerService.getDropdownCatalog();
    res.json({ status: true, ...catalog });
  } catch (err) {
    res.status(err.statusCode || 500).json({ status: false, message: err.message });
  }
});

// Lookup: is this loaded simulation the source of a marked Industry Starter?
// Public boolean only — Node-RED PLC Logic uses it after Load (no new Mongo field).
router.get('/industry-templates/source', async (req, res) => {
  try {
    const industryTemplateService = require('../services/industryTemplateService');
    const smid = String(req.query.simulationSMID || req.query.simulationId || '').trim();
    const doc = await industryTemplateService.findTemplateBySourceSimulationSMID(smid);
    res.json({
      status: true,
      isIndustryStarterSource: !!doc,
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({
      status: false,
      isIndustryStarterSource: false,
      message: err.message,
    });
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
    res.json({ status: true, invitation: { invitedEmail: inv.invitedEmail, invitedRole: inv.invitedRole, invitedBy: inv.invitedBy, expiresAt: inv.expiresAt, firstName: inv.firstName, lastName: inv.lastName, tenant } });
  } catch (err) {
    res.status(500).json({ status: false, message: err.message });
  }
});

// POST /api/subscription/public/accept-invitation
// Public: invited people have no password yet. They set one here and we create the Keycloak login.
router.post('/accept-invitation', async (req, res) => {
  try {
    const result = await acceptInvitation({
      token: req.body.token,
      password: req.body.password,
      confirmPassword: req.body.confirmPassword,
      firstName: req.body.firstName,
      lastName: req.body.lastName,
    });
    res.json({ status: true, ...result });
  } catch (err) {
    res.status(err.statusCode || 400).json({ status: false, message: err.message });
  }
});

module.exports = router;

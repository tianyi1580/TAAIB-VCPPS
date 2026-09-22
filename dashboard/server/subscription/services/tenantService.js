const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Companies = require('../../models/Companies');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const TenantSubscription = require('../models/TenantSubscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const ApprovalReview = require('../models/ApprovalReview');
const TenantInvitation = require('../models/TenantInvitation');
const TenantAccessRequest = require('../models/TenantAccessRequest');
const { TENANT_LIFECYCLE, TENANT_ROLES, REVIEW_ACTIONS, PAYMENT_ACTIVATION_POLICIES } = require('../config');
const { writeAudit } = require('./auditService');
const { resolvePostApprovalOutcome, applyTrialSubscription } = require('./billingPolicyService');
const { getAppBaseUrl } = require('./emailService');
const { sendVerificationEmail, sendSignupUnderReviewEmail, sendTenantApprovalEmail, sendTenantRejectionEmail } = require('./emailService');

function currentPeriodKey(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

const TENANT_ASSET_DIR = path.join(__dirname, '../../../uploads/tenant-assets');
const EDITABLE_TENANT_USER_ROLES = [
  TENANT_ROLES.TENANT_BILLING_CONTACT,
  TENANT_ROLES.SIMULATION_ADMIN,
  TENANT_ROLES.SIMULATION_USER,
  TENANT_ROLES.SMART_MANUFACTURING_USER,
  TENANT_ROLES.INTELLIGENCE_LAYER_USER,
  TENANT_ROLES.DATA_UPLOAD_USER,
  TENANT_ROLES.DASHBOARD_VIEWER,
  TENANT_ROLES.READ_ONLY_USER,
];

function ensureTenantAssetDir() {
  if (!fs.existsSync(TENANT_ASSET_DIR)) {
    fs.mkdirSync(TENANT_ASSET_DIR, { recursive: true });
  }
}

function saveBinaryAsset(file, prefix) {
  if (!file) return null;
  ensureTenantAssetDir();
  const safeName = `${prefix}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}_${String(file.originalname || 'asset').replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const fullPath = path.join(TENANT_ASSET_DIR, safeName);
  fs.writeFileSync(fullPath, file.buffer);
  return {
    storageReference: `tenant-assets/${safeName}`,
    fileName: file.originalname || safeName,
  };
}

async function registerTenant(fields) {
  const {
    legalName, displayName, tenantType, industrySector, country,
    addressLine1, addressLine2, city, state, postalCode,
    primaryContactFirstName, primaryContactLastName,
    primaryContactEmail: primaryContactEmailRaw,
    primaryContactPhone, primaryContactPhoneCountryCode, primaryContactJobTitle,
    primaryContactDepartment, primaryContactCountry, primaryContactTimezone,
    keycloakUserId, requestedPlanCode, intendedUseCase, expectedUserCount,
    expectedSimulationsPerMonth, needsHistoricalDataUpload, needsPhysicalMachineConnectivity,
    needsPrivateCloud, needsOip3d, needsBasyxAccess, needsMongodbAccess, needsInfluxdbAccess,
    notesToAdmin, acceptedTermsAt, acceptedTermsVersion, acceptedTermsIp,
    acceptedPrivacyAt, dataProcessingConsentAt, authorizedRepresentativeConfirmed,
    paymentResponsibilityConfirmed, manualApprovalAcknowledged, communicationConsent,
    website, manufacturingSegment, businessRegistrationNumber,
    employeeCount, annualRevenueRange, primaryOperatingLocation,
    billingAddressSameAsBusiness, billingAddress,
    primaryContactPreferredLanguage, primaryContactPreferredCurrency,
    exportControlConfirmed,
    taxId,
    isPublicSignup,
    industryTemplateId,
    industryAreaOfInterest,
    industryExplorerRole,
  } = fields;

  const primaryContactEmail = String(primaryContactEmailRaw || '').trim().toLowerCase();
  const submitterEmail = String(fields.submittedByEmail || '').trim().toLowerCase();

  const existing = await SubscriptionTenant.findOne({ primaryContactEmail });
  if (existing && ![TENANT_LIFECYCLE.DRAFT, TENANT_LIFECYCLE.REJECTED].includes(existing.lifecycleStatus)) {
    throw new Error('A registration for this email is already in progress');
  }

  // Never reuse another tenant's Companies row (two orgs named "Testing" used to share one id).
  let company = existing?.companyId ? await Companies.findById(existing.companyId) : null;
  if (!company) {
    company = new Companies({ company_name: displayName });
    await company.save();
  }

  const token = crypto.randomBytes(32).toString('hex');
  const tokenExpiry = new Date(Date.now() + 48 * 60 * 60 * 1000);

  const fraudFlag = fields._fraudFlag || 'none';

  const tenantData = {
    companyId: company._id,
    legalName, displayName, tenantType, industrySector, country,
    addressLine1, addressLine2, city, state, postalCode,
    website, manufacturingSegment, businessRegistrationNumber, employeeCount,
    annualRevenueRange, primaryOperatingLocation,
    taxId,
    billingAddressSameAsBusiness: billingAddressSameAsBusiness !== false,
    billingAddress: billingAddress || {},
    primaryContactFirstName, primaryContactLastName, primaryContactEmail,
    primaryContactPhone, primaryContactPhoneCountryCode, primaryContactJobTitle,
    primaryContactDepartment, primaryContactCountry, primaryContactTimezone,
    primaryContactPreferredLanguage: primaryContactPreferredLanguage || 'en',
    primaryContactPreferredCurrency: primaryContactPreferredCurrency || 'USD',
    keycloakUserId, requestedPlanCode, intendedUseCase, expectedUserCount,
    expectedSimulationsPerMonth,
    needsHistoricalDataUpload: !!needsHistoricalDataUpload,
    needsPhysicalMachineConnectivity: needsPhysicalMachineConnectivity || 'none',
    needsPrivateCloud: !!needsPrivateCloud,
    needsOip3d: !!needsOip3d,
    needsBasyxAccess: !!needsBasyxAccess,
    needsMongodbAccess: !!needsMongodbAccess,
    needsInfluxdbAccess: !!needsInfluxdbAccess,
    notesToAdmin,
    acceptedTermsAt, acceptedTermsVersion, acceptedTermsIp,
    acceptedPrivacyAt, dataProcessingConsentAt,
    authorizedRepresentativeConfirmed: !!authorizedRepresentativeConfirmed,
    paymentResponsibilityConfirmed: !!paymentResponsibilityConfirmed,
    manualApprovalAcknowledged: !!manualApprovalAcknowledged,
    communicationConsent: !!communicationConsent,
    exportControlConfirmed: !!exportControlConfirmed,
    fraudFlag,
    registrationSource: isPublicSignup ? 'public_signup' : 'authenticated',
    lifecycleStatus: TENANT_LIFECYCLE.EMAIL_VERIFICATION_PENDING,
    emailVerificationToken: token,
    emailVerificationExpiresAt: tokenExpiry,
    submittedAt: new Date(),
  };

  if (industryTemplateId) {
    const { getActiveTemplateByTemplateId } = require('./industryTemplateService');
    const template = await getActiveTemplateByTemplateId(industryTemplateId);
    tenantData.industryTemplateId = template.templateId;
    tenantData.industryAreaOfInterest = industryAreaOfInterest || '';
    tenantData.industryExplorerRole = industryExplorerRole || '';
    tenantData.industryProvisioningStatus = 'selected';
  }

  let tenant;
  if (existing) {
    Object.assign(existing, tenantData);
    tenant = await existing.save();
  } else {
    tenant = await SubscriptionTenant.create(tenantData);
  }

  await SubscriptionTenantUser.findOneAndUpdate(
    { tenantId: tenant._id, userEmail: primaryContactEmail },
    {
      tenantId: tenant._id,
      companyId: company._id,
      userEmail: primaryContactEmail,
      keycloakUserId: keycloakUserId || undefined,
      firstName: primaryContactFirstName,
      lastName: primaryContactLastName,
      jobTitle: primaryContactJobTitle,
      department: primaryContactDepartment,
      phone: primaryContactPhone,
      phoneCountryCode: primaryContactPhoneCountryCode,
      country: primaryContactCountry,
      timezone: primaryContactTimezone,
      role: TENANT_ROLES.SIMULATION_USER, // tenant_admin granted only after approve + provision
      status: keycloakUserId ? 'Invited' : 'PendingRegistration',
      isPrimaryContact: true,
      mfaRequired: true,
    },
    { upsert: true, new: true }
  );

  // Authenticated registration: the logged-in user must remain a member even if they
  // entered a different primary-contact email on the form.
  if (submitterEmail && submitterEmail !== primaryContactEmail) {
    await SubscriptionTenantUser.findOneAndUpdate(
      { tenantId: tenant._id, userEmail: submitterEmail },
      {
        tenantId: tenant._id,
        companyId: company._id,
        userEmail: submitterEmail,
        keycloakUserId: keycloakUserId || undefined,
        firstName: primaryContactFirstName,
        lastName: primaryContactLastName,
        role: TENANT_ROLES.SIMULATION_USER,
        status: keycloakUserId ? 'Invited' : 'PendingRegistration',
        isPrimaryContact: false,
        mfaRequired: true,
      },
      { upsert: true, new: true }
    );
  }

  await TenantSubscription.findOneAndUpdate(
    { tenantId: tenant._id },
    { tenantId: tenant._id, subscriptionStatus: 'pending', paymentStatus: 'none' },
    { upsert: true, new: true }
  );

  let emailResult = { sent: false };
  try {
    emailResult = await sendVerificationEmail({ to: primaryContactEmail, legalName, token });
  } catch (err) {
    console.error('[tenantService] verification email error:', err.message);
  }

  return { tenant, verificationToken: token, emailResult };
}

async function verifyEmail(token) {
  const tenant = await SubscriptionTenant.findOne({
    emailVerificationToken: token,
    emailVerificationExpiresAt: { $gt: new Date() },
  });
  if (!tenant) throw new Error('Invalid or expired verification token');
  tenant.emailVerifiedAt = new Date();
  tenant.lifecycleStatus = TENANT_LIFECYCLE.UNDER_REVIEW;
  tenant.emailVerificationToken = undefined;
  await tenant.save();

  try {
    await sendSignupUnderReviewEmail({
      to: tenant.primaryContactEmail,
      legalName: tenant.legalName,
      displayName: tenant.displayName,
    });
  } catch (err) {
    console.error('[tenantService] under-review email error:', err.message);
  }

  return tenant;
}

async function resendVerificationEmail(tenantId) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  if (tenant.lifecycleStatus !== TENANT_LIFECYCLE.EMAIL_VERIFICATION_PENDING) {
    throw new Error('Tenant is not awaiting email verification');
  }
  const token = crypto.randomBytes(32).toString('hex');
  tenant.emailVerificationToken = token;
  tenant.emailVerificationExpiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
  await tenant.save();
  return sendVerificationEmail({ to: tenant.primaryContactEmail, legalName: tenant.legalName, token });
}

async function listTenants({ status, page = 1, limit = 20 }) {
  const query = status ? { lifecycleStatus: status } : {};
  const skip = (page - 1) * limit;
  const [tenants, total] = await Promise.all([
    SubscriptionTenant.find(query).sort({ updatedAt: -1 }).skip(skip).limit(limit),
    SubscriptionTenant.countDocuments(query),
  ]);
  return { tenants, total, page, pages: Math.ceil(total / limit) };
}

async function getTenantById(tenantId) {
  const tenant = await SubscriptionTenant.findById(tenantId).populate('approvedPlanId');
  if (!tenant) throw new Error('Tenant not found');
  const subscription = await TenantSubscription.findOne({ tenantId }).populate('planId');
  const tenantUsers = await SubscriptionTenantUser.find({ tenantId });
  const featureProvisioning = await require('../models/TenantFeatureProvisioning').find({ tenantId }).sort({ featureKey: 1 });
  const { getSummary } = require('./consultationHoursService');
  const consultationHours = await getSummary(tenantId);
  return { tenant, subscription, tenantUsers, featureProvisioning, consultationHours };
}

async function reviewTenant({ tenantId, action, performedBy, performedByRole, notes, planId, riskFlag }) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');

  const previousStatus = tenant.lifecycleStatus;
  let newStatus = previousStatus;
  let approvedPlan = null;
  let approvalOutcome = null;

  switch (action) {
    case REVIEW_ACTIONS.APPROVE:
    case REVIEW_ACTIONS.APPROVE_BYPASS:
      if (planId) {
        approvedPlan = await SubscriptionPlan.findById(planId);
        tenant.approvedPlanId = planId;
      } else if (tenant.approvedPlanId) {
        approvedPlan = await SubscriptionPlan.findById(tenant.approvedPlanId);
      }
      tenant.approvedAt = new Date();
      tenant.approvedBy = performedBy;
      {
        const policyOverride = action === REVIEW_ACTIONS.APPROVE_BYPASS
          ? PAYMENT_ACTIVATION_POLICIES.PAYMENT_BYPASS
          : undefined;
        approvalOutcome = await resolvePostApprovalOutcome(approvedPlan, policyOverride);
      }
      if (approvalOutcome.provisionImmediately) {
        newStatus = TENANT_LIFECYCLE.PROVISIONING;
      } else if (approvalOutcome.autoStartCheckout) {
        newStatus = TENANT_LIFECYCLE.PAYMENT_PENDING;
      } else if (approvalOutcome.requiresCheckout) {
        newStatus = TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT;
      } else {
        newStatus = TENANT_LIFECYCLE.PROVISIONING;
      }
      break;

    case REVIEW_ACTIONS.REJECT:
      newStatus = TENANT_LIFECYCLE.REJECTED;
      tenant.rejectedAt = new Date();
      tenant.rejectionReason = notes;
      break;

    case REVIEW_ACTIONS.REQUEST_INFO:
      newStatus = TENANT_LIFECYCLE.MORE_INFO_REQUIRED;
      tenant.moreInfoRequestedAt = new Date();
      tenant.moreInfoNotes = notes;
      break;

    case REVIEW_ACTIONS.ASSIGN_PLAN:
      if (!planId) throw new Error('planId required for assign_plan');
      tenant.approvedPlanId = planId;
      break;

    default:
      throw new Error(`Unknown review action: ${action}`);
  }

  if (riskFlag) tenant.fraudFlag = riskFlag;
  tenant.lifecycleStatus = newStatus;
  if (notes) tenant.approvalNotes = notes;
  await tenant.save();

  // Auto-suspend Active tenants when admin sets high/manual_review fraud (not during explicit approve)
  const approveActions = [REVIEW_ACTIONS.APPROVE, REVIEW_ACTIONS.APPROVE_BYPASS];
  if (
    ['high', 'manual_review'].includes(tenant.fraudFlag)
    && previousStatus === TENANT_LIFECYCLE.ACTIVE
    && !approveActions.includes(action)
  ) {
    await suspendTenant(
      tenantId,
      `Auto-suspended due to fraud risk flag: ${tenant.fraudFlag}`,
      performedBy
    );
    tenant.lifecycleStatus = TENANT_LIFECYCLE.SUSPENDED;
  }

  await ApprovalReview.create({
    tenantId,
    action,
    performedBy,
    performedByRole,
    requestedPlanId: tenant.approvedPlanId,
    approvedPlanId: planId || null,
    previousStatus,
    newStatus,
    approvalNotes: notes,
    rejectionReason: action === REVIEW_ACTIONS.REJECT ? notes : undefined,
    additionalInfoRequested: action === REVIEW_ACTIONS.REQUEST_INFO ? notes : undefined,
    riskFlag: riskFlag || 'none',
  });

  await writeAudit({
    tenantId,
    actorEmail: performedBy,
    actorRole: performedByRole,
    actionType: `tenant.${action}`,
    targetEntityType: 'subscription_tenant',
    targetEntityId: tenantId,
    summary: `Tenant ${action}: ${previousStatus} → ${newStatus}`,
    details: {
      previousStatus,
      newStatus,
      planId,
      notes,
      paymentBypass: action === REVIEW_ACTIONS.APPROVE_BYPASS,
    },
  });

  // Keep BaSyx governance submodel aligned with review outcomes
  if ([
    TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT,
    TENANT_LIFECYCLE.REJECTED,
    TENANT_LIFECYCLE.MORE_INFO_REQUIRED,
    TENANT_LIFECYCLE.PROVISIONING,
  ].includes(newStatus)) {
    try {
      const { syncSubscriptionGovernanceSubmodel } = require('./basyxSyncService');
      await syncSubscriptionGovernanceSubmodel(tenantId);
    } catch (err) {
      console.warn('[tenantService] BaSyx sync after review failed (non-blocking):', err.message);
    }
  }

  const isApproveAction = action === REVIEW_ACTIONS.APPROVE || action === REVIEW_ACTIONS.APPROVE_BYPASS;

  if (newStatus === TENANT_LIFECYCLE.PROVISIONING) {
    const { provisionTenant } = require('./provisioningService');
    await provisionTenant(tenantId, performedBy);
    if (approvalOutcome?.trialEndsAt) {
      await applyTrialSubscription({
        tenantId,
        planId: tenant.approvedPlanId,
        trialEndsAt: approvalOutcome.trialEndsAt,
        billingInterval: approvalOutcome.billingInterval,
      });
    }
    try {
      const refreshed = await SubscriptionTenant.findById(tenantId).populate('approvedPlanId');
      await sendTenantApprovalEmail({
        to: refreshed.primaryContactEmail,
        legalName: refreshed.legalName,
        displayName: refreshed.displayName,
        planName: refreshed.approvedPlanId?.planDisplayName || refreshed.requestedPlanCode || 'Your plan',
        requiresPayment: false,
      });
    } catch (err) {
      console.error('[tenantService] approval email error:', err.message);
    }
  } else if (isApproveAction && approvalOutcome?.autoStartCheckout) {
    try {
      const paymentService = require('./paymentService');
      const baseUrl = (await getAppBaseUrl()).replace(/\/$/, '');
      await paymentService.createCheckoutSession({
        tenantId,
        planId: tenant.approvedPlanId,
        successUrl: `${baseUrl}/subscription/dashboard?payment=success`,
        cancelUrl: `${baseUrl}/subscription/dashboard?payment=cancel`,
        actorEmail: performedBy,
        billingInterval: approvalOutcome.billingInterval,
      });
      const plan = approvedPlan || await SubscriptionPlan.findById(tenant.approvedPlanId);
      await sendTenantApprovalEmail({
        to: tenant.primaryContactEmail,
        legalName: tenant.legalName,
        displayName: tenant.displayName,
        planName: plan?.planDisplayName || tenant.requestedPlanCode || 'Your plan',
        requiresPayment: true,
      });
    } catch (err) {
      console.error('[tenantService] auto-checkout error:', err.message);
      tenant.lifecycleStatus = TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT;
      await tenant.save();
    }
  } else if (isApproveAction && newStatus === TENANT_LIFECYCLE.APPROVED_PENDING_PAYMENT) {
    try {
      const plan = approvedPlan || await SubscriptionPlan.findById(tenant.approvedPlanId);
      await sendTenantApprovalEmail({
        to: tenant.primaryContactEmail,
        legalName: tenant.legalName,
        displayName: tenant.displayName,
        planName: plan?.planDisplayName || tenant.requestedPlanCode || 'Your plan',
        requiresPayment: true,
      });
    } catch (err) {
      console.error('[tenantService] approval email error:', err.message);
    }
  } else if (action === REVIEW_ACTIONS.REJECT) {
    try {
      await sendTenantRejectionEmail({
        to: tenant.primaryContactEmail,
        legalName: tenant.legalName,
        notes,
      });
    } catch (err) {
      console.error('[tenantService] rejection email error:', err.message);
    }
  }

  return tenant;
}

async function getTenantContext(companyId, userEmail, { tenantId, roles } = {}) {
  const emailLc = String(userEmail || '').trim().toLowerCase();
  const emailRaw = userEmail || '';

  let tenant = tenantId ? await SubscriptionTenant.findById(tenantId) : null;

  // Among tenants sharing a Companies row, pick the one this user belongs to.
  if (!tenant && companyId) {
    const candidates = await SubscriptionTenant.find({ companyId }).sort({ updatedAt: -1 });
    if (candidates.length === 1) {
      tenant = candidates[0];
    } else if (candidates.length > 1 && emailLc) {
      tenant = candidates.find((c) => String(c.primaryContactEmail || '').toLowerCase() === emailLc) || null;
      if (!tenant) {
        const membership = await SubscriptionTenantUser.findOne({
          tenantId: { $in: candidates.map((c) => c._id) },
          userEmail: { $in: [emailLc, emailRaw] },
        }).sort({ updatedAt: -1 });
        if (membership) {
          tenant = candidates.find((c) => String(c._id) === String(membership.tenantId)) || null;
        }
      }
    }
  }

  // Fallback: companyId from localStorage may differ from subscription tenant companyId
  // (legacy verifyuser creates company by email domain; registration creates by display name)
  if (!tenant && emailLc) {
    const userRecord = await SubscriptionTenantUser.findOne({
      userEmail: { $in: [emailLc, emailRaw] },
    }).sort({ updatedAt: -1 });
    if (userRecord) {
      tenant = await SubscriptionTenant.findById(userRecord.tenantId);
    }
  }

  if (!tenant && emailLc) {
    tenant = await SubscriptionTenant.findOne({
      primaryContactEmail: { $in: [emailLc, emailRaw] },
    }).sort({ updatedAt: -1 });
  }

  if (!tenant) return null;

  const tenantUser = await SubscriptionTenantUser.findOne({
    tenantId: tenant._id,
    userEmail: { $in: [emailLc, emailRaw] },
  });
  const subscription = await TenantSubscription.findOne({ tenantId: tenant._id });
  const approvedPlan = tenant.approvedPlanId ? await SubscriptionPlan.findById(tenant.approvedPlanId) : null;
  const currentPlan = tenant.pendingUpgradeFromPlanId
    ? await SubscriptionPlan.findById(tenant.pendingUpgradeFromPlanId)
    : null;
  const upgradePaymentPending = Boolean(
    tenant.pendingUpgradeFromPlanId
    && ['ApprovedPendingPayment', 'PaymentPending'].includes(tenant.lifecycleStatus)
  );
  const entitlementPlanId = upgradePaymentPending && tenant.pendingUpgradeFromPlanId
    ? tenant.pendingUpgradeFromPlanId
    : tenant.approvedPlanId;
  const PlanEntitlement = require('../models/PlanEntitlement');
  const entitlements = entitlementPlanId ? await PlanEntitlement.find({ planId: entitlementPlanId }) : [];
  const featureProvisioning = await require('../models/TenantFeatureProvisioning').find({ tenantId: tenant._id }).sort({ featureKey: 1 });
  const { refreshTenantUsageSnapshot } = require('./entitlementService');
  const { getTenantPermissions } = require('./tenantPermissions');
  const limitPlan = upgradePaymentPending && currentPlan ? currentPlan : approvedPlan;
    const usage = await refreshTenantUsageSnapshot(tenant, limitPlan);
  const permissions = tenantUser?.role ? getTenantPermissions(tenantUser.role) : null;
  const { buildSummaryForTenant } = require('./consultationHoursService');
  const consultationHours = await buildSummaryForTenant(tenant, limitPlan);
  return {
    tenant,
    tenantUser,
    subscription,
    plan: approvedPlan,
    currentPlan,
    upgradePaymentPending,
    entitlements,
    featureProvisioning,
    usage,
    permissions,
    consultationHours,
    industryExplorer: {
      templateId: tenant.industryTemplateId || null,
      provisioningStatus: tenant.industryProvisioningStatus || 'not_selected',
    },
    ...require('./industryTemplateService').resolveIsTiemac({ tenant, email: userEmail, roles }),
  };
}

async function suspendTenant(tenantId, reason, performedBy) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  const previousStatus = tenant.lifecycleStatus;
  tenant.lifecycleStatus = TENANT_LIFECYCLE.SUSPENDED;
  await tenant.save();
  const sub = await TenantSubscription.findOne({ tenantId });
  if (sub) { sub.suspendedAt = new Date(); sub.subscriptionStatus = 'suspended'; await sub.save(); }
  await writeAudit({ tenantId, actorEmail: performedBy, actionType: 'tenant.suspend', targetEntityType: 'subscription_tenant', targetEntityId: tenantId, summary: reason, details: { previousStatus, reason } });
  try {
    const { suspendTenantGrafanaAccess } = require('./grafanaService');
    await suspendTenantGrafanaAccess(tenant, performedBy);
  } catch (err) {
    console.warn('[tenantService] Grafana suspend failed (non-blocking):', err.message);
  }
  try {
    const { setTenantFeatureSystemsStatus } = require('./featureProvisioningService');
    await setTenantFeatureSystemsStatus(tenant, 'suspended', performedBy, reason || 'tenant_suspended');
  } catch (err) {
    console.warn('[tenantService] Feature-system suspend failed (non-blocking):', err.message);
  }
  try {
    const { syncSubscriptionGovernanceSubmodel } = require('./basyxSyncService');
    await syncSubscriptionGovernanceSubmodel(tenantId);
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after suspend failed (non-blocking):', err.message);
  }
  return tenant;
}

async function reactivateTenant(tenantId, performedBy) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  tenant.lifecycleStatus = TENANT_LIFECYCLE.ACTIVE;
  await tenant.save();
  try {
    const plan = tenant.approvedPlanId ? await SubscriptionPlan.findById(tenant.approvedPlanId) : null;
    const { provisionTenantFeatureSystems } = require('./featureProvisioningService');
    await provisionTenantFeatureSystems(tenant, plan, performedBy);
  } catch (err) {
    console.warn('[tenantService] Feature-system reactivate provisioning failed (non-blocking):', err.message);
  }
  await writeAudit({ tenantId, actorEmail: performedBy, actionType: 'tenant.reactivate', targetEntityType: 'subscription_tenant', targetEntityId: tenantId, summary: 'Tenant reactivated' });
  try {
    const { syncSubscriptionGovernanceSubmodel } = require('./basyxSyncService');
    await syncSubscriptionGovernanceSubmodel(tenantId);
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after reactivate failed (non-blocking):', err.message);
  }
  return tenant;
}

async function cancelTenant(tenantId, reason, performedBy) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  tenant.lifecycleStatus = TENANT_LIFECYCLE.CANCELLED;
  await tenant.save();
  try {
    const { setTenantFeatureSystemsStatus } = require('./featureProvisioningService');
    await setTenantFeatureSystemsStatus(tenant, 'suspended', performedBy, reason || 'tenant_cancelled');
  } catch (err) {
    console.warn('[tenantService] Feature-system cancel suspend failed (non-blocking):', err.message);
  }

  await TenantSubscription.findOneAndUpdate(
    { tenantId },
    { subscriptionStatus: 'cancelled', cancelledAt: new Date() },
    { upsert: true }
  );

  await writeAudit({
    tenantId,
    actorEmail: performedBy,
    actionType: 'tenant.cancelled',
    targetEntityType: 'subscription_tenant',
    targetEntityId: String(tenantId),
    summary: reason || 'Tenant cancelled',
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, 'tenant.cancelled');
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after cancel failed (non-blocking):', err.message);
  }

  return tenant;
}

async function expireTenant(tenantId, reason, performedBy) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  tenant.lifecycleStatus = TENANT_LIFECYCLE.EXPIRED;
  await tenant.save();
  try {
    const { setTenantFeatureSystemsStatus } = require('./featureProvisioningService');
    await setTenantFeatureSystemsStatus(tenant, 'suspended', performedBy, reason || 'tenant_expired');
  } catch (err) {
    console.warn('[tenantService] Feature-system expiry suspend failed (non-blocking):', err.message);
  }

  await TenantSubscription.findOneAndUpdate(
    { tenantId },
    { subscriptionStatus: 'expired' },
    { upsert: true }
  );

  await writeAudit({
    tenantId,
    actorEmail: performedBy,
    actionType: 'tenant.expired',
    targetEntityType: 'subscription_tenant',
    targetEntityId: String(tenantId),
    summary: reason || 'Tenant expired',
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, 'tenant.expired');
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after expiry failed (non-blocking):', err.message);
  }

  return tenant;
}

/**
 * Remove tenant leftovers outside the subscription tables:
 * Grafana org, Influx database, Timescale schema, and the simulations Node-RED runs.
 * Node-RED itself is one shared runtime, so the canvas is not deleted.
 * Soft-fails: a down external system must not block the Mongo/Keycloak delete.
 */
async function purgeTenantExternalData(tenant) {
  const tenantId = tenant._id;
  const companyId = tenant.companyId ? String(tenant.companyId) : null;
  const warnings = [];
  const { deleteTenantGrafanaOrg, deleteTenantInfluxDatabase } = require('./grafanaService');
  const { dropTenantTimescale } = require('./timescaleTenantService');
  const { deleteSimulation } = require('../../services/simulationDeleteService');
  const { deletePayloadFromGridFS } = require('../../lib/simulationPayloadStore');
  const SimulationHistory = require('../../models/SimulationHistory');
  const Vcpps = require('../../models/Vcpps');
  const mongoose = require('mongoose');
  const GrafanaTenantProvisioning = require('../models/GrafanaTenantProvisioning');
  const GrafanaProvisioningOutbox = require('../models/GrafanaProvisioningOutbox');
  const TenantFeatureProvisioning = require('../models/TenantFeatureProvisioning');
  const TenantDocument = require('../models/TenantDocument');
  const ConsultationHourEntry = require('../models/ConsultationHourEntry');
  const SubscriptionAccessExemption = require('../models/SubscriptionAccessExemption');

  const grafana = await deleteTenantGrafanaOrg(tenantId);
  const timescale = await dropTenantTimescale(tenantId);
  const influx = await deleteTenantInfluxDatabase(tenantId);
  for (const part of [grafana, timescale, influx]) {
    if (part?.error) warnings.push(part.error);
  }

  let simulationsRemoved = 0;
  if (companyId) {
    const sims = await SimulationHistory.find({ companyID: companyId }).lean();
    for (const sim of sims) {
      if (sim.isDraft || !sim.simulationSMID) {
        await deletePayloadFromGridFS(sim.payloadFileId);
        await SimulationHistory.deleteOne({ _id: sim._id });
        simulationsRemoved += 1;
        continue;
      }
      try {
        await deleteSimulation({
          simulationSMID: sim.simulationSMID,
          userID: sim.userID,
          companyID: companyId,
        });
        simulationsRemoved += 1;
      } catch (err) {
        if (err.code !== 'INTELLIGENCE_LAYER_LINKED') {
          warnings.push(`simulation ${sim.simulationSMID}: ${err.message}`);
          continue;
        }
        try {
          const children = await Vcpps.find({ 'payload.simulationSMID': sim.simulationSMID })
            .select('payload.vcppsId')
            .lean();
          const vcppsIds = children.map((doc) => doc?.payload?.vcppsId).filter(Boolean);
          if (vcppsIds.length && mongoose.connection?.client) {
            const dbName = process.env.INTELLIGENCE_MONGO_DB || 'taaib';
            const colName = process.env.INTELLIGENCE_MONGO_COLLECTION || 'modeling_context_sessions';
            await mongoose.connection.client.db(dbName).collection(colName).deleteMany({ vcpps: { $in: vcppsIds } });
          }
          await deleteSimulation({
            simulationSMID: sim.simulationSMID,
            userID: sim.userID,
            companyID: companyId,
          });
          simulationsRemoved += 1;
        } catch (retryErr) {
          warnings.push(`simulation ${sim.simulationSMID}: ${retryErr.message}`);
        }
      }
    }
    await Vcpps.deleteMany({
      $or: [
        { 'payload.companyId': companyId },
        { 'payload.companyID': companyId },
      ],
    });
  }

  await Promise.all([
    GrafanaTenantProvisioning.deleteMany({ tenantId }),
    GrafanaProvisioningOutbox.deleteMany({ tenantId }),
    TenantFeatureProvisioning.deleteMany({ tenantId }),
    TenantDocument.deleteMany({ tenantId }),
    TenantAccessRequest.deleteMany({ tenantId }),
    ConsultationHourEntry.deleteMany({ tenantId }),
    companyId
      ? SubscriptionAccessExemption.deleteMany({ companyId })
      : Promise.resolve(),
  ]);

  let companyRemoved = false;
  if (companyId) {
    const others = await SubscriptionTenant.countDocuments({
      companyId: tenant.companyId,
      _id: { $ne: tenantId },
    });
    if (!others) {
      const removed = await Companies.deleteOne({ _id: tenant.companyId });
      companyRemoved = (removed.deletedCount || 0) > 0;
    }
  }

  return { grafana, timescale, influx, simulationsRemoved, companyRemoved, warnings };
}

async function deleteTenant(tenantId, actorEmail) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');

  const displayName = tenant.displayName || tenant.legalName;
  let external = { warnings: [] };
  try {
    external = await purgeTenantExternalData(tenant);
  } catch (err) {
    console.warn('[tenantService] external purge failed (continuing delete):', err.message);
    external = { warnings: [err.message] };
  }
  const tenantUsers = await SubscriptionTenantUser.find({ tenantId });

  // Remove Keycloak logins so TAAIBRealm Users list stays consistent with app data
  const { getKeycloakAdminToken, deleteKeycloakUser } = require('./keycloakAdminService');
  const Users = require('../../models/Users');
  const adminToken = await getKeycloakAdminToken();
  const keycloakCleanup = [];

  const identities = [
    {
      userId: tenant.keycloakUserId,
      email: tenant.primaryContactEmail,
      username: undefined,
    },
    ...tenantUsers.map((u) => ({
      userId: u.keycloakUserId,
      email: u.userEmail,
      username: undefined,
    })),
  ];

  const seen = new Set();
  for (const identity of identities) {
    const key = identity.userId || String(identity.email || '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    keycloakCleanup.push(await deleteKeycloakUser(identity, adminToken));
  }

  const emails = [
    tenant.primaryContactEmail,
    ...tenantUsers.map((u) => u.userEmail),
  ].filter(Boolean).map((e) => String(e).toLowerCase());

  if (emails.length) {
    await Users.deleteMany({ user_email: { $in: emails } });
  }

  // Also clear any leftover account-signup rows for this contact
  const AccountSignupRequest = require('../models/AccountSignupRequest');
  await AccountSignupRequest.deleteMany({
    email: { $in: emails },
  });

  // Remove all related records
  await Promise.all([
    SubscriptionTenantUser.deleteMany({ tenantId }),
    TenantSubscription.deleteMany({ tenantId }),
    ApprovalReview.deleteMany({ tenantId }),
    require('../models/TenantInvitation').deleteMany({ tenantId }),
    require('../models/TenantUpgradeRequest').deleteMany({ tenantId }),
    require('../models/UsageCounter').deleteMany({ tenantId }),
    require('../models/BillingEvent').deleteMany({ tenantId }),
  ]);

  await SubscriptionTenant.findByIdAndDelete(tenantId);

  await writeAudit({
    actorEmail,
    actionType: 'tenant.deleted',
    targetEntityType: 'subscription_tenant',
    targetEntityId: String(tenantId),
    summary: `Hard deleted tenant: ${displayName} (${tenantId}) including Keycloak, Grafana, Node-RED simulations, and telemetry`,
    details: { keycloakCleanup, emailsCleared: emails, external },
  });

  return { deleted: true, tenantId, displayName, keycloakCleanup };
}

async function saveRegistrationDraft(fields) {
  const email = String(fields.primaryContactEmail || '').trim().toLowerCase();
  if (!email) throw new Error('primaryContactEmail is required to save a draft');

  const existing = await SubscriptionTenant.findOne({ primaryContactEmail: email });
  if (existing && ![TENANT_LIFECYCLE.DRAFT, TENANT_LIFECYCLE.REJECTED].includes(existing.lifecycleStatus)) {
    throw new Error('A registration for this email is already in progress — cannot overwrite as draft');
  }

  let company = null;
  if (fields.displayName) {
    company = await Companies.findOne({ company_name: fields.displayName });
    if (!company) {
      company = await Companies.create({ company_name: fields.displayName });
    }
  }

  const draftData = {
    legalName: fields.legalName || 'Draft Organization',
    displayName: fields.displayName || 'Draft',
    tenantType: fields.tenantType || 'other',
    industrySector: fields.industrySector || 'TBD',
    country: fields.country || 'TBD',
    addressLine1: fields.addressLine1 || 'TBD',
    city: fields.city || 'TBD',
    primaryContactFirstName: fields.primaryContactFirstName || 'Draft',
    primaryContactLastName: fields.primaryContactLastName || 'User',
    primaryContactEmail: email,
    primaryContactPhone: fields.primaryContactPhone,
    primaryContactPhoneCountryCode: fields.primaryContactPhoneCountryCode,
    primaryContactJobTitle: fields.primaryContactJobTitle,
    primaryContactDepartment: fields.primaryContactDepartment,
    primaryContactCountry: fields.primaryContactCountry,
    primaryContactTimezone: fields.primaryContactTimezone,
    primaryContactPreferredLanguage: fields.primaryContactPreferredLanguage || 'en',
    primaryContactPreferredCurrency: fields.primaryContactPreferredCurrency || 'USD',
    keycloakUserId: fields.keycloakUserId,
    requestedPlanCode: fields.requestedPlanCode,
    intendedUseCase: fields.intendedUseCase,
    website: fields.website,
    manufacturingSegment: fields.manufacturingSegment,
    businessRegistrationNumber: fields.businessRegistrationNumber,
    taxId: fields.taxId,
    employeeCount: fields.employeeCount,
    annualRevenueRange: fields.annualRevenueRange,
    addressLine2: fields.addressLine2,
    state: fields.state,
    postalCode: fields.postalCode,
    needsHistoricalDataUpload: !!fields.needsHistoricalDataUpload,
    needsPhysicalMachineConnectivity: fields.needsPhysicalMachineConnectivity || 'none',
    needsPrivateCloud: !!fields.needsPrivateCloud,
    needsOip3d: !!fields.needsOip3d,
    needsBasyxAccess: !!fields.needsBasyxAccess,
    needsMongodbAccess: !!fields.needsMongodbAccess,
    needsInfluxdbAccess: !!fields.needsInfluxdbAccess,
    notesToAdmin: fields.notesToAdmin,
    exportControlConfirmed: !!fields.exportControlConfirmed,
    companyId: company?._id,
    lifecycleStatus: TENANT_LIFECYCLE.DRAFT,
    industryTemplateId: fields.industryTemplateId || '',
    industryAreaOfInterest: fields.industryAreaOfInterest || '',
    industryExplorerRole: fields.industryExplorerRole || '',
    industryProvisioningStatus: fields.industryTemplateId ? 'selected' : 'not_selected',
  };

  let tenant;
  if (existing) {
    Object.assign(existing, draftData);
    tenant = await existing.save();
  } else {
    tenant = await SubscriptionTenant.create(draftData);
  }
  return tenant;
}

async function updateTenantUserStatus({ tenantId, userId, status, performedBy }) {
  const { USER_LIFECYCLE } = require('../config');
  const allowed = [
    USER_LIFECYCLE.ACTIVE,
    USER_LIFECYCLE.SUSPENDED,
    USER_LIFECYCLE.DEACTIVATED,
    USER_LIFECYCLE.LOCKED,
    USER_LIFECYCLE.PENDING_TENANT_APPROVAL,
  ];
  if (!allowed.includes(status)) throw new Error(`Invalid status. Allowed: ${allowed.join(', ')}`);

  const user = await SubscriptionTenantUser.findOne({ _id: userId, tenantId });
  if (!user) throw new Error('Tenant user not found');
  if (user.isPrimaryContact && status === USER_LIFECYCLE.DEACTIVATED) {
    throw new Error('Cannot deactivate the primary tenant contact');
  }

  const previous = user.status;
  user.status = status;
  if (status === USER_LIFECYCLE.DEACTIVATED) {
    user.deactivatedAt = new Date();
  }
  if (status === USER_LIFECYCLE.ACTIVE) {
    user.activatedAt = new Date();
    user.deactivatedAt = undefined;
  }
  await user.save();

  try {
    const { syncTenantUserGrafanaAccessNonBlocking } = require('./grafanaService');
    syncTenantUserGrafanaAccessNonBlocking({
      tenantId,
      userId: String(user._id),
      reason: `status_${status}`,
    });
  } catch (err) {
    console.warn('[tenantService] Grafana sync after status change failed (non-blocking):', err.message);
  }

  await writeAudit({
    tenantId,
    actorEmail: performedBy,
    actionType: 'tenant_user.status_changed',
    targetEntityType: 'subscription_tenant_user',
    targetEntityId: String(user._id),
    summary: `User ${user.userEmail} status ${previous} → ${status}`,
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, 'tenant_user.status_changed');
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after user status change failed:', err.message);
  }
  return user;
}

async function changeTenantUserRole({ tenantId, userId, role, performedBy }) {
  if (!EDITABLE_TENANT_USER_ROLES.includes(role)) {
    throw new Error(`Invalid tenant user role: ${role}`);
  }

  const user = await SubscriptionTenantUser.findOne({ _id: userId, tenantId });
  if (!user) throw new Error('Tenant user not found');
  if (user.isPrimaryContact && role !== TENANT_ROLES.TENANT_BILLING_CONTACT && role !== TENANT_ROLES.SIMULATION_USER) {
    throw new Error('Primary contact role cannot be changed to that role');
  }

  const previousRole = user.role;
  user.role = role;
  await user.save();

  try {
    const { syncTenantUserGrafanaAccessNonBlocking } = require('./grafanaService');
    syncTenantUserGrafanaAccessNonBlocking({
      tenantId,
      userId: String(user._id),
      reason: 'role_changed',
    });
  } catch (err) {
    console.warn('[tenantService] Grafana sync after role change failed (non-blocking):', err.message);
  }

  await writeAudit({
    tenantId,
    actorEmail: performedBy,
    actionType: 'tenant_user.role_changed',
    targetEntityType: 'subscription_tenant_user',
    targetEntityId: String(user._id),
    summary: `User ${user.userEmail} role ${previousRole} → ${role}`,
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, 'tenant_user.role_changed');
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after role change failed:', err.message);
  }

  return user;
}

async function resendTenantInvitation({ tenantId, userId, performedBy }) {
  const user = await SubscriptionTenantUser.findOne({ _id: userId, tenantId });
  if (!user) throw new Error('Tenant user not found');
  if (user.status !== 'Invited') {
    throw new Error('This person has already accepted the invitation. A new invitation will not be sent.');
  }

  const invitation = await TenantInvitation.findOne({
    tenantId,
    invitedEmail: user.userEmail,
    status: 'Invited',
  }).sort({ createdAt: -1 });

  if (!invitation) {
    throw new Error('No active invitation found for this user');
  }

  invitation.token = crypto.randomBytes(24).toString('hex');
  invitation.sentAt = new Date();
  invitation.expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await invitation.save();

  const tenant = await SubscriptionTenant.findById(tenantId);
  const { sendInvitationEmail } = require('./emailService');
  const emailResult = await sendInvitationEmail({
    to: invitation.invitedEmail,
    invitedBy: performedBy,
    tenantName: tenant?.displayName || tenant?.legalName || 'your tenant',
    role: invitation.invitedRole,
    token: invitation.token,
  });

  await writeAudit({
    tenantId,
    actorEmail: performedBy,
    actionType: 'tenant_user.invitation_resent',
    targetEntityType: 'tenant_invitation',
    targetEntityId: String(invitation._id),
    summary: `Resent invitation to ${invitation.invitedEmail}`,
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, 'tenant_user.invitation_resent');
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after invitation resend failed:', err.message);
  }

  return { invitation, emailResult };
}

async function updateTenantUserProfile({ tenantId, userEmail, performedBy, fields }) {
  const user = await SubscriptionTenantUser.findOne({ tenantId, userEmail });
  if (!user) throw new Error('Tenant user not found');

  const allowedFields = [
    'firstName',
    'lastName',
    'phone',
    'phoneCountryCode',
    'timezone',
    'preferredLanguage',
    'country',
    'jobTitle',
    'department',
    'mfaRequired',
  ];

  for (const key of allowedFields) {
    if (fields[key] !== undefined) user[key] = fields[key];
  }
  await user.save();

  if (user.keycloakUserId && fields.mfaRequired === true) {
    try {
      const { getKeycloakAdminToken, setRequiredActions } = require('./keycloakAdminService');
      const token = await getKeycloakAdminToken();
      await setRequiredActions(user.keycloakUserId, ['CONFIGURE_TOTP'], token);
    } catch (err) {
      console.warn('[tenantService] user profile MFA sync failed:', err.message);
    }
  }

  await writeAudit({
    tenantId,
    actorEmail: performedBy,
    actionType: 'tenant_user.profile_updated',
    targetEntityType: 'subscription_tenant_user',
    targetEntityId: String(user._id),
    summary: `Updated tenant user profile for ${user.userEmail}`,
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, 'tenant_user.profile_updated');
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after user profile update failed:', err.message);
  }

  return user;
}

async function listTenantAccessRequests(tenantId) {
  return TenantAccessRequest.find({ tenantId }).sort({ createdAt: -1 });
}

async function createTenantAccessRequest({ tenantId, userEmail, requestedRole, requestReason }) {
  if (!EDITABLE_TENANT_USER_ROLES.includes(requestedRole)) {
    throw new Error(`Invalid requested role: ${requestedRole}`);
  }

  const user = await SubscriptionTenantUser.findOne({ tenantId, userEmail });
  if (!user) throw new Error('Tenant user not found');
  if (user.role === requestedRole) throw new Error('You already have this role');

  const existingPending = await TenantAccessRequest.findOne({
    tenantId,
    requestedByUserId: user._id,
    requestedRole,
    status: 'pending',
  });
  if (existingPending) throw new Error('A pending access request already exists for this role');

  const request = await TenantAccessRequest.create({
    tenantId,
    requestedByUserId: user._id,
    requestedByEmail: user.userEmail,
    currentRole: user.role,
    requestedRole,
    requestReason,
  });

  await writeAudit({
    tenantId,
    actorEmail: user.userEmail,
    actionType: 'tenant_user.access_request_created',
    targetEntityType: 'tenant_access_request',
    targetEntityId: String(request._id),
    summary: `Access request submitted for ${requestedRole}`,
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, 'tenant_user.access_request_created');
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after access request create failed:', err.message);
  }

  return request;
}

async function reviewTenantAccessRequest({ tenantId, requestId, decision, reviewedBy, reviewNotes }) {
  const request = await TenantAccessRequest.findOne({ _id: requestId, tenantId });
  if (!request) throw new Error('Access request not found');
  if (request.status !== 'pending') throw new Error('Access request is no longer pending');

  if (!['approved', 'rejected'].includes(decision)) {
    throw new Error('Decision must be approved or rejected');
  }

  request.status = decision;
  request.reviewedBy = reviewedBy;
  request.reviewedAt = new Date();
  request.reviewNotes = reviewNotes;
  await request.save();

  if (decision === 'approved') {
    const user = await SubscriptionTenantUser.findById(request.requestedByUserId);
    if (user) {
      await changeTenantUserRole({
        tenantId,
        userId: String(user._id),
        role: request.requestedRole,
        performedBy: reviewedBy,
      });
    }
  }

  await writeAudit({
    tenantId,
    actorEmail: reviewedBy,
    actionType: `tenant_user.access_request_${decision}`,
    targetEntityType: 'tenant_access_request',
    targetEntityId: String(request._id),
    summary: `Access request ${decision} for ${request.requestedByEmail}`,
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, `tenant_user.access_request_${decision}`);
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after access request review failed:', err.message);
  }

  return request;
}

async function updateTenantProfile({ tenantId, fields, performedBy }) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');

  const allowedFields = [
    'legalName',
    'displayName',
    'website',
    'country',
    'addressLine1',
    'addressLine2',
    'city',
    'state',
    'postalCode',
    'businessRegistrationNumber',
    'taxId',
    'primaryOperatingLocation',
  ];

  for (const key of allowedFields) {
    if (fields[key] !== undefined) tenant[key] = fields[key];
  }
  await tenant.save();

  await writeAudit({
    tenantId,
    actorEmail: performedBy,
    actionType: 'tenant.profile_updated',
    targetEntityType: 'subscription_tenant',
    targetEntityId: String(tenant._id),
    summary: `Updated tenant profile for ${tenant.displayName}`,
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, 'tenant.profile_updated');
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after tenant profile update failed:', err.message);
  }

  return tenant;
}

async function uploadTenantLogo({ tenantId, file, performedBy }) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  if (!file) throw new Error('Logo file is required');

  const saved = saveBinaryAsset(file, `tenant_logo_${tenantId}`);
  tenant.companyLogoStorageReference = saved.storageReference;
  tenant.companyLogoFileName = saved.fileName;
  await tenant.save();

  await writeAudit({
    tenantId,
    actorEmail: performedBy,
    actionType: 'tenant.logo_uploaded',
    targetEntityType: 'subscription_tenant',
    targetEntityId: String(tenant._id),
    summary: `Uploaded company logo for ${tenant.displayName}`,
  });
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenantId, 'tenant.logo_uploaded');
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after logo upload failed:', err.message);
  }

  return tenant;
}

module.exports = {
  registerTenant,
  saveRegistrationDraft,
  updateTenantUserStatus,
  changeTenantUserRole,
  resendTenantInvitation,
  updateTenantUserProfile,
  listTenantAccessRequests,
  createTenantAccessRequest,
  reviewTenantAccessRequest,
  updateTenantProfile,
  uploadTenantLogo,
  verifyEmail,
  resendVerificationEmail,
  listTenants,
  getTenantById,
  reviewTenant,
  getTenantContext,
  suspendTenant,
  reactivateTenant,
  cancelTenant,
  expireTenant,
  deleteTenant,
  currentPeriodKey,
};

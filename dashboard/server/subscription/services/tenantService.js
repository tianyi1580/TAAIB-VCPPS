const crypto = require('crypto');
const Companies = require('../../models/Companies');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const TenantSubscription = require('../models/TenantSubscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const ApprovalReview = require('../models/ApprovalReview');
const { TENANT_LIFECYCLE, TENANT_ROLES, REVIEW_ACTIONS, PAYMENT_ACTIVATION_POLICIES } = require('../config');
const { writeAudit } = require('./auditService');
const { resolvePostApprovalOutcome, applyTrialSubscription } = require('./billingPolicyService');
const { getAppBaseUrl } = require('./emailService');
const { sendVerificationEmail, sendSignupUnderReviewEmail, sendTenantApprovalEmail, sendTenantRejectionEmail } = require('./emailService');

function currentPeriodKey(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function registerTenant(fields) {
  const {
    legalName, displayName, tenantType, industrySector, country,
    addressLine1, addressLine2, city, state, postalCode,
    primaryContactFirstName, primaryContactLastName, primaryContactEmail,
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
  } = fields;

  const existing = await SubscriptionTenant.findOne({ primaryContactEmail });
  if (existing && ![TENANT_LIFECYCLE.DRAFT, TENANT_LIFECYCLE.REJECTED].includes(existing.lifecycleStatus)) {
    throw new Error('A registration for this email is already in progress');
  }

  let company = await Companies.findOne({ company_name: displayName });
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
  return { tenant, subscription, tenantUsers };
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

async function getTenantContext(companyId, userEmail) {
  // Primary lookup: by companyId (matches when subscription module created the company)
  let tenant = companyId ? await SubscriptionTenant.findOne({ companyId }) : null;

  // Fallback: companyId from localStorage may differ from subscription tenant companyId
  // (legacy verifyuser creates company by email domain; registration creates by display name)
  // So look up via the user's email in subscription_tenant_users
  if (!tenant && userEmail) {
    const userRecord = await SubscriptionTenantUser.findOne({ userEmail });
    if (userRecord) {
      tenant = await SubscriptionTenant.findById(userRecord.tenantId);
    }
  }

  // Second fallback: look up by primaryContactEmail directly on tenant
  if (!tenant && userEmail) {
    tenant = await SubscriptionTenant.findOne({ primaryContactEmail: userEmail });
  }

  if (!tenant) return null;

  const tenantUser = await SubscriptionTenantUser.findOne({ tenantId: tenant._id, userEmail });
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
  const { refreshTenantUsageSnapshot } = require('./entitlementService');
  const { getTenantPermissions } = require('./tenantPermissions');
  const limitPlan = upgradePaymentPending && currentPlan ? currentPlan : approvedPlan;
  const usage = await refreshTenantUsageSnapshot(tenant, limitPlan);
  const permissions = tenantUser?.role ? getTenantPermissions(tenantUser.role) : null;
  return {
    tenant,
    tenantUser,
    subscription,
    plan: approvedPlan,
    currentPlan,
    upgradePaymentPending,
    entitlements,
    usage,
    permissions,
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
  await writeAudit({ tenantId, actorEmail: performedBy, actionType: 'tenant.reactivate', targetEntityType: 'subscription_tenant', targetEntityId: tenantId, summary: 'Tenant reactivated' });
  try {
    const { syncSubscriptionGovernanceSubmodel } = require('./basyxSyncService');
    await syncSubscriptionGovernanceSubmodel(tenantId);
  } catch (err) {
    console.warn('[tenantService] BaSyx sync after reactivate failed (non-blocking):', err.message);
  }
  return tenant;
}

async function deleteTenant(tenantId, actorEmail) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');

  const displayName = tenant.displayName || tenant.legalName;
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
    summary: `Hard deleted tenant: ${displayName} (${tenantId}) including Keycloak users`,
    details: { keycloakCleanup, emailsCleared: emails },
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
  await writeAudit({
    tenantId,
    actorEmail: performedBy,
    actionType: 'tenant_user.status_changed',
    targetEntityType: 'subscription_tenant_user',
    targetEntityId: String(user._id),
    summary: `User ${user.userEmail} status ${previous} → ${status}`,
  });
  return user;
}

module.exports = {
  registerTenant,
  saveRegistrationDraft,
  updateTenantUserStatus,
  verifyEmail,
  resendVerificationEmail,
  listTenants,
  getTenantById,
  reviewTenant,
  getTenantContext,
  suspendTenant,
  reactivateTenant,
  deleteTenant,
  currentPeriodKey,
};

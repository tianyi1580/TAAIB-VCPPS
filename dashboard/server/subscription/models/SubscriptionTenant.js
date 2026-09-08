const mongoose = require('mongoose');
const { TENANT_LIFECYCLE } = require('../config');

const subscriptionTenantSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Companies', index: true },

    // Organization info
    legalName: { type: String, required: true },
    displayName: { type: String, required: true },
    tenantType: {
      type: String,
      enum: ['manufacturer', 'university', 'research_lab', 'consultant', 'system_integrator', 'government', 'startup', 'enterprise', 'other'],
      required: true,
    },
    industrySector: { type: String, required: true },
    manufacturingSegment: { type: String },
    website: { type: String },
    companyLogoStorageReference: { type: String },
    companyLogoFileName: { type: String },
    country: { type: String, required: true },
    addressLine1: { type: String, required: true },
    addressLine2: { type: String },
    city: { type: String, required: true },
    state: { type: String },
    postalCode: { type: String },
    businessRegistrationNumber: { type: String },
    taxId: { type: String },
    dunsOrLei: { type: String },
    employeeCount: { type: String },
    annualRevenueRange: { type: String },
    primaryOperatingLocation: { type: String },
    billingAddressSameAsBusiness: { type: Boolean, default: true },
    billingAddress: {
      addressLine1: String,
      addressLine2: String,
      city: String,
      state: String,
      postalCode: String,
      country: String,
    },

    // Primary contact
    primaryContactFirstName: { type: String, required: true },
    primaryContactLastName: { type: String, required: true },
    primaryContactEmail: { type: String, required: true, index: true },
    primaryContactPhone: { type: String },
    primaryContactPhoneCountryCode: { type: String },
    primaryContactJobTitle: { type: String },
    primaryContactDepartment: { type: String },
    primaryContactCountry: { type: String },
    primaryContactTimezone: { type: String },
    primaryContactPreferredLanguage: { type: String, default: 'en' },
    primaryContactPreferredCurrency: { type: String, default: 'USD' },
    keycloakUserId: { type: String, index: true },

    // Subscription request
    requestedPlanCode: { type: String },
    intendedUseCase: { type: String },
    /** Tier 1 Industry Explorer — selected golden template (templateId string, not Mongo _id). */
    industryTemplateId: { type: String, default: '' },
    industryAreaOfInterest: { type: String, default: '' },
    industryExplorerRole: { type: String, default: '' },
    industryProvisioningStatus: {
      type: String,
      enum: ['not_selected', 'selected', 'provisioning', 'ready', 'failed'],
      default: 'not_selected',
    },
    provisionedSimulationId: { type: String, default: '' },
    /** Set only by Activate internal tenant — never from public industrySector text. */
    tiemacInternal: { type: Boolean, default: false, index: true },
    manufacturingUseCaseType: { type: String },
    expectedUserCount: { type: Number },
    expectedSimulationsPerMonth: { type: Number },
    needsHistoricalDataUpload: { type: Boolean, default: false },
    needsPhysicalMachineConnectivity: { type: String, enum: ['none', 'one', 'multiple', 'unlimited'], default: 'none' },
    needsPrivateCloud: { type: Boolean, default: false },
    needsOip3d: { type: Boolean, default: false },
    needsBasyxAccess: { type: Boolean, default: false },
    needsMongodbAccess: { type: Boolean, default: false },
    needsInfluxdbAccess: { type: Boolean, default: false },
    requestedStartDate: { type: Date },
    notesToAdmin: { type: String },

    // Compliance
    acceptedTermsAt: { type: Date },
    acceptedTermsVersion: { type: String },
    acceptedTermsIp: { type: String },
    acceptedPrivacyAt: { type: Date },
    dataProcessingConsentAt: { type: Date },
    exportControlConfirmed: { type: Boolean, default: false },
    authorizedRepresentativeConfirmed: { type: Boolean, default: false },
    paymentResponsibilityConfirmed: { type: Boolean, default: false },
    manualApprovalAcknowledged: { type: Boolean, default: false },
    communicationConsent: { type: Boolean, default: false },

    // Lifecycle
    lifecycleStatus: {
      type: String,
      enum: Object.values(TENANT_LIFECYCLE),
      default: TENANT_LIFECYCLE.DRAFT,
      index: true,
    },
    submittedAt: { type: Date },
    emailVerifiedAt: { type: Date },
    emailVerificationToken: { type: String },
    emailVerificationExpiresAt: { type: Date },
    approvedAt: { type: Date },
    approvedPlanId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
    /** Previous plan while an upgrade awaits Stripe checkout (keeps entitlements on old plan). */
    pendingUpgradeFromPlanId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
    rejectedAt: { type: Date },
    rejectionReason: { type: String },
    moreInfoRequestedAt: { type: Date },
    moreInfoNotes: { type: String },

    // Payment
    stripeCustomerId: { type: String },
    paymentProviderType: { type: String },

    // Admin
    fraudFlag: { type: String, enum: ['none', 'low', 'medium', 'high', 'manual_review'], default: 'none' },
    approvalNotes: { type: String },
    approvedBy: { type: String },
    registrationSource: { type: String, enum: ['authenticated', 'public_signup'], default: 'authenticated' },

    // Sync state
    syncStatus: {
      basyx: { lastSyncedAt: Date, status: String, errorMessage: String },
      keycloak: { lastSyncedAt: Date, status: String, provisionedAt: Date, errorMessage: String },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SubscriptionTenant', subscriptionTenantSchema, 'subscription_tenants');

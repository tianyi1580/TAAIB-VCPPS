const axios = require('axios');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const TenantSubscription = require('../models/TenantSubscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const PlanEntitlement = require('../models/PlanEntitlement');
const UsageCounter = require('../models/UsageCounter');
const ApprovalReview = require('../models/ApprovalReview');
const BillingEvent = require('../models/BillingEvent');
const TenantInvitation = require('../models/TenantInvitation');
const TenantUpgradeRequest = require('../models/TenantUpgradeRequest');
const TenantDocument = require('../models/TenantDocument');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const TenantAccessRequest = require('../models/TenantAccessRequest');
const TenantFeatureProvisioning = require('../models/TenantFeatureProvisioning');
const KeycloakResourceMapping = require('../models/KeycloakResourceMapping');
const PaymentPlanMapping = require('../models/PaymentPlanMapping');
const { currentPeriodKey, resolveTenantByCompanyId } = require('./entitlementService');

const BASYX_BASE = process.env.BASYX_API_URL || 'https://basyx.tiemac.com';
const ID_NS = 'https://tiemaccorporation.com/ids';

function prop(idShort, valueType, value) {
  return { idShort, modelType: 'Property', valueType, value: value !== null && value !== undefined ? String(value) : '' };
}

function smc(idShort, value = []) {
  return { idShort, modelType: 'SubmodelElementCollection', value };
}

async function buildGovernanceSubmodel(tenantId) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) return null;

  const companyId = String(tenant.companyId || tenantId);
  const submodelId = `${ID_NS}/Subscriptions/${companyId}/SubscriptionGovernanceSubmodel`;

  const plan = tenant.approvedPlanId ? await SubscriptionPlan.findById(tenant.approvedPlanId) : null;
  const sub = await TenantSubscription.findOne({ tenantId });
  const entitlements = plan ? await PlanEntitlement.find({ planId: plan._id }) : [];
  const period = currentPeriodKey();
  const usage = await UsageCounter.findOne({ tenantId, periodKey: period });
  const approvals = await ApprovalReview.find({ tenantId }).sort({ reviewedAt: -1 }).limit(20);
  const billingEvts = await BillingEvent.find({ tenantId }).sort({ receivedAt: -1 }).limit(20);
  const invitations = await TenantInvitation.find({ tenantId }).sort({ sentAt: -1 }).limit(50);
  const tenantUsers = await SubscriptionTenantUser.find({ tenantId }).sort({ updatedAt: -1 }).limit(50);
  const accessRequests = await TenantAccessRequest.find({ tenantId }).sort({ createdAt: -1 }).limit(25);
  const featureProvisioning = await TenantFeatureProvisioning.find({ tenantId }).sort({ updatedAt: -1 }).limit(20);
  const upgrades = await TenantUpgradeRequest.find({ tenantId }).sort({ createdAt: -1 }).limit(10);
  const documents = await TenantDocument.find({ tenantId }).limit(20);
  const kcMappings = await KeycloakResourceMapping.find({ isActive: true }).limit(30);
  const planMappings = plan ? await PaymentPlanMapping.find({ planId: plan._id }) : [];

  const elements = [
    prop('LifecycleStatus', 'xs:string', tenant.lifecycleStatus),
    prop('LegalName', 'xs:string', tenant.legalName),
    prop('TenantType', 'xs:string', tenant.tenantType),
    prop('Country', 'xs:string', tenant.country),

    smc('SubscriptionPlanDefinition', [
      prop('PlanCode', 'xs:string', plan?.planCode || ''),
      prop('PlanName', 'xs:string', plan?.planDisplayName || ''),
      prop('IsActivePlan', 'xs:boolean', plan?.isActivePlan ?? false),
      prop('RequiresManualApproval', 'xs:boolean', plan?.requiresManualApproval ?? true),
      prop('RequiresManualQuote', 'xs:boolean', plan?.requiresManualQuote ?? false),
      prop('MaxUsers', 'xs:int', plan?.unlimitedUsers ? 999999 : (plan?.maxUsers ?? 1)),
      prop('UnlimitedUsers', 'xs:boolean', plan?.unlimitedUsers ?? false),
      prop('MaxSimulationsPerMonth', 'xs:int', plan?.unlimitedSimulations ? 999999 : (plan?.maxSimulationsPerMonth ?? 1)),
      prop('UnlimitedSimulations', 'xs:boolean', plan?.unlimitedSimulations ?? false),
      prop('PhysicalMachineConnectivityLimit', 'xs:string', plan?.physicalMachineConnectivityLimit || 'none'),
      prop('ConsultationHoursIncluded', 'xs:int', plan?.consultationHoursIncluded ?? 0),
      prop('CustomSetupIncluded', 'xs:boolean', plan?.customSetupIncluded ?? false),
      prop('PrivateCloudTenancy', 'xs:boolean', plan?.privateCloudTenancy ?? false),
    ]),

    smc('PlanEntitlements', entitlements.map((e, i) =>
      smc(`Entitlement_${i + 1}`, [
        prop('FeatureKey', 'xs:string', e.featureKey),
        prop('FeatureLabel', 'xs:string', e.featureLabel),
        prop('Enabled', 'xs:boolean', e.enabled),
        prop('Scopes', 'xs:string', (e.scopes || []).join(', ')),
      ])
    )),

    smc('ActiveSubscription', [
      prop('SubscriptionStatus', 'xs:string', sub?.subscriptionStatus || 'pending'),
      prop('PaymentStatus', 'xs:string', sub?.paymentStatus || 'none'),
      prop('ProvisioningStatus', 'xs:string', sub?.provisioningStatus || 'pending'),
      prop('ManualApprovalStatus', 'xs:string', tenant.approvedAt ? 'approved' : 'pending'),
      prop('EffectiveStartDate', 'xs:dateTime', sub?.effectiveStartDate?.toISOString() || ''),
      prop('RenewalDate', 'xs:dateTime', sub?.renewalDate?.toISOString() || ''),
      prop('ActivatedAt', 'xs:dateTime', sub?.activatedAt?.toISOString() || ''),
      prop('ConsultationHoursUsed', 'xs:decimal', sub?.consultationHoursUsed ?? 0),
      prop('ConsultationHoursRemaining', 'xs:decimal', Math.max(0, (plan?.consultationHoursIncluded ?? 0) - (sub?.consultationHoursUsed ?? 0))),
    ]),

    smc('BillingConfigurationReference', [
      prop('ProviderType', 'xs:string', 'stripe'),
      prop('IsConfigured', 'xs:boolean', !!sub?.externalCustomerId),
      prop('ExternalCustomerId', 'xs:string', sub?.externalCustomerId || ''),
    ]),

    smc('StripePlanMapping', planMappings.map((m, i) =>
      smc(`Mapping_${i + 1}`, [
        prop('PlanCode', 'xs:string', m.planCode),
        prop('StripeProductId', 'xs:string', m.stripeProductId || ''),
        prop('StripePriceId', 'xs:string', m.stripePriceId || ''),
        prop('BillingType', 'xs:string', m.billingType || ''),
        prop('IsActiveMapping', 'xs:boolean', m.isActiveMapping),
        prop('RequiresManualQuote', 'xs:boolean', m.requiresManualQuote),
      ])
    )),

    smc('AccessControlMapping', kcMappings.map((m, i) =>
      smc(`Mapping_${i + 1}`, [
        prop('FeatureKey', 'xs:string', m.featureKey),
        prop('FeatureLabel', 'xs:string', m.featureLabel),
        prop('KeycloakResourceName', 'xs:string', m.keycloakResourceName),
        prop('Scopes', 'xs:string', (m.scopes || []).join(', ')),
        prop('IsActive', 'xs:boolean', m.isActive),
        prop('SyncStatus', 'xs:string', m.syncStatus || 'pending'),
      ])
    )),

    smc('ApprovalReviewHistory', approvals.map((a, i) =>
      smc(`Review_${i + 1}`, [
        prop('Action', 'xs:string', a.action),
        prop('PerformedBy', 'xs:string', a.performedBy),
        prop('PreviousStatus', 'xs:string', a.previousStatus || ''),
        prop('NewStatus', 'xs:string', a.newStatus || ''),
        prop('RiskFlag', 'xs:string', a.riskFlag || 'none'),
        prop('ReviewedAt', 'xs:dateTime', a.reviewedAt?.toISOString() || ''),
      ])
    )),

    smc('UserInvitationState', invitations.map((inv, i) =>
      smc(`Invitation_${i + 1}`, [
        prop('InvitedEmail', 'xs:string', inv.invitedEmail),
        prop('InvitedRole', 'xs:string', inv.invitedRole),
        prop('Status', 'xs:string', inv.status),
        prop('SentAt', 'xs:dateTime', inv.sentAt?.toISOString() || ''),
        prop('ExpiresAt', 'xs:dateTime', inv.expiresAt?.toISOString() || ''),
        prop('KeycloakUserLinked', 'xs:boolean', inv.keycloakUserLinked),
      ])
    )),

    smc('TenantUserState', tenantUsers.map((user, i) =>
      smc(`User_${i + 1}`, [
        prop('UserEmail', 'xs:string', user.userEmail),
        prop('Role', 'xs:string', user.role),
        prop('Status', 'xs:string', user.status),
        prop('IsPrimaryContact', 'xs:boolean', user.isPrimaryContact),
        prop('Phone', 'xs:string', user.phone || ''),
        prop('PhoneCountryCode', 'xs:string', user.phoneCountryCode || ''),
        prop('Timezone', 'xs:string', user.timezone || ''),
        prop('PreferredLanguage', 'xs:string', user.preferredLanguage || 'en'),
        prop('MfaRequired', 'xs:boolean', user.mfaRequired ?? false),
        prop('MfaEnrolled', 'xs:boolean', user.mfaEnrolled ?? false),
      ])
    )),

    smc('AccessRequestHistory', accessRequests.map((req, i) =>
      smc(`AccessRequest_${i + 1}`, [
        prop('RequestedByEmail', 'xs:string', req.requestedByEmail),
        prop('CurrentRole', 'xs:string', req.currentRole),
        prop('RequestedRole', 'xs:string', req.requestedRole),
        prop('Status', 'xs:string', req.status),
        prop('RequestReason', 'xs:string', req.requestReason || ''),
        prop('ReviewedBy', 'xs:string', req.reviewedBy || ''),
      ])
    )),

    smc('FeatureProvisioningState', featureProvisioning.map((feature, i) =>
      smc(`Feature_${i + 1}`, [
        prop('FeatureKey', 'xs:string', feature.featureKey),
        prop('ExternalSystem', 'xs:string', feature.externalSystem),
        prop('DesiredState', 'xs:string', feature.desiredState),
        prop('Status', 'xs:string', feature.status),
        prop('StatusReason', 'xs:string', feature.statusReason || ''),
        prop('ProvisionedAt', 'xs:dateTime', feature.provisionedAt?.toISOString() || ''),
        prop('SuspendedAt', 'xs:dateTime', feature.suspendedAt?.toISOString() || ''),
      ])
    )),

    smc('UsageCounters', [
      prop('PeriodKey', 'xs:string', period),
      prop('ActiveUserCount', 'xs:int', usage?.activeUserCount ?? 0),
      prop('MaxAllowedUsers', 'xs:int', usage?.maxAllowedUsers ?? 1),
      prop('SimulationsCreatedThisPeriod', 'xs:int', usage?.simulationsCreatedThisPeriod ?? 0),
      prop('MaxSimulationsAllowed', 'xs:int', usage?.maxSimulationsAllowedThisPeriod ?? 1),
      prop('HistoricalUploadsCount', 'xs:int', usage?.historicalUploadsCount ?? 0),
      prop('RuntimeConnectedMachineCount', 'xs:int', usage?.runtimeConnectedMachineCount ?? 0),
      prop('Oip3dSessionsUsed', 'xs:int', usage?.oip3dSessionsUsed ?? 0),
      prop('ConsultationHoursUsed', 'xs:decimal', sub?.consultationHoursUsed ?? 0),
      prop('UsageLimitStatus', 'xs:string', usage?.usageLimitStatus || 'normal'),
    ]),

    smc('BillingEventHistory', billingEvts.map((e, i) =>
      smc(`Event_${i + 1}`, [
        prop('EventType', 'xs:string', e.eventType),
        prop('EventStatus', 'xs:string', e.eventStatus),
        prop('ReceivedAt', 'xs:dateTime', e.receivedAt?.toISOString() || ''),
        prop('EventSummary', 'xs:string', e.eventSummary || ''),
        prop('RequiresAdminReview', 'xs:boolean', e.requiresAdminReview),
      ])
    )),

    smc('UpgradeRequestHistory', upgrades.map((u, i) =>
      smc(`Request_${i + 1}`, [
        prop('RequestStatus', 'xs:string', u.requestStatus),
        prop('RequestReason', 'xs:string', u.requestReason || ''),
        prop('RequestedBy', 'xs:string', u.requestedBy || ''),
        prop('ReviewedAt', 'xs:dateTime', u.reviewedAt?.toISOString() || ''),
      ])
    )),

    smc('TenantDocumentReferences', documents.map((d, i) =>
      smc(`Document_${i + 1}`, [
        prop('DocumentType', 'xs:string', d.documentType),
        prop('DocumentName', 'xs:string', d.documentName),
        prop('ReviewStatus', 'xs:string', d.reviewStatus),
        prop('Visibility', 'xs:string', d.visibility),
        prop('UploadedAt', 'xs:dateTime', d.createdAt?.toISOString() || ''),
      ])
    )),

    smc('AuditTrailReference', [
      prop('TotalApprovalReviews', 'xs:int', approvals.length),
      prop('TotalBillingEvents', 'xs:int', billingEvts.length),
      prop('LastSyncedAt', 'xs:dateTime', new Date().toISOString()),
    ]),
  ];

  return {
    idShort: 'SubscriptionGovernanceSubmodel',
    id: submodelId,
    modelType: 'Submodel',
    semanticId: { type: 'ExternalReference', keys: [{ type: 'GlobalReference', value: 'https://admin-shell.io/subscription-governance/1/0' }] },
    submodelElements: elements,
  };
}

async function syncSubscriptionGovernanceSubmodel(tenantId) {
  const submodel = await buildGovernanceSubmodel(tenantId);
  if (!submodel) return { skipped: true };

  const encodedId = Buffer.from(submodel.id).toString('base64url');
  const url = `${BASYX_BASE}/submodels`;
  const getUrl = `${BASYX_BASE}/submodels/${encodedId}`;

  try {
    let exists = false;
    try { await axios.get(getUrl, { timeout: 10000 }); exists = true; } catch { exists = false; }
    if (exists) {
      await axios.put(getUrl, submodel, { headers: { 'Content-Type': 'application/json' }, timeout: 30000 });
    } else {
      await axios.post(url, submodel, { headers: { 'Content-Type': 'application/json' }, timeout: 30000 });
    }
    const tenant = await SubscriptionTenant.findById(tenantId);
    if (tenant) {
      tenant.syncStatus = tenant.syncStatus || {};
      tenant.syncStatus.basyx = { lastSyncedAt: new Date(), status: 'ok', errorMessage: null };
      await tenant.save();
    }
    return { ok: true };
  } catch (err) {
    const tenant = await SubscriptionTenant.findById(tenantId);
    if (tenant) {
      tenant.syncStatus = tenant.syncStatus || {};
      tenant.syncStatus.basyx = { lastSyncedAt: new Date(), status: 'error', errorMessage: err.message };
      await tenant.save();
    }
    return { ok: false, error: err.message };
  }
}

async function syncGovernanceNonBlocking(tenantId, reason = 'unspecified') {
  if (!tenantId) return { skipped: true, reason: 'missing_tenant_id' };
  try {
    return await syncSubscriptionGovernanceSubmodel(tenantId);
  } catch (err) {
    return { ok: false, reason, error: err.message };
  }
}

async function syncGovernanceByCompanyId(companyId, reason = 'unspecified') {
  if (!companyId) return { skipped: true, reason: 'missing_company_id' };
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant?._id) return { skipped: true, reason: 'tenant_not_found' };
  return syncGovernanceNonBlocking(tenant._id, reason);
}

module.exports = {
  syncSubscriptionGovernanceSubmodel,
  syncGovernanceNonBlocking,
  syncGovernanceByCompanyId,
  buildGovernanceSubmodel,
};

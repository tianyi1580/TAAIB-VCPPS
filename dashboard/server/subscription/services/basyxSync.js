const axios = require('axios');
const Tenant = require('../models/Tenant');
const TenantSubscription = require('../models/TenantSubscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const PlanEntitlement = require('../models/PlanEntitlement');
const PaymentPlanMapping = require('../models/PaymentPlanMapping');
const ApprovalReview = require('../models/ApprovalReview');
const UsageCounter = require('../models/UsageCounter');
const BillingEvent = require('../models/BillingEvent');
const { currentPeriodKey } = require('./entitlementService');

const BASYX_BASE = process.env.BASYX_API_URL || 'https://basyx.tiemac.com';
const ID_NAMESPACE = 'https://tiemaccorporation.com/ids';

/**
 * Writes SubscriptionGovernanceSubmodel summary to tenant CompanyAAS.
 * No secrets — references and counts only.
 */
async function syncSubscriptionGovernanceSubmodel(tenantId) {
  const tenant = await Tenant.findById(tenantId);
  if (!tenant) return { skipped: true };

  const companyId = String(tenant.companyId);
  const submodelIdShort = `SubscriptionGovernance_${companyId}`;
  const aasId = `${ID_NAMESPACE}/CompanyAAS/${companyId}`;
  const submodelRef = `${ID_NAMESPACE}/CompanyAAS/${companyId}/submodels/${submodelIdShort}`;

  const plan = tenant.approvedPlanId ? await SubscriptionPlan.findById(tenant.approvedPlanId) : null;
  const subscription = await TenantSubscription.findOne({ tenantId });
  const entitlements = plan ? await PlanEntitlement.find({ planId: plan._id }) : [];
  const mappings = plan
    ? await PaymentPlanMapping.find({ planId: plan._id, isActive: true }).limit(10)
    : [];
  const reviews = await ApprovalReview.find({ tenantId }).sort({ createdAt: -1 }).limit(20);
  const usage = await UsageCounter.findOne({ tenantId, periodKey: currentPeriodKey() });
  const billingEvents = await BillingEvent.find({ tenantId }).sort({ createdAt: -1 }).limit(20);

  const summary = {
    idShort: submodelIdShort,
    id: submodelRef,
    modelType: 'Submodel',
    semanticId: { type: 'ExternalReference', keys: [{ type: 'GlobalReference', value: 'https://admin-shell.io/subscription-governance/1/0' }] },
    submodelElements: [
      {
        idShort: 'LifecycleStatus',
        modelType: 'Property',
        valueType: 'xs:string',
        value: tenant.lifecycleStatus,
      },
      {
        idShort: 'ActiveSubscription',
        modelType: 'SubmodelElementCollection',
        value: [
          { idShort: 'PlanCode', modelType: 'Property', valueType: 'xs:string', value: plan?.planCode || '' },
          { idShort: 'SubscriptionStatus', modelType: 'Property', valueType: 'xs:string', value: subscription?.subscriptionStatus || '' },
          { idShort: 'PaymentStatus', modelType: 'Property', valueType: 'xs:string', value: subscription?.paymentStatus || '' },
        ],
      },
      {
        idShort: 'PlanEntitlementsCount',
        modelType: 'Property',
        valueType: 'xs:int',
        value: String(entitlements.length),
      },
      {
        idShort: 'UsageCounters',
        modelType: 'SubmodelElementCollection',
        value: [
          { idShort: 'SimulationsThisMonth', modelType: 'Property', valueType: 'xs:int', value: String(usage?.simulationsCreated || 0) },
          { idShort: 'ActiveUsers', modelType: 'Property', valueType: 'xs:int', value: String(usage?.activeUsers || 0) },
        ],
      },
      {
        idShort: 'ApprovalReviewCount',
        modelType: 'Property',
        valueType: 'xs:int',
        value: String(reviews.length),
      },
      {
        idShort: 'BillingEventCount',
        modelType: 'Property',
        valueType: 'xs:int',
        value: String(billingEvents.length),
      },
      {
        idShort: 'StripePlanMappingCount',
        modelType: 'Property',
        valueType: 'xs:int',
        value: String(mappings.length),
      },
      {
        idShort: 'LastSyncedAt',
        modelType: 'Property',
        valueType: 'xs:dateTime',
        value: new Date().toISOString(),
      },
    ],
  };

  try {
    const getUrl = `${BASYX_BASE}/submodels/${encodeURIComponent(submodelRef)}`;
    let exists = false;
    try {
      await axios.get(getUrl, { timeout: 15000 });
      exists = true;
    } catch {
      exists = false;
    }

    const url = exists
      ? `${BASYX_BASE}/submodels/${encodeURIComponent(submodelRef)}`
      : `${BASYX_BASE}/submodels`;
    const method = exists ? 'put' : 'post';
    await axios[method](url, summary, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 30000,
    });

    tenant.syncStatus = tenant.syncStatus || {};
    tenant.syncStatus.basyx = { lastSyncedAt: new Date(), status: 'ok', errorMessage: null };
    await tenant.save();
    return { ok: true, submodelRef };
  } catch (err) {
    tenant.syncStatus = tenant.syncStatus || {};
    tenant.syncStatus.basyx = {
      lastSyncedAt: new Date(),
      status: 'error',
      errorMessage: err.message,
    };
    await tenant.save();
    return { ok: false, error: err.message };
  }
}

module.exports = { syncSubscriptionGovernanceSubmodel };

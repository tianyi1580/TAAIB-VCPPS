const SubscriptionTenant = require('../models/SubscriptionTenant');
const TenantSubscription = require('../models/TenantSubscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const BillingEvent = require('../models/BillingEvent');
const UsageCounter = require('../models/UsageCounter');
const { TENANT_LIFECYCLE } = require('../config');
const { currentPeriodKey } = require('./entitlementService');

async function getAdminAnalytics() {
  const [active, pending, review, suspended, rejected] = await Promise.all([
    SubscriptionTenant.countDocuments({ lifecycleStatus: TENANT_LIFECYCLE.ACTIVE }),
    SubscriptionTenant.countDocuments({ lifecycleStatus: TENANT_LIFECYCLE.EMAIL_VERIFICATION_PENDING }),
    SubscriptionTenant.countDocuments({ lifecycleStatus: TENANT_LIFECYCLE.UNDER_REVIEW }),
    SubscriptionTenant.countDocuments({ lifecycleStatus: TENANT_LIFECYCLE.SUSPENDED }),
    SubscriptionTenant.countDocuments({ lifecycleStatus: TENANT_LIFECYCLE.REJECTED }),
  ]);

  const planDistribution = await SubscriptionTenant.aggregate([
    { $match: { lifecycleStatus: TENANT_LIFECYCLE.ACTIVE, approvedPlanId: { $ne: null } } },
    { $group: { _id: '$approvedPlanId', count: { $sum: 1 } } },
  ]);

  const plans = await SubscriptionPlan.find({});
  const planMap = Object.fromEntries(plans.map((p) => [String(p._id), p.planCode]));
  const planDist = planDistribution.map((d) => ({ planCode: planMap[String(d._id)] || 'unknown', count: d.count }));

  const period = currentPeriodKey();
  const totalSimsThisMonth = await UsageCounter.aggregate([
    { $match: { periodKey: period } },
    { $group: { _id: null, total: { $sum: '$simulationsCreatedThisPeriod' } } },
  ]);

  const paymentFailures = await BillingEvent.countDocuments({ eventType: 'invoice.payment_failed' });
  const recentMonth = new Date(); recentMonth.setDate(1); recentMonth.setHours(0, 0, 0, 0);
  const newTenantsThisMonth = await SubscriptionTenant.countDocuments({ createdAt: { $gte: recentMonth } });

  // Upcoming renewals in the next 30 days
  const in30Days = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const upcomingRenewals = await TenantSubscription.countDocuments({
    subscriptionStatus: 'active',
    renewalDate: { $gt: new Date(), $lte: in30Days },
  });

  // Pending payment (approved but not yet paid)
  const approvedPendingPayment = await SubscriptionTenant.countDocuments({ lifecycleStatus: 'ApprovedPendingPayment' });

  const failedPaymentEvents = await BillingEvent.find({ eventType: 'invoice.payment_failed' })
    .sort({ receivedAt: -1 })
    .limit(20)
    .lean();

  const upcomingRenewalList = await TenantSubscription.find({
    subscriptionStatus: 'active',
    renewalDate: { $gt: new Date(), $lte: in30Days },
  })
    .populate('tenantId', 'displayName legalName lifecycleStatus')
    .populate('planId', 'planDisplayName planCode')
    .sort({ renewalDate: 1 })
    .limit(20)
    .lean();

  const TenantDocument = require('../models/TenantDocument');
  const pendingDocuments = await TenantDocument.find({ reviewStatus: 'pending' })
    .populate('tenantId', 'displayName legalName lifecycleStatus')
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();

  return {
    tenantStats: { active, pending, review, suspended, rejected, approvedPendingPayment },
    planDistribution: planDist,
    simulationsThisMonth: totalSimsThisMonth[0]?.total || 0,
    paymentFailures,
    newTenantsThisMonth,
    upcomingRenewals,
    failedPaymentEvents,
    upcomingRenewalList,
    pendingDocuments,
  };
}

async function getTenantAnalytics(tenantId) {
  const now = new Date();
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  const usageHistory = await UsageCounter.find({ tenantId, periodKey: { $in: months } }).sort({ periodKey: 1 });
  return { usageHistory, months };
}

module.exports = { getAdminAnalytics, getTenantAnalytics };

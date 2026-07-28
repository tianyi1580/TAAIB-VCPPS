const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const TenantSubscription = require('../models/TenantSubscription');
const ConsultationHourEntry = require('../models/ConsultationHourEntry');
const { writeAudit } = require('./auditService');
const { syncGovernanceNonBlocking } = require('./basyxSyncService');

function includedHoursForPlan(plan) {
  if (!plan) return 0;
  const n = plan.consultationHoursIncluded;
  return typeof n === 'number' && n > 0 ? n : 0;
}

async function getOrCreateSubscription(tenantId) {
  let sub = await TenantSubscription.findOne({ tenantId });
  if (!sub) {
    sub = await TenantSubscription.create({ tenantId });
  }
  return sub;
}

async function buildSummaryForTenant(tenant, planOverride) {
  if (!tenant) return null;
  const plan = planOverride
    || (tenant.approvedPlanId ? await SubscriptionPlan.findById(tenant.approvedPlanId) : null);
  const sub = await TenantSubscription.findOne({ tenantId: tenant._id });
  const included = includedHoursForPlan(plan);
  const used = sub?.consultationHoursUsed ?? 0;
  const remaining = Math.max(0, included - used);
  return {
    included,
    used,
    remaining,
    planCode: plan?.planCode || null,
    lowBalance: included > 0 && remaining <= Math.max(2, included * 0.1),
  };
}

async function getSummary(tenantId) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  const summary = await buildSummaryForTenant(tenant);
  const recentEntries = await ConsultationHourEntry.find({ tenantId })
    .sort({ createdAt: -1 })
    .limit(25);
  return { ...summary, recentEntries };
}

async function listEntries(tenantId, limit = 50) {
  return ConsultationHourEntry.find({ tenantId }).sort({ createdAt: -1 }).limit(limit);
}

async function recordUsage({
  tenantId,
  hours,
  description,
  sessionDate,
  recordedBy,
  recordedByRole,
  entryType = 'consumption',
  allowOverage = false,
}) {
  const tenant = await SubscriptionTenant.findById(tenantId);
  if (!tenant) throw new Error('Tenant not found');

  const plan = tenant.approvedPlanId ? await SubscriptionPlan.findById(tenant.approvedPlanId) : null;
  const included = includedHoursForPlan(plan);
  const sub = await getOrCreateSubscription(tenantId);
  const usedBefore = sub.consultationHoursUsed || 0;

  const parsedHours = Number(hours);
  if (!Number.isFinite(parsedHours) || parsedHours === 0) {
    throw new Error('hours must be a non-zero number');
  }

  let deltaUsed = 0;
  if (entryType === 'adjustment') {
    deltaUsed = -parsedHours;
  } else {
    if (parsedHours <= 0) throw new Error('Consumption hours must be positive');
    const remaining = Math.max(0, included - usedBefore);
    if (included <= 0) {
      throw new Error('Consultation hours are not included in the current plan');
    }
    if (!allowOverage && parsedHours > remaining) {
      throw new Error(`Insufficient consultation hours (${remaining} remaining)`);
    }
    deltaUsed = parsedHours;
  }

  const usedAfter = Math.max(0, usedBefore + deltaUsed);
  sub.consultationHoursUsed = usedAfter;
  await sub.save();

  const remainingAfter = Math.max(0, included - usedAfter);
  const entry = await ConsultationHourEntry.create({
    tenantId,
    entryType,
    hours: entryType === 'adjustment' ? parsedHours : parsedHours,
    description: description || '',
    sessionDate: sessionDate ? new Date(sessionDate) : undefined,
    recordedBy,
    recordedByRole,
    balanceAfter: remainingAfter,
  });

  await writeAudit({
    tenantId,
    actorEmail: recordedBy,
    actorRole: recordedByRole,
    actionType: entryType === 'adjustment'
      ? 'consultation_hours.adjustment'
      : 'consultation_hours.consumed',
    targetEntityType: 'consultation_hour_entry',
    targetEntityId: String(entry._id),
    summary: entryType === 'adjustment'
      ? `Consultation hours adjustment: ${parsedHours}h`
      : `Recorded ${parsedHours} consultation hour(s)`,
    details: {
      hours: parsedHours,
      entryType,
      usedBefore,
      usedAfter,
      included,
      remainingAfter,
      description: description || '',
    },
  });

  try {
    await syncGovernanceNonBlocking(tenantId, 'consultation_hours.updated');
  } catch (err) {
    console.warn('[consultationHoursService] BaSyx sync failed (non-blocking):', err.message);
  }

  return {
    entry,
    summary: {
      included,
      used: usedAfter,
      remaining: remainingAfter,
    },
  };
}

module.exports = {
  includedHoursForPlan,
  buildSummaryForTenant,
  getSummary,
  listEntries,
  recordUsage,
};

const UsageCounter = require('../models/UsageCounter');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const { resolveTenantByCompanyId, currentPeriodKey } = require('./entitlementService');

function machineLimitFromPlan(plan) {
  if (!plan) return 0;
  if (plan.physicalMachineConnectivityLimit === 'unlimited') return 999999;
  if (plan.physicalMachineConnectivityLimit === 'one') return 1;
  return 0;
}

async function getOrCreateUsage(tenantId, plan) {
  const periodKey = currentPeriodKey();
  let usage = await UsageCounter.findOne({ tenantId, periodKey });
  const limit = machineLimitFromPlan(plan);
  if (!usage) {
    usage = await UsageCounter.create({
      tenantId,
      periodKey,
      usagePeriodStart: new Date(),
      runtimeMachineLimit: limit,
    });
  } else if (plan && usage.runtimeMachineLimit !== limit) {
    usage.runtimeMachineLimit = limit;
    await usage.save();
  }
  return usage;
}

/**
 * Enforce Pilot = 1 machine / FSD = unlimited Runtime I/O connectivity.
 */
async function connectRuntimeMachine(companyId, machineId) {
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) throw new Error('Subscription tenant not found');

  const plan = tenant.approvedPlanId
    ? await SubscriptionPlan.findById(tenant.approvedPlanId)
    : null;
  const usage = await getOrCreateUsage(tenant._id, plan);
  const limit = usage.runtimeMachineLimit;
  if (limit != null && limit >= 0 && usage.runtimeConnectedMachineCount >= limit) {
    throw new Error(
      `Runtime I/O machine limit reached (${usage.runtimeConnectedMachineCount}/${limit}). Upgrade plan to connect more machines.`
    );
  }

  usage.runtimeConnectedMachineCount = (usage.runtimeConnectedMachineCount || 0) + 1;
  await usage.save();
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenant._id, 'usage.runtime_machine_connected');
  } catch (err) {
    console.warn('[runtimeIoService] BaSyx sync after machine connect failed:', err.message);
  }

  return {
    connected: true,
    machineId: machineId || null,
    runtimeConnectedMachineCount: usage.runtimeConnectedMachineCount,
    runtimeMachineLimit: usage.runtimeMachineLimit,
  };
}

async function disconnectRuntimeMachine(companyId, machineId) {
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) throw new Error('Subscription tenant not found');

  const plan = tenant.approvedPlanId
    ? await SubscriptionPlan.findById(tenant.approvedPlanId)
    : null;
  const usage = await getOrCreateUsage(tenant._id, plan);
  usage.runtimeConnectedMachineCount = Math.max(0, (usage.runtimeConnectedMachineCount || 0) - 1);
  await usage.save();
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenant._id, 'usage.runtime_machine_disconnected');
  } catch (err) {
    console.warn('[runtimeIoService] BaSyx sync after machine disconnect failed:', err.message);
  }

  return {
    disconnected: true,
    machineId: machineId || null,
    runtimeConnectedMachineCount: usage.runtimeConnectedMachineCount,
    runtimeMachineLimit: usage.runtimeMachineLimit,
  };
}

async function recordOip3dSession(companyId) {
  const tenant = await resolveTenantByCompanyId(companyId);
  if (!tenant) throw new Error('Subscription tenant not found');

  const usage = await getOrCreateUsage(tenant._id);
  usage.oip3dSessionsUsed = (usage.oip3dSessionsUsed || 0) + 1;
  await usage.save();
  try {
    const { syncGovernanceNonBlocking } = require('./basyxSyncService');
    await syncGovernanceNonBlocking(tenant._id, 'usage.oip3d_session');
  } catch (err) {
    console.warn('[runtimeIoService] BaSyx sync after OIP session failed:', err.message);
  }

  return {
    sessionRecorded: true,
    oip3dSessionsUsed: usage.oip3dSessionsUsed,
  };
}

module.exports = {
  connectRuntimeMachine,
  disconnectRuntimeMachine,
  recordOip3dSession,
  getOrCreateUsage,
};

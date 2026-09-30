/**
 * Safe purge of AAS Projection Gateway Mongo debris (aas_gateway_*).
 *
 * Delete-simulation does NOT clean these collections today (except when we
 * call purgeGatewayJobsForRefs from simulationDeleteService).
 *
 * Never touches aas_gateway_api_keys.
 * Never deletes jobs still in ACTIVE statuses (save-lock / in-flight).
 */
const mongoose = require('mongoose');
const SimulationHistory = require('../models/SimulationHistory');
const Vcpps = require('../models/Vcpps');

/** Matches lock filter in aas-projection-gateway/services/simulationProjectService.js */
const ACTIVE_STATUSES = [
  'RECEIVED',
  'RAW_PERSISTED',
  'VALIDATING',
  'FRAGMENTING',
  'TASKS_CREATED',
  'PROJECTING',
  'PARTIALLY_PROJECTED',
  'RECONCILING',
];

const GRIDFS_BUCKET = 'aas_gateway_raw_payloads';

/** Same slug as aas-projection-gateway/lib/metadata.js extractSimulationIdentity */
function slugifySimulationName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function col(name) {
  const db = mongoose.connection?.db;
  if (!db) throw new Error('Mongo connection not ready');
  return db.collection(name);
}

function jobAgeMs(job) {
  const t = job.completedAt || job.updatedAt || job.createdAt;
  if (!t) return 0;
  return Date.now() - new Date(t).getTime();
}

function jobAgeDays(job) {
  return jobAgeMs(job) / (24 * 60 * 60 * 1000);
}

/**
 * Gateway jobs do NOT store Mongo vcpps UUID / simulationSMID.
 * They store: simulationId = display name, vcppsId = slug(name), lockKey = companyId:slug.
 */
async function buildLiveRefSets() {
  const liveNames = new Set(); // lowercased simulationName
  const liveSlugs = new Set();
  const liveLockKeys = new Set();
  const liveVcppsUuids = new Set(); // real payload.vcppsId if ever stored
  const liveSimulationSmids = new Set();

  function addName(name, companyId) {
    const n = String(name || '').trim();
    if (!n) return;
    liveNames.add(n.toLowerCase());
    const slug = slugifySimulationName(n);
    if (slug) liveSlugs.add(slug);
    const c = String(companyId || '').trim();
    if (c && slug) liveLockKeys.add(`${c}:${slug}`);
  }

  const histories = await SimulationHistory.find({})
    .select('simulationSMID simulationName companyID')
    .lean();
  for (const row of histories) {
    if (row.simulationSMID) liveSimulationSmids.add(String(row.simulationSMID));
    addName(row.simulationName, row.companyID);
  }

  const vcpps = await Vcpps.find({})
    .select(
      'payload.vcppsId payload.simulationSMID payload.simulationName payload.userFriendlyName payload.companyId payload.companyID',
    )
    .lean();
  for (const doc of vcpps) {
    const p = doc?.payload || {};
    if (p.vcppsId) liveVcppsUuids.add(String(p.vcppsId));
    if (p.simulationSMID) liveSimulationSmids.add(String(p.simulationSMID));
    const company = p.companyID || p.companyId;
    addName(p.simulationName, company);
    addName(p.userFriendlyName, company);
  }

  return { liveNames, liveSlugs, liveLockKeys, liveVcppsUuids, liveSimulationSmids };
}

function classifyJob(job, live) {
  const status = String(job.status || '');
  const active = ACTIVE_STATUSES.includes(status);
  const nameField = job.simulationId ? String(job.simulationId).trim() : '';
  const slugField = job.vcppsId ? String(job.vcppsId).trim() : '';
  const lockKey = job.lockKey ? String(job.lockKey).trim() : '';

  const simLive =
    (nameField && live.liveNames.has(nameField.toLowerCase())) ||
    (slugField && live.liveSlugs.has(slugField)) ||
    (lockKey && live.liveLockKeys.has(lockKey)) ||
    (slugField && live.liveVcppsUuids.has(slugField)) ||
    (nameField && live.liveSimulationSmids.has(nameField));

  return {
    active,
    simLive: !!simLive,
    orphaned: !active && !simLive,
    ageDays: Math.round(jobAgeDays(job) * 10) / 10,
  };
}

/**
 * @param {{ minAgeDays?: number, onlyOrphaned?: boolean, allowStuckActive?: boolean }} opts
 * allowStuckActive: purge stuck ACTIVE jobs only when sim is NOT live and age >= minAgeDays.
 * Never allows active + live sim (would break a real plant's save lock).
 */
async function scanGatewayJobs(opts = {}) {
  const minAgeDays = Math.max(0, Number(opts.minAgeDays ?? 30));
  const onlyOrphaned = opts.onlyOrphaned !== false; // default safest: sim already gone
  const allowStuckActive = opts.allowStuckActive === true;

  const jobsCol = col('aas_gateway_jobs');
  const all = await jobsCol.find({}).sort({ updatedAt: -1 }).limit(2000).toArray();
  const live = await buildLiveRefSets();

  const jobs = [];
  let activeCount = 0;
  let terminalLiveCount = 0;
  let orphanCount = 0;
  let stuckActiveOrphanCount = 0;
  let eligibleCount = 0;

  for (const job of all) {
    const c = classifyJob(job, live);
    if (c.active) activeCount += 1;
    else if (c.simLive) terminalLiveCount += 1;
    else orphanCount += 1;

    const stuckActiveOrphan = c.active && !c.simLive;
    if (stuckActiveOrphan) stuckActiveOrphanCount += 1;

    const ageOk = c.ageDays >= minAgeDays;
    let eligible = false;
    let blockReason = null;

    if (c.active) {
      if (c.simLive) {
        blockReason = 'active_sim_live';
      } else if (!allowStuckActive) {
        blockReason = 'active_in_use';
      } else if (!ageOk) {
        blockReason = 'too_recent';
      } else {
        // Stuck test/B1 jobs with no live simulation — override OK
        eligible = true;
      }
    } else if (c.simLive && onlyOrphaned) {
      blockReason = 'sim_still_live';
    } else if (!ageOk) {
      blockReason = 'too_recent';
    } else {
      eligible = true;
    }

    if (eligible) eligibleCount += 1;

    jobs.push({
      jobId: job._id,
      status: job.status,
      tenantId: job.tenantId || '',
      companyId: job.companyId || '',
      vcppsId: job.vcppsId || '',
      simulationId: job.simulationId || '',
      lockKey: job.lockKey || '',
      totalTasks: job.totalTasks || 0,
      completedAt: job.completedAt || null,
      updatedAt: job.updatedAt || null,
      createdAt: job.createdAt || null,
      ageDays: c.ageDays,
      active: c.active,
      simLive: c.simLive,
      orphaned: c.orphaned,
      stuckActiveOrphan,
      eligible,
      blockReason,
    });
  }

  return {
    minAgeDays,
    onlyOrphaned,
    allowStuckActive,
    activeStatuses: ACTIVE_STATUSES,
    summary: {
      totalJobs: all.length,
      activeCount,
      terminalLiveCount,
      orphanCount,
      stuckActiveOrphanCount,
      eligibleCount,
    },
    jobs,
  };
}

async function deleteGridFsForJob(jobId, payloadFileIds) {
  const db = mongoose.connection.db;
  const bucket = new mongoose.mongo.GridFSBucket(db, { bucketName: GRIDFS_BUCKET });
  const ids = new Set((payloadFileIds || []).filter(Boolean).map(String));

  // Also find by metadata.jobId
  const files = await db
    .collection(`${GRIDFS_BUCKET}.files`)
    .find({ $or: [{ 'metadata.jobId': jobId }, { filename: `${jobId}.json` }] })
    .project({ _id: 1 })
    .toArray();
  for (const f of files) ids.add(String(f._id));

  for (const id of ids) {
    try {
      await bucket.delete(new mongoose.Types.ObjectId(id));
    } catch (err) {
      console.warn('[gateway-purge] GridFS delete failed:', id, err.message);
    }
  }
}

async function purgeOneJob(jobId) {
  const raws = await col('aas_gateway_raw_requests')
    .find({ jobId })
    .project({ payloadFileId: 1 })
    .toArray();
  const fileIds = raws.map((r) => r.payloadFileId).filter(Boolean);

  await deleteGridFsForJob(jobId, fileIds);

  const tasks = await col('aas_gateway_tasks').deleteMany({ jobId });
  const fragments = await col('aas_gateway_fragments').deleteMany({ jobId });
  const raw = await col('aas_gateway_raw_requests').deleteMany({ jobId });
  const job = await col('aas_gateway_jobs').deleteOne({ _id: jobId });

  return {
    jobId,
    deleted: (job.deletedCount || 0) > 0,
    tasks: tasks.deletedCount || 0,
    fragments: fragments.deletedCount || 0,
    rawRequests: raw.deletedCount || 0,
  };
}

/**
 * Re-check eligibility server-side before delete (never trust client alone).
 */
async function purgeGatewayJobs(jobIds, opts = {}) {
  const ids = Array.isArray(jobIds) ? [...new Set(jobIds.map(String).filter(Boolean))] : [];
  if (!ids.length) {
    const err = new Error('jobIds[] required');
    err.statusCode = 400;
    throw err;
  }

  const minAgeDays = Math.max(0, Number(opts.minAgeDays ?? 30));
  const onlyOrphaned = opts.onlyOrphaned !== false;
  const allowStuckActive = opts.allowStuckActive === true;

  const scan = await scanGatewayJobs({ minAgeDays, onlyOrphaned, allowStuckActive });
  const byId = new Map(scan.jobs.map((j) => [j.jobId, j]));

  const results = [];
  let deleted = 0;
  let skipped = 0;
  let failed = 0;

  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      skipped += 1;
      results.push({ jobId: id, ok: false, reason: 'not_found_or_not_in_scan' });
      continue;
    }
    if (!row.eligible) {
      skipped += 1;
      results.push({ jobId: id, ok: false, reason: row.blockReason || 'not_eligible' });
      continue;
    }
    try {
      const r = await purgeOneJob(id);
      if (r.deleted) deleted += 1;
      else skipped += 1;
      results.push({ ...r, ok: r.deleted });
    } catch (err) {
      failed += 1;
      results.push({ jobId: id, ok: false, reason: err.message });
    }
  }

  return {
    requested: ids.length,
    deleted,
    skipped,
    failed,
    minAgeDays,
    onlyOrphaned,
    allowStuckActive,
    results,
  };
}

/**
 * Called from delete-simulation: remove ALL gateway jobs for that plant name
 * (including stuck active), so locks do not block re-create. Never touches api_keys.
 *
 * Gateway identity = name slug / display name / lockKey — NOT Mongo vcpps UUID.
 */
async function purgeGatewayJobsForRefs({
  vcppsIds = [],
  simulationSMID = null,
  simulationName = null,
  companyID = null,
} = {}) {
  const vIds = (Array.isArray(vcppsIds) ? vcppsIds : []).map(String).filter(Boolean);
  const simSmid = simulationSMID ? String(simulationSMID) : null;
  const name = simulationName ? String(simulationName).trim() : '';
  const slug = name ? slugifySimulationName(name) : '';
  const company = companyID != null ? String(companyID).trim() : '';

  const or = [];
  if (vIds.length) or.push({ vcppsId: { $in: vIds } });
  if (simSmid) {
    or.push({ simulationId: simSmid });
    or.push({ vcppsId: simSmid });
  }
  if (name) or.push({ simulationId: name });
  if (slug) or.push({ vcppsId: slug });
  if (company && slug) or.push({ lockKey: `${company}:${slug}` });

  if (!or.length) {
    return { deleted: 0, jobIds: [] };
  }

  const jobs = await col('aas_gateway_jobs').find({ $or: or }).project({ _id: 1 }).toArray();
  const jobIds = jobs.map((j) => j._id);
  const results = [];
  for (const id of jobIds) {
    try {
      results.push(await purgeOneJob(id));
    } catch (err) {
      console.warn('[gateway-purge] sim-delete cleanup failed:', id, err.message);
      results.push({ jobId: id, deleted: false, error: err.message });
    }
  }
  return {
    deleted: results.filter((r) => r.deleted).length,
    jobIds,
    results,
  };
}

module.exports = {
  ACTIVE_STATUSES,
  slugifySimulationName,
  scanGatewayJobs,
  purgeGatewayJobs,
  purgeGatewayJobsForRefs,
};

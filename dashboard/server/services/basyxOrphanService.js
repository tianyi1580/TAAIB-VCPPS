/**
 * Find BaSyx AAS shells that are not referenced by any live Mongo simulation / vCPPS
 * (any tenant). Industry Starter sources are never treated as orphans.
 */
const axios = require('axios');
const SimulationHistory = require('../models/SimulationHistory');
const Vcpps = require('../models/Vcpps');
const { BASYX_BASE_URL, toUrlSafeB64, deleteShell, deleteSubmodel } = require('../lib/basyxDelete');
const { getShell } = require('../lib/basyxRead');

function sanitizeString(str) {
  return String(str || '').replace(/[^a-zA-Z0-9]/g, '');
}

function decodeSmid(smid) {
  if (!smid) return null;
  try {
    const b64 = String(smid).replace(/-/g, '+').replace(/_/g, '/');
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    return Buffer.from(b64 + pad, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

function normalizeShellId(id) {
  if (!id) return '';
  const raw = String(id);
  if (raw.includes('tiemaccorporation.com')) return toUrlSafeB64(raw);
  // Already encoded — strip padding for stable Set comparison
  return raw.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function displayNameOf(shell) {
  const dn = shell?.displayName;
  if (Array.isArray(dn) && dn.length) {
    return dn[0]?.text || dn[0]?.value || shell?.idShort || '';
  }
  if (typeof dn === 'string') return dn;
  return shell?.idShort || '';
}

function isSimulationRelatedShell(shell) {
  const decoded = decodeSmid(shell?.id) || String(shell?.id || '');
  const idShort = String(shell?.idShort || '');
  if (/SimulationAAS|ProcessAreaAAS|MachineryAAS|\/ids\/shell\//i.test(decoded)) return true;
  if (/SimulationConfig|ProcessAreaAAS|MachineryAAS/i.test(idShort)) return true;
  return false;
}

function addId(set, id) {
  const n = normalizeShellId(id);
  if (n) set.add(n);
}

function addDerivedAas(set, companyId, simulationName) {
  const c = String(companyId || '').trim();
  const n = sanitizeString(simulationName);
  if (!c || !n) return;
  addId(set, `https://tiemaccorporation.com/ids/SimulationAAS/${c}_${n}`);
  addId(set, `https://tiemaccorporation.com/ids/ProcessAreaAAS/${c}_${n}`);
  addId(set, `https://tiemaccorporation.com/ids/MachineryAAS/${c}_${n}`);
}

async function buildLiveShellIdSet() {
  const live = new Set();

  const histories = await SimulationHistory.find({})
    .select('simulationSMID companyID simulationName')
    .lean();
  for (const row of histories) {
    addId(live, row.simulationSMID);
    addDerivedAas(live, row.companyID, row.simulationName);
  }

  const vcpps = await Vcpps.find({ 'payload.simulationSMID': { $exists: true, $ne: '' } })
    .select('payload.simulationSMID payload.companyId payload.companyID payload.userFriendlyName payload.simulationName')
    .lean();
  for (const doc of vcpps) {
    const p = doc?.payload || {};
    addId(live, p.simulationSMID);
    addDerivedAas(live, p.companyId || p.companyID, p.simulationName || p.userFriendlyName);
  }

  try {
    const IndustryUseCaseTemplate = require('../subscription/models/IndustryUseCaseTemplate');
    const starters = await IndustryUseCaseTemplate.find({})
      .select('sourceSimulationSMID sourceSimulationId sourceCompanyId sourceSimulationName displayName')
      .lean();
    for (const t of starters) {
      addId(live, t.sourceSimulationSMID);
      addId(live, t.sourceSimulationId);
      addDerivedAas(live, t.sourceCompanyId, t.sourceSimulationName || t.displayName);
    }
  } catch (err) {
    console.warn('[basyxOrphan] Industry Starter lookup failed:', err.message);
  }

  return live;
}

async function listAllBasyxShells() {
  const shells = [];
  let cursor = null;
  let pages = 0;
  const limit = 100;

  do {
    pages += 1;
    if (pages > 200) break;
    const params = { limit };
    if (cursor) params.cursor = cursor;
    const res = await axios.get(`${BASYX_BASE_URL}/shells`, {
      params,
      validateStatus: () => true,
      timeout: 60000,
    });
    if (res.status !== 200) {
      throw new Error(`BaSyx GET /shells failed: HTTP ${res.status}`);
    }
    const batch = Array.isArray(res.data?.result)
      ? res.data.result
      : Array.isArray(res.data)
        ? res.data
        : [];
    shells.push(...batch);
    cursor = res.data?.paging_metadata?.cursor || res.data?.paging_metadata?.nextCursor || null;
    if (!batch.length) break;
  } while (cursor);

  return shells;
}

function extractSubmodelIdsFromShell(shell) {
  const ids = [];
  for (const ref of shell?.submodels || []) {
    const keys = ref?.keys || ref?.key || [];
    const list = Array.isArray(keys) ? keys : [];
    for (const k of list) {
      if (k?.value) ids.push(k.value);
    }
  }
  return ids;
}

/**
 * Dry-run: list orphan simulation-related shells (not in any Mongo live set).
 */
async function scanOrphanShells() {
  const [live, shells] = await Promise.all([buildLiveShellIdSet(), listAllBasyxShells()]);
  const orphans = [];
  let skippedLive = 0;
  let skippedUnrelated = 0;

  for (const shell of shells) {
    if (!isSimulationRelatedShell(shell)) {
      skippedUnrelated += 1;
      continue;
    }
    const encoded = normalizeShellId(shell.id);
    if (live.has(encoded)) {
      skippedLive += 1;
      continue;
    }
    orphans.push({
      id: shell.id,
      encodedId: encoded,
      idShort: shell.idShort || '',
      displayName: displayNameOf(shell),
      submodelCount: Array.isArray(shell.submodels) ? shell.submodels.length : 0,
    });
  }

  orphans.sort((a, b) => String(a.displayName || a.idShort).localeCompare(String(b.displayName || b.idShort)));

  return {
    basyxBaseUrl: BASYX_BASE_URL,
    totalShells: shells.length,
    liveShellIds: live.size,
    orphanCount: orphans.length,
    skippedLive,
    skippedUnrelated,
    orphans,
  };
}

/**
 * Delete one orphan shell + its referenced submodels.
 * Re-checks live set so a concurrent create cannot be wiped.
 */
async function deleteOrphanShell(encodedOrPlainId) {
  const encoded = normalizeShellId(encodedOrPlainId);
  if (!encoded) {
    const err = new Error('shell id required');
    err.code = 'BAD_REQUEST';
    throw err;
  }

  const live = await buildLiveShellIdSet();
  if (live.has(encoded)) {
    const err = new Error('Shell is still referenced by a live simulation / vCPPS / Industry Starter — not an orphan');
    err.code = 'NOT_ORPHAN';
    throw err;
  }

  const fetched = await getShell(encoded);
  const shell = fetched.ok ? fetched.data : null;
  const submodelIds = shell ? extractSubmodelIdsFromShell(shell) : [];

  const warnings = [];
  let submodelsRemoved = 0;
  for (const smId of submodelIds) {
    const result = await deleteSubmodel(smId);
    if (result.ok && result.status !== 404) submodelsRemoved += 1;
    else if (!result.ok && !result.skipped) warnings.push(`submodel ${smId}: ${result.message || result.status}`);
  }

  const shellResult = await deleteShell(encoded);
  if (!shellResult.ok && !shellResult.skipped) {
    const err = new Error(`Failed to delete shell: ${shellResult.message || shellResult.status}`);
    err.code = 'BASYX_DELETE_FAILED';
    throw err;
  }

  return {
    deleted: true,
    encodedId: encoded,
    displayName: displayNameOf(shell) || encoded,
    submodelsRemoved,
    shellStatus: shellResult.status,
    warnings,
  };
}

async function deleteOrphanShells(shellIds = []) {
  const ids = [...new Set((shellIds || []).map((id) => normalizeShellId(id)).filter(Boolean))];
  const results = [];
  for (const id of ids) {
    try {
      results.push(await deleteOrphanShell(id));
    } catch (err) {
      results.push({
        deleted: false,
        encodedId: id,
        error: err.message,
        code: err.code || 'ERROR',
      });
    }
  }
  return {
    requested: ids.length,
    deleted: results.filter((r) => r.deleted).length,
    failed: results.filter((r) => !r.deleted).length,
    results,
  };
}

module.exports = {
  scanOrphanShells,
  deleteOrphanShell,
  deleteOrphanShells,
  buildLiveShellIdSet,
  normalizeShellId,
};

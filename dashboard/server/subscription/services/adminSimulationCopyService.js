/**
 * Super Admin copy of a completed scaffolding onto another tenant user.
 *
 * Mirrors Industry Starter createSimulationFromGolden (gateway projection,
 * SimulationHistory, Node-RED start, vCPPS, Grafana outbox) without plan
 * quota enforcement and without the Smart Manufacturing overlay.
 *
 * The overlay (industryStarterSmService.applyStarterSmartManufacturing) copies
 * PLC-logic extras from a golden vCPPS and throws when that golden has no
 * plcLogic. A completed scaffolding already carries its PLC submodel, plcs,
 * and simulationData; projecting those is the copy. Applying the overlay
 * would reject ordinary plants and is not required for the target user to
 * see the simulation, BaSyx AAS, vCPPS, and Grafana the way a starter does.
 *
 * Shared CompanyProfile_ / PlantHierarchy_ / Users_ submodels (and the
 * Company / Users shells) are created only when the target does not already
 * have them. Existing ones are left in place — a full gateway upsert would
 * overwrite the target company's profile with the source plant's copy.
 */
const axios = require('axios');
const FormData = require('form-data');
const SimulationHistory = require('../../models/SimulationHistory');
const SubscriptionTenant = require('../models/SubscriptionTenant');
const SubscriptionTenantUser = require('../models/SubscriptionTenantUser');
const { loadPayloadFromGridFS } = require('../../lib/simulationPayloadStore');
const { writeAudit } = require('./auditService');
const { remapDeep } = require('./industryStarterCopyService');
const { recordSimulationCreated } = require('../enforcement/simulationLimits');
const {
  sanitizeString,
  toUrlSafeB64Always,
  buildSimulationIdUrls,
  buildIdReplacements,
  projectAndWait,
  persistSimulationHistory,
  startNodeRed,
  ensureCustomerVcpps,
} = require('./industryStarterCreateService');

const SMID_FIELD_MAP = {
  simulationSMID: 'simulation',
  sensorSMID: 'sensors',
  actuatorSMID: 'actuators',
  companySMID: 'companyProfile',
  plcSMID: 'plc',
  processAreaSMID: 'processAreas',
  machinarySMID: 'machinery',
  vcppsPASMID: 'vcppsPa',
  vcppsMachinarySMID: 'vcppsM',
};

const TIEMAC_ID_RE = /https:\/\/tiemaccorporation\.com\/ids\/[^\s"'<>\\]+/g;

const SHARED_SUBMODEL_MARKERS = [
  '/Submodel/CompanyProfile_',
  '/Submodel/PlantHierarchy_',
  '/Submodel/Users_',
];

const SHARED_SHELL_MARKERS = [
  '/CompanyAAS/',
  '/UsersAAS/',
];

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function basyxBase() {
  return String(process.env.BASYX_BASE_URL || 'https://basyx.tiemac.com').replace(/\/$/, '');
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildCopyName(originalName, tenantId, n) {
  return `${String(originalName)}_${String(tenantId)}_copy_${n}`;
}

/** Smallest positive n not already used by `<original>_<tenantId>_copy_<n>`. */
function allocateNextCopyNumber(existingNames, originalName, tenantId) {
  const prefix = `${originalName}_${tenantId}_copy_`;
  const used = new Set();
  for (const name of existingNames || []) {
    const text = String(name || '');
    if (!text.startsWith(prefix)) continue;
    const suffix = text.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) continue;
    const n = Number(suffix);
    if (n > 0) used.add(n);
  }
  let n = 1;
  while (used.has(n)) n += 1;
  return n;
}

function isSharedSubmodelId(id) {
  const text = String(id || '');
  return SHARED_SUBMODEL_MARKERS.some((marker) => text.includes(marker));
}

function isSharedShellId(id) {
  const text = String(id || '');
  return SHARED_SHELL_MARKERS.some((marker) => text.includes(marker));
}

function hasFullAasStructure(record) {
  if (!record || record.isDraft === true) return false;
  if (record.payloadFileId) return true;
  const metadata = record.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false;
  const shells = metadata.assetAdministrationShells || metadata.shells;
  const submodels = metadata.submodels;
  return Array.isArray(shells) && shells.length > 0 && Array.isArray(submodels) && submodels.length > 0;
}

function tryDecodeB64Url(value) {
  const text = String(value || '');
  if (text.length < 8 || text.length > 4000) return null;
  if (!/^[A-Za-z0-9+/_=-]+$/.test(text)) return null;
  try {
    const normalized = text.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const decoded = Buffer.from(padded, 'base64').toString('utf8');
    if (decoded.startsWith('https://tiemaccorporation.com/ids/')) return decoded;
  } catch (err) {
    return null;
  }
  return null;
}

/**
 * Rewrite one AAS id from the source company/user/name to the copy's.
 * Sim-scoped ids use `{companyId}_{sanitizedSimName}`. Company profile,
 * plant hierarchy, and user shells stay on the shared target ids.
 */
function mapTiemacId(id, ctx) {
  let out = String(id || '');
  if (!out) return out;
  const { srcCompany, dstCompany, srcUser, dstUser, srcSanitized, dstSanitized } = ctx;
  if (srcUser && dstUser && srcUser !== dstUser) {
    out = out.split(`Users_${srcUser}`).join(`Users_${dstUser}`);
    out = out.split(`UsersAAS/${srcUser}`).join(`UsersAAS/${dstUser}`);
    out = out.split(`Asset/Users/${srcUser}`).join(`Asset/Users/${dstUser}`);
  }
  const fromToken = `${srcCompany}_${srcSanitized}`;
  const toToken = `${dstCompany}_${dstSanitized}`;
  if (fromToken && toToken && fromToken !== toToken) {
    out = out.split(fromToken).join(toToken);
  }
  if (srcCompany && dstCompany && srcCompany !== dstCompany) {
    out = out.split(`CompanyProfile_${srcCompany}`).join(`CompanyProfile_${dstCompany}`);
    out = out.split(`PlantHierarchy_${srcCompany}`).join(`PlantHierarchy_${dstCompany}`);
    out = out.split(`CompanyAAS/${srcCompany}`).join(`CompanyAAS/${dstCompany}`);
    out = out.split(`Asset/Company/${srcCompany}`).join(`Asset/Company/${dstCompany}`);
  }
  return out;
}

function idOwnedByTarget(id, ctx) {
  const text = String(id || '');
  if (!text.startsWith('https://tiemaccorporation.com/ids/')) return true;
  if (/\/Users_|\/UsersAAS\/|\/Asset\/Users\//.test(text)) {
    return text.endsWith(ctx.dstUser) || text.includes(`_${ctx.dstUser}`) || text.includes(`/${ctx.dstUser}`);
  }
  if (/CompanyProfile_|PlantHierarchy_|\/CompanyAAS\/|\/Asset\/Company\//.test(text)) {
    return text.endsWith(ctx.dstCompany) || text.includes(`_${ctx.dstCompany}`) || text.includes(`/${ctx.dstCompany}`);
  }
  return text.includes(`${ctx.dstCompany}_${ctx.dstSanitized}`);
}

function isBounded(value, index, length) {
  const before = index > 0 ? value[index - 1] : '';
  const after = index + length < value.length ? value[index + length] : '';
  const leftOk = !before || !/[A-Za-z0-9]/.test(before);
  const rightOk = !after || !/[A-Za-z0-9]/.test(after);
  return leftOk && rightOk;
}

/**
 * Longest bounded match, then skip the inserted text.
 * remapDeep's split/join would rewrite a destination id when the copy name
 * merely extends the source name (`Line` -> `Line<tenant>copy1`) or when a
 * `/P1` id contains its parent id. Strings are rewritten here; remapDeep
 * still clones the tree (dates, ObjectIds, nested objects).
 */
function remapStringBounded(value, pairs) {
  if (typeof value !== 'string' || !value || !pairs.length) return value;
  let out = '';
  let i = 0;
  while (i < value.length) {
    let bestLen = 0;
    let bestTo = null;
    for (const [from, to] of pairs) {
      if (!from || from === to || from.length <= bestLen) continue;
      if (!value.startsWith(from, i)) continue;
      if (!isBounded(value, i, from.length)) continue;
      bestLen = from.length;
      bestTo = to;
    }
    if (!bestLen) {
      out += value[i];
      i += 1;
    } else {
      out += bestTo;
      i += bestLen;
    }
  }
  return out;
}

function remapCopyTree(value, pairs) {
  const cloned = remapDeep(value, []);
  return applyBoundedPairs(cloned, pairs);
}

function applyBoundedPairs(value, pairs) {
  if (typeof value === 'string') return remapStringBounded(value, pairs);
  if (Array.isArray(value)) return value.map((item) => applyBoundedPairs(item, pairs));
  if (value && typeof value === 'object' && !(value instanceof Date) && value._bsontype !== 'ObjectId') {
    for (const key of Object.keys(value)) {
      if (key === 'semanticId' || key === 'semanticIds' || key === 'adminCopy') continue;
      value[key] = applyBoundedPairs(value[key], pairs);
    }
  }
  return value;
}

function collectStrings(value, acc, skipKeys) {
  if (typeof value === 'string') {
    acc.push(value);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectStrings(item, acc, skipKeys));
    return;
  }
  if (value && typeof value === 'object' && !(value instanceof Date) && value._bsontype !== 'ObjectId') {
    for (const [key, nested] of Object.entries(value)) {
      if (skipKeys.has(key)) continue;
      collectStrings(nested, acc, skipKeys);
    }
  }
}

function collectTiemacIds(value) {
  const strings = [];
  collectStrings(value, strings, new Set(['semanticId', 'semanticIds', 'adminCopy']));
  const ids = new Set();
  for (const text of strings) {
    const matches = text.match(TIEMAC_ID_RE) || [];
    matches.forEach((id) => ids.add(id.replace(/[",}]+$/, '')));
    const decoded = tryDecodeB64Url(text);
    if (decoded) ids.add(decoded);
  }
  return [...ids];
}

function addPair(map, from, to) {
  if (!from || !to || from === to) return;
  map.set(String(from), String(to));
}

function addB64Pairs(map, from, to) {
  const rawFrom = Buffer.from(String(from), 'utf8').toString('base64');
  const rawTo = Buffer.from(String(to), 'utf8').toString('base64');
  const urlFrom = rawFrom.replace(/\+/g, '-').replace(/\//g, '_');
  const urlTo = rawTo.replace(/\+/g, '-').replace(/\//g, '_');
  addPair(map, rawFrom, rawTo);
  addPair(map, urlFrom, urlTo);
  addPair(map, rawFrom.replace(/=+$/, ''), rawTo.replace(/=+$/, ''));
  addPair(map, urlFrom.replace(/=+$/, ''), urlTo.replace(/=+$/, ''));
  addPair(map, toUrlSafeB64Always(from), toUrlSafeB64Always(to));
}

function buildCopyContext(source, { targetCompanyId, targetUserId, targetSimulationName }) {
  const srcCompany = String(source.companyID || '');
  const dstCompany = String(targetCompanyId || '');
  const srcUser = String(source.userID || '');
  const dstUser = String(targetUserId || '');
  return {
    srcCompany,
    dstCompany,
    srcUser,
    dstUser,
    srcSanitized: sanitizeString(source.simulationName) || 'default',
    dstSanitized: sanitizeString(targetSimulationName) || 'default',
    srcName: String(source.simulationName || ''),
    dstName: String(targetSimulationName || ''),
  };
}

/**
 * Pairs that rewrite source AAS ids (and their base64url forms) onto the
 * target company, target user, and copy name. Company/user string pairs are
 * taken from Industry Starter's buildIdReplacements; URL pairs are rebuilt
 * because that helper keeps the source simulation name.
 */
function buildCopyReplacementPairs(source, target) {
  const ctx = buildCopyContext(source, target);
  const srcUrls = buildSimulationIdUrls(ctx.srcCompany, ctx.srcName, ctx.srcUser);
  const dstUrls = buildSimulationIdUrls(ctx.dstCompany, ctx.dstName, ctx.dstUser);
  const map = new Map();

  for (const key of Object.keys(srcUrls)) {
    addPair(map, srcUrls[key], dstUrls[key]);
    addB64Pairs(map, srcUrls[key], dstUrls[key]);
  }

  const starter = buildIdReplacements(source, {
    targetCompanyId: ctx.dstCompany,
    targetUserId: ctx.dstUser,
  });
  for (const [from, to] of starter.pairs) {
    if (from === ctx.srcCompany || from === ctx.srcUser) addPair(map, from, to);
  }
  if (ctx.srcCompany !== ctx.dstCompany) addB64Pairs(map, ctx.srcCompany, ctx.dstCompany);
  if (ctx.srcUser !== ctx.dstUser) addB64Pairs(map, ctx.srcUser, ctx.dstUser);

  const tokenFrom = `${ctx.srcCompany}_${ctx.srcSanitized}`;
  const tokenTo = `${ctx.dstCompany}_${ctx.dstSanitized}`;
  addPair(map, tokenFrom, tokenTo);

  for (const id of collectTiemacIds(source)) {
    const mapped = mapTiemacId(id, ctx);
    addPair(map, id, mapped);
    addB64Pairs(map, id, mapped);
  }

  const pairs = [...map.entries()].sort((a, b) => b[0].length - a[0].length);
  return { pairs, dstUrls, ctx, srcUrls };
}

function sourceNeedles(pairs) {
  // Only identifiers that were supposed to change. Shared company/user ids are
  // identical on a same-tenant copy and must remain.
  return (pairs || [])
    .map(([from, to]) => (from && to && from !== to ? from : ''))
    .filter((needle) => needle && needle.length >= 6);
}

function containsBounded(haystack, needle) {
  let from = 0;
  while (from <= haystack.length) {
    const index = haystack.indexOf(needle, from);
    if (index < 0) return false;
    // '=' continues a base64 token, so an unpadded source id is not "still
    // present" just because it is the prefix of the destination's padded form.
    const before = index > 0 ? haystack[index - 1] : '';
    const after = index + needle.length < haystack.length ? haystack[index + needle.length] : '';
    const leftOk = !before || !/[A-Za-z0-9=]/.test(before);
    const rightOk = !after || !/[A-Za-z0-9=]/.test(after);
    if (leftOk && rightOk) return true;
    from = index + 1;
  }
  return false;
}

function assertNoSourceResidue(value, needles) {
  const strings = [];
  collectStrings(value, strings, new Set(['semanticId', 'semanticIds', 'adminCopy']));
  for (const text of strings) {
    for (const needle of needles) {
      if (containsBounded(text, needle)) {
        throw httpError(400, 'Copy still contains a source id, company id, or user id');
      }
    }
  }
}

function assertIdsOwned(value, ctx) {
  const strings = [];
  collectStrings(value, strings, new Set(['semanticId', 'semanticIds', 'adminCopy']));
  for (const text of strings) {
    const matches = text.match(TIEMAC_ID_RE) || [];
    for (const id of matches) {
      if (!idOwnedByTarget(id, ctx)) {
        throw httpError(400, `Edited content contains an id that is not owned by the target: ${id}`);
      }
    }
    const decoded = tryDecodeB64Url(text);
    if (decoded && !idOwnedByTarget(decoded, ctx)) {
      throw httpError(400, 'Edited content contains a base64 id that is not owned by the target');
    }
  }
}

function forceIdentityProperties(value, ctx) {
  if (Array.isArray(value)) {
    value.forEach((item) => forceIdentityProperties(item, ctx));
    return;
  }
  if (!value || typeof value !== 'object' || value instanceof Date || value._bsontype === 'ObjectId') return;
  if (value.idShort === 'companyID' || value.idShort === 'companyId') {
    if (typeof value.value === 'string' || value.value == null || value.value === '') value.value = ctx.dstCompany;
  }
  if (value.idShort === 'userID' || value.idShort === 'userId') {
    if (typeof value.value !== 'object') value.value = ctx.dstUser;
  }
  for (const [key, nested] of Object.entries(value)) {
    if (key === 'semanticId' || key === 'semanticIds' || key === 'adminCopy') continue;
    if ((key === 'companyID' || key === 'companyId') && typeof nested === 'string') value[key] = ctx.dstCompany;
    else if ((key === 'userID' || key === 'userId') && typeof nested === 'string') value[key] = ctx.dstUser;
    else forceIdentityProperties(nested, ctx);
  }
}

function applyCopyDisplayName(metadata, fromName, toName) {
  if (!metadata || !fromName || fromName === toName) return;
  if (metadata.simulationName === fromName) metadata.simulationName = toName;
  const shells = metadata.assetAdministrationShells || metadata.shells || [];
  for (const shell of shells) {
    if (!Array.isArray(shell?.displayName)) continue;
    shell.displayName = shell.displayName.map((entry) => {
      if (entry && entry.text === fromName) return { ...entry, text: toName };
      return entry;
    });
  }
}

function encodedSmids(dstUrls) {
  const encoded = {};
  for (const [field, urlKey] of Object.entries(SMID_FIELD_MAP)) {
    encoded[field] = toUrlSafeB64Always(dstUrls[urlKey]);
  }
  return encoded;
}

async function rehydrateRecord(record) {
  if (!record) return null;
  const plain = record.toObject ? record.toObject() : { ...record };
  if (!plain.payloadFileId) return plain;
  const bundle = await loadPayloadFromGridFS(plain.payloadFileId);
  return {
    ...plain,
    metadata: bundle.metadata ?? plain.metadata ?? null,
    simulationData: bundle.simulationData ?? plain.simulationData ?? [],
    plcs: bundle.plcs ?? plain.plcs ?? [],
  };
}

function shellKey(metadata) {
  if (Array.isArray(metadata?.assetAdministrationShells)) return 'assetAdministrationShells';
  if (Array.isArray(metadata?.shells)) return 'shells';
  return 'assetAdministrationShells';
}

async function basyxResourceExists(collection, id) {
  if (!id) return false;
  const url = `${basyxBase()}/${collection}/${toUrlSafeB64Always(id)}`;
  try {
    const res = await axios.get(url, { timeout: 8000, validateStatus: () => true });
    if (res.status >= 200 && res.status < 300) return true;
    if (res.status === 404) return false;
    return null;
  } catch (err) {
    return null;
  }
}

/**
 * Drop shared shells/submodels that already exist on the target so the
 * gateway's full-document upsert cannot overwrite them. The persisted
 * SimulationHistory still keeps the full package.
 */
async function projectionWithoutExistingShared(content) {
  const metadata = content?.metadata;
  if (!metadata || typeof metadata !== 'object') return { content, omitted: [] };
  const key = shellKey(metadata);
  const shells = Array.isArray(metadata[key]) ? metadata[key] : [];
  const submodels = Array.isArray(metadata.submodels) ? metadata.submodels : [];
  const omitted = [];
  const keepShells = [];
  for (const shell of shells) {
    if (isSharedShellId(shell?.id)) {
      const exists = await basyxResourceExists('shells', shell.id);
      if (exists === true || exists === null) {
        omitted.push(shell.id);
        continue;
      }
    }
    keepShells.push(shell);
  }
  const keepSubs = [];
  for (const submodel of submodels) {
    if (isSharedSubmodelId(submodel?.id)) {
      const exists = await basyxResourceExists('submodels', submodel.id);
      if (exists === true || exists === null) {
        omitted.push(submodel.id);
        continue;
      }
    }
    keepSubs.push(submodel);
  }
  return {
    omitted,
    content: {
      ...content,
      metadata: {
        ...metadata,
        [key]: keepShells,
        submodels: keepSubs,
      },
    },
  };
}

function listFileElements(metadata) {
  const found = [];
  const submodels = Array.isArray(metadata?.submodels) ? metadata.submodels : [];
  for (const submodel of submodels) {
    walkElements(submodel?.submodelElements, [], (element, trail) => {
      found.push({
        submodelId: submodel.id,
        idShorts: trail,
        idShortPath: trail.map((part) => encodeURIComponent(part)).join('.'),
        contentType: element.contentType || 'application/octet-stream',
        value: element.value,
      });
    });
  }
  return found;
}

function walkElements(elements, trail, visit) {
  if (!Array.isArray(elements)) return;
  for (const element of elements) {
    if (!element || typeof element !== 'object') continue;
    const idShort = element.idShort ? String(element.idShort) : '';
    const next = idShort ? trail.concat(idShort) : trail.slice();
    if (element.modelType === 'File') visit(element, next);
    const children = Array.isArray(element.value)
      ? element.value
      : (Array.isArray(element.submodelElements) ? element.submodelElements : null);
    if (children && element.modelType !== 'File') walkElements(children, next, visit);
  }
}

function findFileElement(metadata, submodelId, idShorts) {
  const submodel = (metadata?.submodels || []).find((item) => item && item.id === submodelId);
  if (!submodel) return null;
  let elements = submodel.submodelElements;
  let current = null;
  for (const idShort of idShorts) {
    if (!Array.isArray(elements)) return null;
    current = elements.find((item) => item && item.idShort === idShort);
    if (!current) return null;
    elements = Array.isArray(current.value) ? current.value : current.submodelElements;
  }
  return current;
}

async function copyBasyxFileElements(sourceMetadata, destMetadata, ctx) {
  const result = { copied: 0, skipped: 0, failures: [] };
  const files = listFileElements(sourceMetadata);
  for (const file of files) {
    if (!file.submodelId || isSharedSubmodelId(file.submodelId)) {
      result.skipped += 1;
      continue;
    }
    const destSubmodelId = mapTiemacId(file.submodelId, ctx);
    const sourceUrl = `${basyxBase()}/submodels/${toUrlSafeB64Always(file.submodelId)}/submodel-elements/${file.idShortPath}/attachment`;
    let downloaded;
    try {
      downloaded = await axios.get(sourceUrl, {
        responseType: 'arraybuffer',
        timeout: 20000,
        validateStatus: () => true,
      });
    } catch (err) {
      result.failures.push({ submodelId: file.submodelId, idShortPath: file.idShortPath, error: err.message });
      continue;
    }
    if (downloaded.status === 404 || downloaded.status === 204) {
      result.skipped += 1;
      continue;
    }
    if (downloaded.status < 200 || downloaded.status >= 300) {
      result.failures.push({
        submodelId: file.submodelId,
        idShortPath: file.idShortPath,
        error: `HTTP ${downloaded.status}`,
      });
      continue;
    }
    const bytes = Buffer.from(downloaded.data || []);
    if (!bytes.length) {
      result.skipped += 1;
      continue;
    }
    const contentType = downloaded.headers?.['content-type'] || file.contentType || 'application/octet-stream';
    const filename = `${file.idShorts[file.idShorts.length - 1] || 'document'}`;
    const form = new FormData();
    form.append('file', bytes, { filename, contentType });
    form.append('fileName', filename);
    const destUrl = `${basyxBase()}/submodels/${toUrlSafeB64Always(destSubmodelId)}/submodel-elements/${file.idShortPath}/attachment`;
    try {
      const uploaded = await axios.put(destUrl, form, {
        headers: form.getHeaders(),
        timeout: 20000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        validateStatus: () => true,
      });
      if (uploaded.status < 200 || uploaded.status >= 300) {
        result.failures.push({
          submodelId: destSubmodelId,
          idShortPath: file.idShortPath,
          error: `Upload HTTP ${uploaded.status}`,
        });
        continue;
      }
    } catch (err) {
      result.failures.push({ submodelId: destSubmodelId, idShortPath: file.idShortPath, error: err.message });
      continue;
    }
    const element = findFileElement(destMetadata, destSubmodelId, file.idShorts);
    if (element && element.modelType === 'File') {
      element.contentType = contentType;
      if (!element.value) element.value = filename;
    }
    result.copied += 1;
  }
  if (result.failures.length) {
    const err = httpError(502, `Failed to copy ${result.failures.length} BaSyx file attachment(s)`);
    err.details = result;
    throw err;
  }
  return result;
}

function buildAdminCopyMetadata(source, actor) {
  return {
    sourceSimulationId: String(source._id),
    sourceCompanyId: String(source.companyID || ''),
    sourceUserId: String(source.userID || ''),
    copiedBy: actor.email || '',
    copiedAt: new Date().toISOString(),
  };
}

function buildCanonicalContent(source, targetSimulationName, actor) {
  const { pairs, dstUrls, ctx } = buildCopyReplacementPairs(source, {
    targetCompanyId: targetSimulationName.companyId,
    targetUserId: targetSimulationName.userId,
    targetSimulationName: targetSimulationName.name,
  });
  const remapped = remapCopyTree({
    metadata: source.metadata || {},
    simulationData: source.simulationData || [],
    plcs: source.plcs || [],
    simulationDescription: source.simulationDescription || '',
  }, pairs);
  const metadata = remapped.metadata && typeof remapped.metadata === 'object' ? remapped.metadata : {};
  delete metadata.industryExplorer;
  metadata.adminCopy = buildAdminCopyMetadata(source, actor);
  applyCopyDisplayName(metadata, ctx.srcName, ctx.dstName);
  forceIdentityProperties(metadata, ctx);
  forceIdentityProperties(remapped.simulationData, ctx);
  forceIdentityProperties(remapped.plcs, ctx);

  const content = {
    userID: ctx.dstUser,
    companyID: ctx.dstCompany,
    ...encodedSmids(dstUrls),
    multiplier: source.multiplier,
    productionTime: source.productionTime,
    target: source.target,
    productionTarget: source.productionTarget,
    simulationName: ctx.dstName,
    simulationDescription: remapped.simulationDescription || '',
    metadata,
    simulationData: remapped.simulationData || [],
    plcs: remapped.plcs || [],
    isDraft: false,
    draftName: '',
    status: 'created',
  };
  assertNoSourceResidue(content, sourceNeedles(pairs));
  assertIdsOwned(content, ctx);
  return { content, pairs, dstUrls, ctx };
}

function applyEditedContent(canonical, edited, source, ctx, pairs) {
  if (!edited || typeof edited !== 'object') return canonical.content;
  const next = { ...canonical.content };
  if (Array.isArray(edited.simulationData)) {
    next.simulationData = remapCopyTree(edited.simulationData, pairs);
  }
  if (Array.isArray(edited.plcs)) next.plcs = remapCopyTree(edited.plcs, pairs);
  if (edited.simulationDescription != null) {
    next.simulationDescription = remapStringBounded(String(edited.simulationDescription), pairs);
  }
  for (const field of ['multiplier', 'productionTime', 'target', 'productionTarget']) {
    if (edited[field] != null) next[field] = edited[field];
  }
  if (edited.metadata && typeof edited.metadata === 'object' && !Array.isArray(edited.metadata)) {
    const metadata = remapCopyTree(edited.metadata, pairs);
    delete metadata.industryExplorer;
    delete metadata.adminCopy;
    if (edited.simulationName && edited.simulationName !== ctx.dstName) {
      const adjust = buildCopyReplacementPairs(
        {
          ...source,
          companyID: ctx.dstCompany,
          userID: ctx.dstUser,
          simulationName: edited.simulationName,
          metadata,
          simulationData: next.simulationData,
          plcs: next.plcs,
        },
        {
          targetCompanyId: ctx.dstCompany,
          targetUserId: ctx.dstUser,
          targetSimulationName: ctx.dstName,
        },
      );
      next.metadata = remapCopyTree(metadata, adjust.pairs);
      next.simulationData = remapCopyTree(next.simulationData, adjust.pairs);
      next.plcs = remapCopyTree(next.plcs, adjust.pairs);
      if (next.simulationDescription) {
        next.simulationDescription = remapStringBounded(next.simulationDescription, adjust.pairs);
      }
    } else {
      next.metadata = metadata;
    }
  }
  next.simulationName = ctx.dstName;
  next.companyID = ctx.dstCompany;
  next.userID = ctx.dstUser;
  Object.assign(next, encodedSmids(canonical.dstUrls));
  next.isDraft = false;
  next.draftName = '';
  next.status = 'created';
  next.metadata = next.metadata && typeof next.metadata === 'object' ? next.metadata : {};
  delete next.metadata.industryExplorer;
  next.metadata.adminCopy = canonical.content.metadata.adminCopy;
  applyCopyDisplayName(next.metadata, ctx.srcName, ctx.dstName);
  forceIdentityProperties(next, ctx);
  assertNoSourceResidue(next, sourceNeedles(pairs));
  assertIdsOwned(next, ctx);
  if (!hasFullAasStructure(next)) {
    throw httpError(400, 'Edited copy is missing AAS shells or submodels');
  }
  return next;
}

async function loadSource(simulationId) {
  if (!simulationId) throw httpError(400, 'sourceSimulationId is required');
  const record = await SimulationHistory.findById(simulationId).lean();
  if (!record) throw httpError(404, 'Scaffolding not found');
  const source = await rehydrateRecord(record);
  if (source.isDraft === true) throw httpError(400, 'Only completed scaffoldings can be copied');
  if (!hasFullAasStructure(source)) {
    throw httpError(400, 'Scaffolding has no AAS shells and submodels');
  }
  return source;
}

async function resolveTarget(targetTenantId, targetUserId) {
  if (!targetTenantId) throw httpError(400, 'targetTenantId is required');
  if (!targetUserId) throw httpError(400, 'targetUserId is required');
  const tenant = await SubscriptionTenant.findById(targetTenantId).lean();
  if (!tenant) throw httpError(404, 'Target tenant not found');
  if (!tenant.companyId) throw httpError(400, 'Target tenant has no company id');
  const member = await SubscriptionTenantUser.findOne({
    tenantId: tenant._id,
    status: 'Active',
    keycloakUserId: String(targetUserId),
  }).lean();
  if (!member) {
    throw httpError(403, 'Target user is not an Active member of the target tenant');
  }
  if (String(member.companyId) !== String(tenant.companyId)) {
    throw httpError(403, 'Target user is not an Active member of the target tenant');
  }
  return {
    tenant,
    member,
    tenantId: String(tenant._id),
    companyId: String(tenant.companyId),
    userId: String(member.keycloakUserId),
  };
}

async function existingCopyNames(companyId, originalName, tenantId) {
  const prefix = `${originalName}_${tenantId}_copy_`;
  const rows = await SimulationHistory.find({
    companyID: String(companyId),
    simulationName: { $regex: `^${escapeRegex(prefix)}\\d+$` },
  }).select('simulationName').lean();
  return rows.map((row) => row.simulationName);
}

async function claimCopyName(originalName, tenantId, companyId, preferred, reserved) {
  const prefix = `${originalName}_${tenantId}_copy_`;
  if (
    preferred
    && String(preferred).startsWith(prefix)
    && /^\d+$/.test(String(preferred).slice(prefix.length))
    && !reserved.includes(preferred)
  ) {
    const taken = await SimulationHistory.exists({ companyID: String(companyId), simulationName: preferred });
    if (!taken) {
      reserved.push(preferred);
      return preferred;
    }
  }
  const names = [...await existingCopyNames(companyId, originalName, tenantId), ...reserved];
  const n = allocateNextCopyNumber(names, originalName, tenantId);
  const name = buildCopyName(originalName, tenantId, n);
  reserved.push(name);
  return name;
}

function summarizeContent(content, source) {
  const shells = content.metadata?.assetAdministrationShells || content.metadata?.shells || [];
  const submodels = content.metadata?.submodels || [];
  return {
    sourceSimulationId: String(source._id),
    sourceSimulationName: source.simulationName,
    sourceCompanyId: String(source.companyID || ''),
    sourceUserId: String(source.userID || ''),
    copyName: content.simulationName,
    simulationDescription: content.simulationDescription || '',
    companyID: content.companyID,
    userID: content.userID,
    simulationSMID: content.simulationSMID,
    companySMID: content.companySMID,
    shellCount: shells.length,
    submodelCount: submodels.length,
    submodelIds: submodels.map((submodel) => submodel.id).filter(Boolean),
    simulationData: content.simulationData || [],
    plcs: content.plcs || [],
    multiplier: content.multiplier,
    productionTime: content.productionTime,
    target: content.target,
    productionTarget: content.productionTarget,
    adminCopy: content.metadata?.adminCopy || null,
  };
}

async function searchScaffoldings({ companyId, userId, q, page = 1, limit = 20 } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const filter = {
    isDraft: { $ne: true },
    $or: [
      { payloadFileId: { $nin: [null, ''] } },
      {
        'metadata.assetAdministrationShells.0': { $exists: true },
        'metadata.submodels.0': { $exists: true },
      },
      {
        'metadata.shells.0': { $exists: true },
        'metadata.submodels.0': { $exists: true },
      },
    ],
  };
  if (companyId) filter.companyID = String(companyId);
  if (userId) filter.userID = String(userId);
  if (q && String(q).trim()) {
    const escaped = escapeRegex(String(q).trim());
    filter.simulationName = { $regex: escaped, $options: 'i' };
  }
  const [total, rows] = await Promise.all([
    SimulationHistory.countDocuments(filter),
    SimulationHistory.find(filter)
      .select('simulationName simulationDescription userID companyID simulationSMID createdAt status isDraft payloadFileId')
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
  ]);
  return {
    items: rows.map((row) => ({
      simulationId: String(row._id),
      simulationName: row.simulationName,
      simulationDescription: row.simulationDescription || '',
      companyId: row.companyID,
      userId: row.userID,
      simulationSMID: row.simulationSMID,
      createdAt: row.createdAt,
      status: row.status || 'created',
      isDraft: false,
      hasFullAas: true,
    })),
    page: safePage,
    limit: safeLimit,
    total,
  };
}

async function previewScaffoldingCopy({ sourceSimulationIds, targetTenantId, targetUserId, actor }) {
  const ids = normalizeIdList(sourceSimulationIds);
  const target = await resolveTarget(targetTenantId, targetUserId);
  const reserved = [];
  const previews = [];
  for (const id of ids) {
    const source = await loadSource(id);
    const copyName = await claimCopyName(
      source.simulationName,
      target.tenantId,
      target.companyId,
      '',
      reserved,
    );
    const canonical = buildCanonicalContent(source, {
      name: copyName,
      companyId: target.companyId,
      userId: target.userId,
    }, actor || {});
    previews.push({
      ...summarizeContent(canonical.content, source),
      targetTenantId: target.tenantId,
      targetCompanyId: target.companyId,
      targetUserId: target.userId,
    });
  }
  return { previews };
}

function normalizeIdList(sourceSimulationIds) {
  const ids = Array.isArray(sourceSimulationIds) ? sourceSimulationIds : [sourceSimulationIds];
  const cleaned = [...new Set(ids.map((id) => String(id || '').trim()).filter(Boolean))];
  if (!cleaned.length) throw httpError(400, 'sourceSimulationIds is required');
  return cleaned;
}

async function rememberAdminCopy(saved, adminCopy) {
  if (!saved || !adminCopy) return saved;
  const metadata = saved.metadata && typeof saved.metadata === 'object' ? { ...saved.metadata } : {};
  if (metadata.adminCopy) return saved;
  saved.metadata = { ...metadata, adminCopy };
  return saved.save();
}

async function finishRuntime(content, actorEmail) {
  const nodered = await startNodeRed(content);
  const vcpps = await ensureCustomerVcpps(content);
  let grafana = { skipped: true, reason: 'no_vcpps' };
  try {
    const { onVcppsCreated } = require('./grafanaOutboxService');
    grafana = await onVcppsCreated({
      companyId: vcpps.payload?.companyId || vcpps.payload?.companyID || content.companyID,
      vcppsId: vcpps.payload?.vcppsId,
      createdByUserId: vcpps.payload?.userId || content.userID,
      actorEmail,
    });
  } catch (err) {
    console.warn('[adminSimulationCopy] Grafana enqueue failed (non-blocking):', err.message);
    grafana = { skipped: false, failed: true, error: err.message };
  }
  return {
    nodered,
    grafana,
    vcppsId: vcpps.payload?.vcppsId || null,
    vcppsCreated: vcpps.created,
  };
}

async function copyOne({ source, target, actor, preferredName, editedContent }) {
  const copyName = await claimCopyName(
    source.simulationName,
    target.tenantId,
    target.companyId,
    preferredName,
    [],
  );
  const canonical = buildCanonicalContent(source, {
    name: copyName,
    companyId: target.companyId,
    userId: target.userId,
  }, actor);
  const content = editedContent
    ? applyEditedContent(canonical, editedContent, source, canonical.ctx, canonical.pairs)
    : canonical.content;
  const projected = await projectionWithoutExistingShared(content);
  const gatewayJob = await projectAndWait(projected.content, content.userID);
  const files = await copyBasyxFileElements(source.metadata, content.metadata, canonical.ctx);
  let saved = await persistSimulationHistory(content);
  saved = await rememberAdminCopy(saved, content.metadata.adminCopy);
  try {
    await recordSimulationCreated(content.companyID);
  } catch (err) {
    console.warn('[adminSimulationCopy] usage counter update failed (non-blocking):', err.message);
  }
  const runtime = await finishRuntime(content, actor.email);
  await writeAudit({
    tenantId: target.tenant._id,
    actorEmail: actor.email,
    actorUserId: actor.userId,
    actorRole: actor.role,
    actionType: 'admin_scaffolding.copied',
    targetEntityType: 'simulation_history',
    targetEntityId: saved._id,
    summary: `Copied scaffolding ${source.simulationName} to ${content.simulationName}`,
    details: {
      sourceSimulationId: String(source._id),
      sourceCompanyId: String(source.companyID || ''),
      sourceUserId: String(source.userID || ''),
      targetCompanyId: content.companyID,
      targetUserId: content.userID,
      simulationName: content.simulationName,
      simulationSMID: content.simulationSMID,
      gatewayJobId: gatewayJob?.jobId || null,
      files,
      sharedOmitted: projected.omitted,
      edited: Boolean(editedContent),
      vcppsId: runtime.vcppsId,
      smartManufacturing: { skipped: true, reason: 'not_a_starter_overlay' },
    },
  });
  return {
    simulationId: String(saved._id),
    simulationName: content.simulationName,
    simulationSMID: content.simulationSMID,
    companyID: content.companyID,
    userID: content.userID,
    adminCopy: content.metadata.adminCopy,
    gatewayJobId: gatewayJob?.jobId || null,
    vcppsId: runtime.vcppsId,
    files,
    sharedOmitted: projected.omitted,
    nodered: runtime.nodered,
    grafana: runtime.grafana,
  };
}

async function copyScaffoldings({
  sourceSimulationIds,
  targetTenantId,
  targetUserId,
  edited,
  actor,
}) {
  const ids = normalizeIdList(sourceSimulationIds);
  const target = await resolveTarget(targetTenantId, targetUserId);
  const editedSourceId = edited?.sourceSimulationId ? String(edited.sourceSimulationId) : '';
  if (editedSourceId && !ids.includes(editedSourceId)) {
    throw httpError(400, 'edited.sourceSimulationId is not part of this copy');
  }
  const results = [];
  for (const id of ids) {
    const source = await loadSource(id);
    const preferredName = editedSourceId === id ? (edited.expectedCopyName || edited.content?.simulationName || '') : '';
    const editedContent = editedSourceId === id ? edited.content : null;
    results.push(await copyOne({
      source,
      target,
      actor: actor || {},
      preferredName,
      editedContent,
    }));
  }
  return { copies: results };
}

module.exports = {
  buildCopyName,
  allocateNextCopyNumber,
  mapTiemacId,
  buildCopyReplacementPairs,
  remapCopyTree,
  listFileElements,
  hasFullAasStructure,
  searchScaffoldings,
  previewScaffoldingCopy,
  copyScaffoldings,
};

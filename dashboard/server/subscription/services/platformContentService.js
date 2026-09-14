const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PlatformContentBundle = require('../models/PlatformContentBundle');
const PlatformContentRevision = require('../models/PlatformContentRevision');
const { writeAudit } = require('./auditService');
const { resolvePrimaryPlatformRole } = require('./platformAdminPermissions');
const { applySeedPatches, normalizePageIcons, applyDeploymentCtaTargets } = require('../seed/platformContentDefaults');
const {
  pageSchema,
  navigationSchema,
  industryExplorerSchema,
  normalizeIndustryExplorer,
  contentSeedSchema,
  parseOrThrow,
} = require('../validation/contentSchemas');

const BUNDLE_KEY = 'default';
const SEED_PATH = path.join(__dirname, '../seed/platformContentSeed.json');

function clone(value) {
  return structuredClone(value);
}

function conflictError(message, currentDraftVersion) {
  const err = new Error(message);
  err.status = 409;
  err.code = 'VERSION_CONFLICT';
  err.currentDraftVersion = currentDraftVersion;
  return err;
}

const LEGACY_NAVIGATION_LABELS = {
  'business-operating-layer': { from: 'Business Operating Layer', to: 'Business Layer' },
};

function normalizeNavigationLabels(navigation) {
  return navigation.map((item) => {
    const patch = LEGACY_NAVIGATION_LABELS[item.id];
    if (patch && item.label === patch.from) {
      return { ...item, label: patch.to };
    }
    return item;
  });
}

function sortNavigation(navigation) {
  return normalizeNavigationLabels([...navigation])
    .filter((item) => item.enabled)
    .sort((a, b) => a.order - b.order)
    .map((item) => (item.type === 'group'
      ? { ...item, children: [...item.children].filter((c) => c.enabled).sort((a, b) => a.order - b.order) }
      : item));
}

function readControlledSeed() {
  const raw = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
  const patched = applySeedPatches(raw);
  if (patched.industryExplorer) {
    patched.industryExplorer = normalizeIndustryExplorer(patched.industryExplorer);
  }
  return parseOrThrow(contentSeedSchema, patched, 'Seed validation failed');
}

async function recordRevision({
  publishedVersion,
  subject,
  slug,
  actorEmail,
  actorRole,
  snapshot,
}) {
  await PlatformContentRevision.create({
    publishedVersion,
    subject,
    slug: slug || '',
    actorEmail,
    actorRole,
    snapshot,
  });
}

async function auditContentAction({
  actorEmail,
  actorRole,
  actionType,
  subject,
  slug,
  summary,
  details,
  ipAddress,
  userAgent,
}) {
  await writeAudit({
    actorEmail,
    actorRole,
    actionType,
    targetEntityType: 'platform_content',
    targetEntityId: slug || subject,
    summary,
    details: details || {},
    ipAddress,
    userAgent,
  });
}

async function ensureInitialized() {
  const existing = await PlatformContentBundle.findOne({ bundleKey: BUNDLE_KEY }).lean();
  if (existing) return existing;
  const seed = readControlledSeed();
  const doc = await PlatformContentBundle.create({
    bundleKey: BUNDLE_KEY,
    schemaVersion: seed.schemaVersion,
    publishedVersion: 1,
    draftVersion: 1,
    published: clone(seed),
    draft: clone(seed),
  });
  await auditContentAction({
    actorEmail: 'system',
    actorRole: 'system',
    actionType: 'platform_content.seed.initialize',
    subject: 'content',
    summary: 'Initialized platform content bundle from controlled seed.',
  });
  return doc.toObject();
}

async function getBundleDoc() {
  await ensureInitialized();
  return PlatformContentBundle.findOne({ bundleKey: BUNDLE_KEY }).lean();
}

async function mutateDraft(mutator, { actorEmail, actorRole, ipAddress, userAgent }) {
  const current = await getBundleDoc();
  const nextDraft = await mutator(clone(current.draft));
  const updated = await PlatformContentBundle.findOneAndUpdate(
    { bundleKey: BUNDLE_KEY, draftVersion: current.draftVersion },
    {
      $set: { draft: nextDraft },
      $inc: { draftVersion: 1 },
    },
    { new: true },
  ).lean();
  if (!updated) {
    const latest = await getBundleDoc();
    throw conflictError(
      'The draft changed after this editor loaded it. Reload before saving.',
      latest?.draftVersion,
    );
  }
  return { previous: current, updated };
}

async function getPublicNavigation() {
  const store = await getBundleDoc();
  return {
    version: store.publishedVersion,
    navigation: sortNavigation(store.published.navigation),
  };
}

async function getPublishedPage(slug) {
  const store = await getBundleDoc();
  const rawPage = store.published.pages[slug];
  if (!rawPage) return null;
  const patchedPages = applyDeploymentCtaTargets({ [slug]: normalizePageIcons(rawPage) });
  const page = patchedPages[slug];
  return {
    version: store.publishedVersion,
    brand: store.published.brand,
    page: {
      ...page,
      cards: [...page.cards].filter((card) => card.enabled).sort((a, b) => a.order - b.order),
    },
  };
}

async function getPublishedIndustryExplorer() {
  const store = await getBundleDoc();
  return {
    version: store.publishedVersion,
    industryExplorer: normalizeIndustryExplorer(store.published.industryExplorer),
  };
}

async function getRecentAudit(limit = 100) {
  const rows = await PlatformContentRevision.find({})
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  return rows.map((row) => ({
    id: String(row._id),
    at: row.createdAt,
    actor: row.actorEmail,
    action: row.subject,
    subject: row.slug || row.subject,
    detail: `Published version ${row.publishedVersion}`,
  }));
}

async function getAdminBundle() {
  const store = await getBundleDoc();
  const draft = clone(store.draft);
  const published = clone(store.published);
  if (draft.pages) {
    draft.pages = applyDeploymentCtaTargets(
      Object.fromEntries(Object.entries(draft.pages).map(([slug, page]) => [slug, normalizePageIcons(page)])),
    );
  }
  if (published.pages) {
    published.pages = applyDeploymentCtaTargets(
      Object.fromEntries(Object.entries(published.pages).map(([slug, page]) => [slug, normalizePageIcons(page)])),
    );
  }
  if (draft.industryExplorer) {
    draft.industryExplorer = normalizeIndustryExplorer(draft.industryExplorer);
  }
  if (published.industryExplorer) {
    published.industryExplorer = normalizeIndustryExplorer(published.industryExplorer);
  }
  return {
    publishedVersion: store.publishedVersion,
    draftVersion: store.draftVersion,
    published,
    draft,
    audit: await getRecentAudit(),
  };
}

async function updateDraftPage(slug, pageInput, expectedDraftVersion, actor, meta = {}) {
  const page = parseOrThrow(
    pageSchema,
    normalizePageIcons(pageInput),
    'Page validation failed',
  );
  if (page.slug !== slug) {
    const err = new Error('Slug in path and payload must match.');
    err.status = 400;
    throw err;
  }
  const current = await getBundleDoc();
  if (current.draftVersion !== expectedDraftVersion) {
    throw conflictError('Draft version conflict. Reload before saving.', current.draftVersion);
  }
  const { updated } = await mutateDraft((draft) => {
    draft.pages[slug] = page;
    return draft;
  }, meta);
  await auditContentAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'platform_content.page.draft.saved',
    subject: 'page',
    slug,
    summary: `Draft page "${slug}" saved as version ${updated.draftVersion}.`,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return updated;
}

async function publishPage(slug, expectedDraftVersion, actor, meta = {}) {
  const current = await getBundleDoc();
  if (current.draftVersion !== expectedDraftVersion) {
    throw conflictError('Draft version conflict. Reload before publishing.', current.draftVersion);
  }
  const page = current.draft.pages[slug];
  if (!page) {
    const err = new Error('Page not found.');
    err.status = 404;
    throw err;
  }
  const validated = parseOrThrow(pageSchema, normalizePageIcons(page), 'Page validation failed');
  const updated = await PlatformContentBundle.findOneAndUpdate(
    { bundleKey: BUNDLE_KEY, draftVersion: expectedDraftVersion },
    {
      $set: {
        'published.pages': {
          ...current.published.pages,
          [slug]: validated,
        },
      },
      $inc: { publishedVersion: 1 },
    },
    { new: true },
  ).lean();
  if (!updated) {
    const latest = await getBundleDoc();
    throw conflictError('Draft version conflict. Reload before publishing.', latest?.draftVersion);
  }
  await recordRevision({
    publishedVersion: updated.publishedVersion,
    subject: 'page.published',
    slug,
    actorEmail: actor.email,
    actorRole: actor.role,
    snapshot: validated,
  });
  await auditContentAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'platform_content.page.published',
    subject: 'page',
    slug,
    summary: `Page "${slug}" published as content version ${updated.publishedVersion}.`,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return updated;
}

async function revertPageDraft(slug, expectedDraftVersion, actor, meta = {}) {
  const current = await getBundleDoc();
  if (current.draftVersion !== expectedDraftVersion) {
    throw conflictError('Draft version conflict. Reload before reverting.', current.draftVersion);
  }
  if (!current.published.pages[slug]) {
    const err = new Error('Published page not found.');
    err.status = 404;
    throw err;
  }
  const { updated } = await mutateDraft((draft) => {
    draft.pages[slug] = clone(current.published.pages[slug]);
    return draft;
  }, meta);
  await auditContentAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'platform_content.page.draft.reverted',
    subject: 'page',
    slug,
    summary: `Draft page "${slug}" restored from published content.`,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return updated;
}

async function updateDraftNavigation(navigationInput, expectedDraftVersion, actor, meta = {}) {
  const navigation = parseOrThrow(navigationSchema, navigationInput, 'Navigation validation failed');
  const current = await getBundleDoc();
  if (current.draftVersion !== expectedDraftVersion) {
    throw conflictError('Draft version conflict. Reload before saving navigation.', current.draftVersion);
  }
  const { updated } = await mutateDraft((draft) => {
    draft.navigation = navigation;
    return draft;
  }, meta);
  await auditContentAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'platform_content.navigation.draft.saved',
    subject: 'navigation',
    summary: `Navigation draft saved as version ${updated.draftVersion}.`,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return updated;
}

async function publishNavigation(expectedDraftVersion, actor, meta = {}) {
  const current = await getBundleDoc();
  if (current.draftVersion !== expectedDraftVersion) {
    throw conflictError('Draft version conflict. Reload before publishing navigation.', current.draftVersion);
  }
  const navigation = parseOrThrow(
    navigationSchema,
    current.draft.navigation,
    'Navigation validation failed',
  );
  const updated = await PlatformContentBundle.findOneAndUpdate(
    { bundleKey: BUNDLE_KEY, draftVersion: expectedDraftVersion },
    {
      $set: { 'published.navigation': navigation },
      $inc: { publishedVersion: 1 },
    },
    { new: true },
  ).lean();
  if (!updated) {
    const latest = await getBundleDoc();
    throw conflictError('Draft version conflict. Reload before publishing navigation.', latest?.draftVersion);
  }
  await recordRevision({
    publishedVersion: updated.publishedVersion,
    subject: 'navigation.published',
    actorEmail: actor.email,
    actorRole: actor.role,
    snapshot: navigation,
  });
  await auditContentAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'platform_content.navigation.published',
    subject: 'navigation',
    summary: `Navigation published as content version ${updated.publishedVersion}.`,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return updated;
}

async function updateDraftIndustryExplorer(explorerInput, expectedDraftVersion, actor, meta = {}) {
  const industryExplorer = parseOrThrow(
    industryExplorerSchema,
    normalizeIndustryExplorer(explorerInput),
    'Industry Explorer validation failed',
  );
  const current = await getBundleDoc();
  if (current.draftVersion !== expectedDraftVersion) {
    throw conflictError('Draft version conflict. Reload before saving Industry Explorer content.', current.draftVersion);
  }
  const { updated } = await mutateDraft((draft) => {
    draft.industryExplorer = industryExplorer;
    return draft;
  }, meta);
  await auditContentAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'platform_content.industry_explorer.draft.saved',
    subject: 'industry_explorer',
    summary: `Industry Explorer draft saved as version ${updated.draftVersion}.`,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return updated;
}

async function revertNavigationDraft(expectedDraftVersion, actor, meta = {}) {
  const current = await getBundleDoc();
  if (current.draftVersion !== expectedDraftVersion) {
    throw conflictError('Draft version conflict. Reload before reverting.', current.draftVersion);
  }
  if (!Array.isArray(current.published.navigation) || !current.published.navigation.length) {
    const err = new Error('Published navigation not found.');
    err.status = 404;
    throw err;
  }
  const { updated } = await mutateDraft((draft) => {
    draft.navigation = clone(current.published.navigation);
    return draft;
  }, meta);
  await auditContentAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'platform_content.navigation.draft.reverted',
    subject: 'navigation',
    summary: 'Navigation draft restored from published content.',
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return updated;
}

async function publishIndustryExplorer(expectedDraftVersion, actor, meta = {}) {
  const current = await getBundleDoc();
  if (current.draftVersion !== expectedDraftVersion) {
    throw conflictError('Draft version conflict. Reload before publishing Industry Explorer content.', current.draftVersion);
  }
  const industryExplorer = parseOrThrow(
    industryExplorerSchema,
    normalizeIndustryExplorer(current.draft.industryExplorer),
    'Industry Explorer validation failed',
  );
  const updated = await PlatformContentBundle.findOneAndUpdate(
    { bundleKey: BUNDLE_KEY, draftVersion: expectedDraftVersion },
    {
      $set: { 'published.industryExplorer': industryExplorer },
      $inc: { publishedVersion: 1 },
    },
    { new: true },
  ).lean();
  if (!updated) {
    const latest = await getBundleDoc();
    throw conflictError('Draft version conflict. Reload before publishing Industry Explorer content.', latest?.draftVersion);
  }
  await recordRevision({
    publishedVersion: updated.publishedVersion,
    subject: 'industry_explorer.published',
    actorEmail: actor.email,
    actorRole: actor.role,
    snapshot: industryExplorer,
  });
  await auditContentAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'platform_content.industry_explorer.published',
    subject: 'industry_explorer',
    summary: `Industry Explorer content published as content version ${updated.publishedVersion}.`,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return updated;
}

async function revertIndustryExplorerDraft(expectedDraftVersion, actor, meta = {}) {
  const current = await getBundleDoc();
  if (current.draftVersion !== expectedDraftVersion) {
    throw conflictError('Draft version conflict. Reload before reverting Industry Explorer content.', current.draftVersion);
  }
  const { updated } = await mutateDraft((draft) => {
    draft.industryExplorer = clone(current.published.industryExplorer);
    return draft;
  }, meta);
  await auditContentAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'platform_content.industry_explorer.draft.reverted',
    subject: 'industry_explorer',
    summary: 'Industry Explorer draft restored from published content.',
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return updated;
}

async function resetDraftToSeed(expectedDraftVersion, actor, meta = {}) {
  const seed = readControlledSeed();
  const current = await getBundleDoc();
  if (current.draftVersion !== expectedDraftVersion) {
    throw conflictError('Draft version conflict. Reload before resetting.', current.draftVersion);
  }
  const { updated } = await mutateDraft(() => clone(seed), meta);
  await auditContentAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'platform_content.draft.reset.seed',
    subject: 'content',
    summary: 'All draft content restored from controlled seed. Published content was not changed.',
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
  });
  return updated;
}

function actorFromRequest(req) {
  return {
    email: req.auth?.email || 'unknown',
    role: resolvePrimaryPlatformRole(req.auth?.roles || []) || 'platform_admin',
  };
}

function requestMeta(req) {
  return {
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  };
}

module.exports = {
  readControlledSeed,
  ensureInitialized,
  getPublicNavigation,
  getPublishedPage,
  getPublishedIndustryExplorer,
  getAdminBundle,
  updateDraftPage,
  publishPage,
  revertPageDraft,
  updateDraftNavigation,
  publishNavigation,
  revertNavigationDraft,
  updateDraftIndustryExplorer,
  publishIndustryExplorer,
  revertIndustryExplorerDraft,
  resetDraftToSeed,
  actorFromRequest,
  requestMeta,
};

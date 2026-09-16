const fs = require('fs');
const path = require('path');
const LandingHomeBundle = require('../models/LandingHomeBundle');
const { writeAudit } = require('./auditService');
const { resolvePrimaryPlatformRole } = require('./platformAdminPermissions');
const {
  landingPageSchema,
  parseOrThrow,
} = require('../validation/landingHomeSchemas');

const BUNDLE_KEY = 'home';
const SEED_PATH = path.join(__dirname, '../seed/landingHomeSeed.json');
const MEDIA_ROOT = path.join(__dirname, '../../../client/public/landing-media');

const DEFAULT_MODULE_ACTIONS = {
  'smart-manufacturing': { href: '/smart-manufacturing', mode: 'internal' },
  'business-layer': { href: '/business-operating-layer/erp', mode: 'internal' },
  'simulations-aas': { href: '/simulations', mode: 'internal' },
  databases: { href: '/dashboard', mode: 'internal' },
  'ai-modeling': { href: '/advanced-simulations', mode: 'internal' },
  visualization: { href: '/visualizations', mode: 'internal' },
};

function clone(value) {
  return structuredClone(value);
}

function conflictError(message, currentRevision) {
  const err = new Error(message);
  err.status = 409;
  err.code = 'REVISION_CONFLICT';
  err.currentRevision = currentRevision;
  return err;
}

function readControlledSeedPage() {
  const raw = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
  return parseOrThrow(landingPageSchema, raw.page, 'Landing home seed validation failed');
}

function applyDeploymentModuleActions(page) {
  const next = clone(page);
  for (const section of next.sections) {
    if (section.type !== 'moduleGrid') continue;
    section.content.cards = section.content.cards.map((card) => {
      const defaults = DEFAULT_MODULE_ACTIONS[card.id];
      if (!defaults || card.action?.href) return card;
      return {
        ...card,
        action: {
          ...card.action,
          href: defaults.href,
          mode: defaults.mode,
        },
      };
    });
  }
  return next;
}

async function auditLandingAction({
  actorEmail,
  actorRole,
  actionType,
  summary,
  details,
  ipAddress,
  userAgent,
}) {
  await writeAudit({
    actorEmail,
    actorRole,
    actionType,
    targetEntityType: 'landing_home',
    targetEntityId: BUNDLE_KEY,
    summary,
    details: details || {},
    ipAddress,
    userAgent,
  });
}

async function syncPublishedModuleActions(existing) {
  if (!existing?.published) return existing;
  const moduleGrid = existing.published.sections?.find((s) => s.type === 'moduleGrid');
  const needsPatch = moduleGrid?.content?.cards?.some((card) => !card.action?.href && DEFAULT_MODULE_ACTIONS[card.id]);
  if (!needsPatch) return existing;

  const published = applyDeploymentModuleActions(existing.published);
  const draft = applyDeploymentModuleActions(existing.draft || existing.published);
  const updated = await LandingHomeBundle.findOneAndUpdate(
    { bundleKey: BUNDLE_KEY },
    { $set: { published, draft }, $inc: { revision: 1 } },
    { new: true },
  ).lean();

  if (updated) {
    await auditLandingAction({
      actorEmail: 'system',
      actorRole: 'system',
      actionType: 'landing_home.deployment.module_actions.sync',
      summary: 'Applied default module card routes to landing home content.',
    });
  }
  return updated || existing;
}

async function ensureInitialized() {
  const existing = await LandingHomeBundle.findOne({ bundleKey: BUNDLE_KEY }).lean();
  if (existing) {
    await syncPublishedModuleActions(existing);
    return LandingHomeBundle.findOne({ bundleKey: BUNDLE_KEY }).lean();
  }

  const seedPage = applyDeploymentModuleActions(readControlledSeedPage());
  const now = new Date();
  const doc = await LandingHomeBundle.create({
    bundleKey: BUNDLE_KEY,
    revision: 1,
    publishedAt: now,
    draft: clone(seedPage),
    published: clone(seedPage),
  });

  await auditLandingAction({
    actorEmail: 'system',
    actorRole: 'system',
    actionType: 'landing_home.seed.initialize',
    summary: 'Initialized landing home bundle from controlled seed.',
  });

  return doc.toObject();
}

async function getBundleDoc() {
  await ensureInitialized();
  return LandingHomeBundle.findOne({ bundleKey: BUNDLE_KEY }).lean();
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
    userAgent: req.get('user-agent') || '',
  };
}

async function getPublishedHome() {
  const bundle = await getBundleDoc();
  return {
    revision: bundle.revision,
    page: bundle.published,
    publishedAt: bundle.publishedAt,
  };
}

async function getAdminHome() {
  const bundle = await getBundleDoc();
  return {
    revision: bundle.revision,
    draft: bundle.draft,
    published: bundle.published,
    publishedAt: bundle.publishedAt,
  };
}

async function saveDraft(page, expectedRevision, req) {
  const parsedPage = parseOrThrow(landingPageSchema, page, 'Landing page validation failed');
  const actor = actorFromRequest(req);
  const meta = requestMeta(req);
  const current = await getBundleDoc();

  if (current.revision !== expectedRevision) {
    throw conflictError('Revision conflict. Reload before saving.', current.revision);
  }

  const nextRevision = current.revision + 1;
  const nextPage = landingPageSchema.parse({
    ...parsedPage,
    slug: BUNDLE_KEY,
    updatedAt: new Date().toISOString(),
    updatedBy: actor.email,
  });

  const updated = await LandingHomeBundle.findOneAndUpdate(
    { bundleKey: BUNDLE_KEY, revision: expectedRevision },
    {
      $set: { draft: nextPage, revision: nextRevision },
    },
    { new: true },
  ).lean();

  if (!updated) {
    const latest = await getBundleDoc();
    throw conflictError('Revision conflict. Reload before saving.', latest?.revision);
  }

  await auditLandingAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'landing_home.draft.save',
    summary: `Saved landing home draft (revision ${nextRevision}).`,
    ...meta,
  });

  return {
    revision: updated.revision,
    draft: updated.draft,
    published: updated.published,
    publishedAt: updated.publishedAt,
  };
}

async function publish(expectedRevision, req) {
  const actor = actorFromRequest(req);
  const meta = requestMeta(req);
  const current = await getBundleDoc();

  if (current.revision !== expectedRevision) {
    throw conflictError('Revision conflict. Reload before publishing.', current.revision);
  }

  const nextRevision = current.revision + 1;
  const now = new Date();
  const published = landingPageSchema.parse({
    ...current.draft,
    updatedAt: now.toISOString(),
    updatedBy: actor.email,
  });

  const updated = await LandingHomeBundle.findOneAndUpdate(
    { bundleKey: BUNDLE_KEY, revision: expectedRevision },
    {
      $set: {
        published,
        draft: published,
        publishedAt: now,
        revision: nextRevision,
      },
    },
    { new: true },
  ).lean();

  if (!updated) {
    const latest = await getBundleDoc();
    throw conflictError('Revision conflict. Reload before publishing.', latest?.revision);
  }

  await auditLandingAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'landing_home.publish',
    summary: `Published landing home content (revision ${nextRevision}).`,
    ...meta,
  });

  return {
    revision: updated.revision,
    draft: updated.draft,
    published: updated.published,
    publishedAt: updated.publishedAt,
  };
}

async function resetDraftFromSeed(req) {
  const actor = actorFromRequest(req);
  const meta = requestMeta(req);
  const current = await getBundleDoc();
  const seedPage = readControlledSeedPage();
  const nextRevision = current.revision + 1;
  const now = new Date().toISOString();
  const draft = landingPageSchema.parse({
    ...seedPage,
    updatedAt: now,
    updatedBy: actor.email,
  });

  const updated = await LandingHomeBundle.findOneAndUpdate(
    { bundleKey: BUNDLE_KEY },
    {
      $set: { draft },
      $inc: { revision: 1 },
    },
    { new: true },
  ).lean();

  await auditLandingAction({
    actorEmail: actor.email,
    actorRole: actor.role,
    actionType: 'landing_home.draft.reset',
    summary: `Reset landing home draft from seed (revision ${updated.revision}). Published content unchanged.`,
    ...meta,
  });

  return {
    revision: updated.revision,
    draft: updated.draft,
    published: updated.published,
    publishedAt: updated.publishedAt,
  };
}

async function listAssets() {
  const listFolder = async (folder) => {
    const dir = path.join(MEDIA_ROOT, folder);
    let names = [];
    try {
      names = await fs.promises.readdir(dir);
    } catch {
      names = [];
    }
    return names
      .filter((name) => !name.startsWith('.'))
      .map((name) => ({
        name,
        url: `/landing-media/${folder}/${name}`,
        folder,
      }));
  };
  return [...await listFolder('seed'), ...await listFolder('uploads')];
}

async function saveUploadedAsset(file) {
  const uploadsDir = path.join(MEDIA_ROOT, 'uploads');
  await fs.promises.mkdir(uploadsDir, { recursive: true });
  const safe = file.originalname.replace(/[^a-zA-Z0-9._-]+/g, '-').toLowerCase();
  const filename = `${Date.now()}-${safe}`;
  const dest = path.join(uploadsDir, filename);
  await fs.promises.writeFile(dest, file.buffer);
  return {
    name: filename,
    url: `/landing-media/uploads/${filename}`,
    folder: 'uploads',
  };
}

module.exports = {
  actorFromRequest,
  requestMeta,
  getPublishedHome,
  getAdminHome,
  saveDraft,
  publish,
  resetDraftFromSeed,
  listAssets,
  saveUploadedAsset,
  readControlledSeedPage,
};

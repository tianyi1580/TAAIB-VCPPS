const { z } = require('zod');

const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Expected a six-digit hex color');
const iconKey = z.string().min(1).max(80);
const localAssetPath = z
  .string()
  .max(240)
  .refine(
    (value) => !value || (value.startsWith('/') && !value.includes('//') && !value.includes('\\')),
    'Local assets must be an absolute path without protocol or backslashes',
  );

const themeSchema = z.object({
  primary: hexColor,
  secondary: hexColor,
  accent: hexColor,
  surface: hexColor,
  surfaceAlt: hexColor,
  border: hexColor,
  text: hexColor,
  muted: hexColor,
});

const cardSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(160),
  body: z.string().min(1).max(700),
  iconSource: z.enum(['asset', 'vector']),
  iconKey,
  iconAsset: localAssetPath.optional().or(z.literal('')),
  tone: z.enum(['blue', 'teal', 'orange', 'neutral']),
  order: z.number().int().min(0).max(999),
  enabled: z.boolean(),
});

const ctaSchema = z.object({
  label: z.string().min(1).max(80),
  kind: z.enum(['external', 'internal']),
  target: z.string().max(2048),
  openInNewTab: z.boolean(),
  enabled: z.boolean(),
  requiresSeparateLogin: z.boolean(),
}).superRefine((cta, ctx) => {
  if (!cta.target) return;
  if (cta.kind === 'internal') {
    if (!cta.target.startsWith('/') || cta.target.includes('//') || cta.target.includes('\\')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['target'],
        message: 'Internal targets must start with / and must not contain // or backslashes',
      });
    }
  }
  if (cta.kind === 'external') {
    try {
      const url = new URL(cta.target);
      if (url.protocol !== 'https:') throw new Error('External targets must use HTTPS');
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['target'],
        message: 'External targets must be a valid HTTPS URL',
      });
    }
  }
});

const pageSchema = z.object({
  id: z.string().min(1).max(120),
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1).max(180),
  subtitle: z.string().min(1).max(320),
  headerSloganLines: z.array(z.string().min(1).max(90)).max(8),
  headerMicroSlogan: z.string().max(120),
  layout: z.object({
    columns: z.number().int().min(1).max(4),
    centerLastRow: z.boolean(),
    maxWidthPx: z.number().int().min(960).max(2400),
  }),
  theme: themeSchema,
  cards: z.array(cardSchema).min(1).max(40),
  summary: z.object({
    title: z.string().min(1).max(180),
    body: z.string().min(1).max(1600),
    iconSource: z.enum(['asset', 'vector']),
    iconKey,
    iconAsset: localAssetPath.optional().or(z.literal('')),
  }),
  cta: ctaSchema,
  footer: z.object({
    ownerText: z.string().min(1).max(140),
    versionText: z.string().min(1).max(120),
    sloganText: z.string().min(1).max(160),
  }),
});

const navItemSchema = z.object({
  id: z.string().min(1).max(120),
  type: z.literal('item'),
  label: z.string().min(1).max(100),
  iconKey,
  route: z.string().startsWith('/'),
  order: z.number().int().min(0).max(999),
  enabled: z.boolean(),
});

const navGroupSchema = z.object({
  id: z.string().min(1).max(120),
  type: z.literal('group'),
  label: z.string().min(1).max(100),
  iconKey,
  order: z.number().int().min(0).max(999),
  enabled: z.boolean(),
  defaultExpanded: z.boolean(),
  children: z.array(navItemSchema).min(1).max(20),
});

const navigationSchema = z.array(z.union([navItemSchema, navGroupSchema])).min(1).max(30);

const explorerOptionSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(160),
});

const explorerPanelSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().min(1).max(160),
  body: z.string().min(1).max(1600),
  tone: z.enum(['blue', 'teal', 'orange', 'neutral']),
  order: z.number().int().min(0).max(999),
  enabled: z.boolean(),
});

function normalizeIndustryExplorer(input = {}) {
  const explorer = { ...input };
  if (!Array.isArray(explorer.summaryPanels) || !explorer.summaryPanels.length) {
    explorer.summaryPanels = [
      {
        id: 'provisioned',
        title: explorer.panels?.provisionedHeading || 'What was provisioned',
        body: explorer.fallbackProvisioned || 'Provisioned starter summary.',
        tone: 'teal',
        order: 1,
        enabled: true,
      },
      {
        id: 'can_do',
        title: explorer.panels?.canDoHeading || 'What you can do',
        body: explorer.fallbackCanDo || 'Explore modules and run baselines.',
        tone: 'blue',
        order: 2,
        enabled: true,
      },
      {
        id: 'locked',
        title: explorer.panels?.lockedHeading || 'What is locked',
        body: explorer.fallbackLocked || 'Upgrade to unlock more.',
        tone: 'neutral',
        order: 3,
        enabled: true,
      },
    ];
  }

  explorer.summaryPanels = [...explorer.summaryPanels]
    .sort((a, b) => a.order - b.order)
    .map((panel, index) => ({ ...panel, order: index + 1 }));

  const byId = Object.fromEntries(explorer.summaryPanels.map((panel) => [panel.id, panel]));
  explorer.fallbackProvisioned = byId.provisioned?.body || explorer.fallbackProvisioned || explorer.summaryPanels[0]?.body || '';
  explorer.fallbackCanDo = byId.can_do?.body || explorer.fallbackCanDo || '';
  explorer.fallbackLocked = byId.locked?.body || explorer.fallbackLocked || '';
  explorer.panels = {
    provisionedHeading: byId.provisioned?.title || explorer.panels?.provisionedHeading || 'What was provisioned',
    canDoHeading: byId.can_do?.title || explorer.panels?.canDoHeading || 'What you can do',
    lockedHeading: byId.locked?.title || explorer.panels?.lockedHeading || 'What is locked',
  };

  if (explorer.guide?.steps?.length) {
    explorer.guide.steps = explorer.guide.steps.map((step, index) => ({
      ...step,
      id: step.id || `guide-step-${index + 1}`,
      body: step.body || '',
    }));
  }

  return explorer;
}

const guideStepSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().min(1).max(160),
  body: z.string().max(800),
  actionLabel: z.string().max(120).optional(),
  actionKey: z.enum(['run_baseline', 'open_intelligence', 'open_smart_manufacturing']).optional(),
});

const industryExplorerSchema = z.object({
  pageKicker: z.string().min(1).max(120),
  defaultTitle: z.string().min(1).max(180),
  summaryPanels: z.array(explorerPanelSchema).min(1).max(12),
  fallbackProvisioned: z.string().min(1).max(1600),
  fallbackCanDo: z.string().min(1).max(1600),
  fallbackLocked: z.string().min(1).max(1600),
  copyLockedMessage: z.string().min(1).max(1600),
  trialExpiredMessage: z.string().min(1).max(800),
  noStartersMessage: z.string().min(1).max(400),
  provisioningMessages: z.object({
    not_selected: z.string().min(1).max(400),
    selected: z.string().min(1).max(400),
    provisioning: z.string().min(1).max(400),
    ready: z.string().min(1).max(400),
    failed: z.string().min(1).max(400),
  }),
  areaOfInterestOptions: z.array(explorerOptionSchema).min(1).max(20),
  roleOptions: z.array(explorerOptionSchema).min(1).max(20),
  panels: z.object({
    provisionedHeading: z.string().min(1).max(120),
    canDoHeading: z.string().min(1).max(120),
    lockedHeading: z.string().min(1).max(120),
  }),
  guide: z.object({
    title: z.string().min(1).max(120),
    subtitle: z.string().min(1).max(400),
    steps: z.array(guideStepSchema).min(1).max(12),
    upgradeHint: z.string().min(1).max(400),
  }),
  actions: z.object({
    saveSelection: z.string().min(1).max(80),
    createStarterPlant: z.string().min(1).max(80),
    runBaseline: z.string().min(1).max(80),
    openIntelligence: z.string().min(1).max(80),
    viewGuide: z.string().min(1).max(80),
    copyCustomize: z.string().min(1).max(120),
    copyHintActive: z.string().min(1).max(200),
    copyHintExpired: z.string().min(1).max(200),
    retry: z.string().min(1).max(40),
    selectPlaceholder: z.string().min(1).max(120),
    areaPlaceholder: z.string().min(1).max(120),
    rolePlaceholder: z.string().min(1).max(80),
    chooseStarterHeading: z.string().min(1).max(120),
  }),
});

const brandSchema = z.object({
  name: z.string().min(1).max(100),
  tagline: z.string().max(160),
  logoUrl: localAssetPath,
  ownerText: z.string().min(1).max(140),
});

const contentSeedSchema = z.object({
  schemaVersion: z.number().int().positive(),
  brand: brandSchema,
  navigation: navigationSchema,
  pages: z.record(z.string(), pageSchema),
  industryExplorer: industryExplorerSchema,
});

const pageUpdateSchema = z.object({
  expectedDraftVersion: z.number().int().positive(),
  page: pageSchema,
});

const navigationUpdateSchema = z.object({
  expectedDraftVersion: z.number().int().positive(),
  navigation: navigationSchema,
});

const industryExplorerUpdateSchema = z.object({
  expectedDraftVersion: z.number().int().positive(),
  industryExplorer: industryExplorerSchema,
});

const brandUpdateSchema = z.object({
  expectedDraftVersion: z.number().int().positive(),
  brand: brandSchema,
});

const publishAllSchema = z.object({
  expectedDraftVersion: z.number().int().positive(),
});

function parseOrThrow(schema, value, label) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const message = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
  const err = new Error(`${label || 'Validation failed'}: ${message}`);
  err.status = 400;
  err.code = 'VALIDATION_ERROR';
  throw err;
}

module.exports = {
  pageSchema,
  brandSchema,
  navigationSchema,
  explorerPanelSchema,
  guideStepSchema,
  industryExplorerSchema,
  normalizeIndustryExplorer,
  contentSeedSchema,
  pageUpdateSchema,
  navigationUpdateSchema,
  industryExplorerUpdateSchema,
  brandUpdateSchema,
  publishAllSchema,
  parseOrThrow,
};

const { z } = require('zod');

const imageAssetSchema = z.object({
  src: z.string().min(1),
  alt: z.string().default(''),
  focalX: z.number().min(0).max(100).default(50),
  focalY: z.number().min(0).max(100).default(50),
});

const actionSchema = z.object({
  label: z.string().default(''),
  href: z.string().default(''),
  mode: z.enum(['internal', 'external', 'anchor', 'none']).default('none'),
  enabled: z.boolean().default(true),
});

const badgeSchema = z.object({
  id: z.string(),
  iconKey: z.string(),
  label: z.string(),
  enabled: z.boolean().default(true),
});

const heroSectionSchema = z.object({
  id: z.string(),
  type: z.literal('hero'),
  order: z.number(),
  enabled: z.boolean(),
  content: z.object({
    titlePrefix: z.string(),
    titleAccent: z.string(),
    subtitle: z.string(),
    body: z.string(),
    image: imageAssetSchema,
    topRightTagline: z.array(z.string()).default([]),
    badges: z.array(badgeSchema),
  }),
});

const splitStorySectionSchema = z.object({
  id: z.string(),
  type: z.literal('splitStory'),
  order: z.number(),
  enabled: z.boolean(),
  content: z.object({
    kicker: z.string(),
    title: z.string(),
    body: z.string(),
    benefits: z.array(z.object({
      id: z.string(),
      iconKey: z.string(),
      label: z.string(),
      enabled: z.boolean().default(true),
    })),
    action: actionSchema,
    pillars: z.array(z.object({
      id: z.string(),
      iconKey: z.string(),
      title: z.string(),
      subtitle: z.string(),
      enabled: z.boolean().default(true),
    })),
    image: imageAssetSchema,
    imageHeadline: z.string(),
    imageTags: z.array(z.string()),
  }),
});

const moduleGridSectionSchema = z.object({
  id: z.string(),
  type: z.literal('moduleGrid'),
  order: z.number(),
  enabled: z.boolean(),
  content: z.object({
    columnsDesktop: z.number().int().min(1).max(6).default(6),
    cards: z.array(z.object({
      id: z.string(),
      title: z.string(),
      description: z.string(),
      image: imageAssetSchema,
      action: actionSchema,
      accent: z.string().default('#f7a600'),
      enabled: z.boolean().default(true),
      order: z.number(),
    })),
  }),
});

const valueBandSectionSchema = z.object({
  id: z.string(),
  type: z.literal('valueBand'),
  order: z.number(),
  enabled: z.boolean(),
  content: z.object({
    kicker: z.string(),
    title: z.string(),
    body: z.string(),
    concepts: z.array(z.object({
      id: z.string(),
      iconKey: z.string(),
      label: z.string(),
      enabled: z.boolean().default(true),
    })),
    leftCallout: z.array(z.string()),
    rightCallout: z.array(z.string()),
    backgroundImage: imageAssetSchema,
  }),
});

const landingSectionSchema = z.discriminatedUnion('type', [
  heroSectionSchema,
  splitStorySectionSchema,
  moduleGridSectionSchema,
  valueBandSectionSchema,
]);

const themeSchema = z.object({
  canvas: z.string(),
  panel: z.string(),
  panelElevated: z.string(),
  panelSoft: z.string(),
  border: z.string(),
  text: z.string(),
  textMuted: z.string(),
  accent: z.string(),
  accentStrong: z.string(),
  accentSoft: z.string(),
  teal: z.string(),
  radiusLg: z.string(),
  radiusMd: z.string(),
  shadow: z.string(),
});

const landingPageSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  theme: themeSchema,
  sections: z.array(landingSectionSchema),
  updatedAt: z.string(),
  updatedBy: z.string(),
});

const saveDraftRequestSchema = z.object({
  expectedRevision: z.number().int().min(0),
  page: landingPageSchema,
});

const publishRequestSchema = z.object({
  expectedRevision: z.number().int().min(0),
});

function parseOrThrow(schema, value, message) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const detail = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  const err = new Error(`${message}: ${detail}`);
  err.status = 400;
  err.code = 'VALIDATION_ERROR';
  throw err;
}

module.exports = {
  landingPageSchema,
  saveDraftRequestSchema,
  publishRequestSchema,
  parseOrThrow,
};

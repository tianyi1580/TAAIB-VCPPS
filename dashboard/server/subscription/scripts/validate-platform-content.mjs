#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const vcppsRoot = path.resolve(here, '../../../..');
const tiemacRoot = path.resolve(here, '../../../../..');
const seedPath = path.join(here, '../seed/platformContentSeed.json');
const iconsRoot = path.join(vcppsRoot, 'dashboard/client/public');
const rendererPath = path.join(
  vcppsRoot,
  'dashboard/client/src/features/platform-content/components/ContentLandingPage.vue',
);
const moduleCardPath = path.join(
  vcppsRoot,
  'dashboard/client/src/features/platform-content/components/ModuleCard.vue',
);

const { applySeedPatches, PLATFORM_CTA_TARGETS } = await import(
  pathToFileURL(path.join(here, '../seed/platformContentDefaults.js')).href
);
const { readControlledSeed } = await import(
  pathToFileURL(path.join(here, '../services/platformContentService.js')).href
);

const rawSeed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
const seed = readControlledSeed();

const failures = [];
const assert = (condition, message) => {
  if (!condition) failures.push(message);
};

assert(seed.schemaVersion === 1, 'schemaVersion must be 1');
assert(seed.pages.erp?.cards?.length === 16, 'ERP must contain 16 seeded containers');
assert(seed.pages.isg?.cards?.length === 16, 'ISG must contain 16 seeded containers');
assert(seed.pages['smart-manufacturing']?.cards?.length === 7, 'Smart Manufacturing must contain 7 seeded containers');
assert(seed.pages.erp.cta.label === 'Login into ERP', 'ERP CTA label mismatch');
assert(seed.pages.isg.cta.label === 'Login into ISG', 'ISG CTA label mismatch');
assert(seed.pages['smart-manufacturing'].cta.label === 'Go to Smart vCPPS', 'Smart Manufacturing CTA label mismatch');
assert(seed.pages.erp.cta.kind === 'external', 'ERP must be an external destination');
assert(seed.pages.isg.cta.kind === 'external', 'ISG must be an external destination');
assert(seed.pages['smart-manufacturing'].cta.kind === 'internal', 'Smart Manufacturing must be an internal destination');
assert(seed.pages.erp.cta.target === PLATFORM_CTA_TARGETS.erp, 'ERP deployment target missing after seed patches');
assert(seed.pages.isg.cta.target === PLATFORM_CTA_TARGETS.isg, 'ISG deployment target missing after seed patches');
assert(
  seed.pages['smart-manufacturing'].cta.target === PLATFORM_CTA_TARGETS.smartManufacturing,
  'Smart Manufacturing deployment target missing after seed patches',
);
assert(rawSeed.pages.erp.cta.target === '', 'Controlled seed JSON must keep blank ERP target before deployment patches');
assert(rawSeed.pages.isg.cta.target === '', 'Controlled seed JSON must keep blank ISG target before deployment patches');

const businessLayer = seed.navigation.find((item) => item.id === 'business-operating-layer');
const smartNav = seed.navigation.find((item) => item.id === 'smart-manufacturing');
assert(businessLayer?.type === 'group', 'Business Operating Layer must be a collapsible group');
assert(businessLayer?.children?.map((x) => x.label).join('|') === 'ERP|ISG', 'Business Operating Layer children must be ERP and ISG');
assert(smartNav?.type === 'item' && smartNav.label === 'Smart Manufacturing', 'Smart Manufacturing navigation item is missing');

for (const [slug, page] of Object.entries(seed.pages)) {
  assert(page.title?.length > 0, `${slug}: title missing`);
  assert(page.subtitle?.length > 0, `${slug}: subtitle missing`);
  const ids = new Set();
  for (const card of page.cards) {
    assert(!ids.has(card.id), `${slug}: duplicate card id ${card.id}`);
    ids.add(card.id);
    assert(card.title?.length > 0 && card.body?.length > 0, `${slug}/${card.id}: text missing`);
    assert(['asset', 'vector'].includes(card.iconSource), `${slug}/${card.id}: iconSource missing`);
    assert(card.iconSource === 'vector', `${slug}/${card.id}: public pages must use Lucide vector icons`);
    if (card.iconAsset?.startsWith('/content-icons/')) {
      const iconFile = path.join(iconsRoot, card.iconAsset.replace(/^\//, ''));
      assert(fs.existsSync(iconFile), `${slug}/${card.id}: seeded icon archive file not found: ${iconFile}`);
    }
    assert(card.iconKey?.length > 0, `${slug}/${card.id}: iconKey missing`);
  }
  assert(page.summary.iconSource === 'vector', `${slug}: summary must use Lucide vector icon`);
  if (page.summary.iconAsset?.startsWith('/content-icons/')) {
    const summaryAsset = path.join(iconsRoot, page.summary.iconAsset.replace(/^\//, ''));
    assert(fs.existsSync(summaryAsset), `${slug}: summary icon archive file not found`);
  }
}

const genericRenderer = fs.readFileSync(rendererPath, 'utf8');
const moduleCard = fs.readFileSync(moduleCardPath, 'utf8');
assert(moduleCard.includes('IconRenderer'), 'ModuleCard must render Lucide vector icons');
assert(!moduleCard.includes('content-card-icon-asset'), 'ModuleCard must not render PNG card icons');
for (const page of Object.values(seed.pages)) {
  assert(!genericRenderer.includes(page.title), `Renderer must not hardcode page title: ${page.title}`);
  for (const card of page.cards.slice(0, 2)) {
    assert(!genericRenderer.includes(card.title), `Renderer must not hardcode card title: ${card.title}`);
  }
}

const requirementsRoot = path.join(tiemacRoot, 'requirements/New/taaib-vcpps-business-layer-smart-manufacturing');
const optionalHandoffFiles = [
  path.join(requirementsRoot, 'README.md'),
  path.join(requirementsRoot, 'docs/DEVELOPER-INTEGRATION.md'),
  path.join(requirementsRoot, 'docs/API.md'),
  path.join(requirementsRoot, 'docs/CONTENT-MODEL.md'),
  path.join(requirementsRoot, 'docs/SECURITY-AND-PRODUCTION.md'),
  path.join(requirementsRoot, 'docs/reference/design-guide.pdf'),
];
let missingHandoffFiles = 0;
for (const required of optionalHandoffFiles) {
  if (fs.existsSync(required)) continue;
  missingHandoffFiles += 1;
  console.warn(`Skipping optional requirements hand-off check (not in repo checkout): ${required}`);
}
if (missingHandoffFiles === optionalHandoffFiles.length) {
  console.warn(
    'Requirements hand-off folder is absent from this checkout; core platform content validation still applies.',
  );
}

if (failures.length) {
  console.error('Platform content validation FAILED:\n');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log('Platform content validation passed.');
console.log(`ERP containers: ${seed.pages.erp.cards.length}`);
console.log(`ISG containers: ${seed.pages.isg.cards.length}`);
console.log(`Smart Manufacturing containers: ${seed.pages['smart-manufacturing'].cards.length}`);
console.log(`ERP CTA: ${seed.pages.erp.cta.target}`);
console.log(`ISG CTA: ${seed.pages.isg.cta.target}`);
console.log(`Smart Manufacturing CTA: ${seed.pages['smart-manufacturing'].cta.target}`);

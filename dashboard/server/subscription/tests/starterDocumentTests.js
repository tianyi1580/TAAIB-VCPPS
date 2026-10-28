/**
 * Starter document publishing — Phase B unit tests (domain + storage; optional Mongo).
 * Run: node subscription/tests/starterDocumentTests.js
 * DB integration: RUN_STARTER_DOC_DB_TESTS=1 MONGODB_URI=... node subscription/tests/starterDocumentTests.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  assessPublicDocument,
  planRevisionActivation,
  toPublicDocument,
} = require('../services/starterDocuments/starterDocumentDomain');
const {
  LinuxManagedDocumentStorage,
  newManagedStorageKey,
} = require('../services/starterDocuments/starterDocumentStorage');
const { storageKeyParts } = require('../services/starterDocuments/starterDocumentIdentifiers');
const { StarterDocumentDomainError } = require('../services/starterDocuments/starterDocumentErrors');

let passed = 0;
let failed = 0;
const pending = [];

function test(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      pending.push(
        result
          .then(() => {
            passed++;
            console.log(`  ✓ ${name}`);
          })
          .catch((err) => {
            failed++;
            console.error(`  ✗ ${name}: ${err.message}`);
          })
      );
      return;
    }
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}: ${err.message}`);
  }
}

console.log('\n=== Starter Document Phase B Tests ===\n');

console.log('Domain policy:');
test('draft document fails public assessment', () => {
  const useCase = {
    id: 'tpl_demo',
    ownerTenantId: 'co1',
    publication: 'published',
    publishedAt: '2026-01-01T00:00:00.000Z',
  };
  const document = {
    id: 'doc1',
    useCaseId: 'tpl_demo',
    ownerTenantId: 'co1',
    publication: 'draft',
    visibility: 'public',
    activeRevisionId: 'rev1',
  };
  const revision = {
    id: 'rev1',
    attachmentId: 'doc1',
    status: 'active',
    scanStatus: 'clean',
    previewStatus: 'ready',
    previewMime: 'application/pdf',
    previewStorageKey: 'previews/00000000-0000-4000-8000-000000000001',
    ordinal: 1,
  };
  const d = assessPublicDocument({ useCase, document, revision });
  assert.strictEqual(d.allowed, false);
  assert.strictEqual(d.reason, 'DOCUMENT_NOT_PUBLISHED');
});

test('published document with ready preview passes public assessment', () => {
  const useCase = {
    id: 'tpl_demo',
    ownerTenantId: 'co1',
    publication: 'published',
    publishedAt: '2026-01-01T00:00:00.000Z',
  };
  const document = {
    id: 'doc1',
    useCaseId: 'tpl_demo',
    ownerTenantId: 'co1',
    title: 'Pack',
    description: '',
    category: 'general',
    sortOrder: 0,
    publication: 'published',
    visibility: 'public',
    activeRevisionId: 'rev1',
  };
  const revision = {
    id: 'rev1',
    attachmentId: 'doc1',
    status: 'active',
    scanStatus: 'clean',
    previewStatus: 'ready',
    previewMime: 'application/pdf',
    previewStorageKey: 'previews/00000000-0000-4000-8000-000000000001',
    ordinal: 1,
  };
  const d = assessPublicDocument({ useCase, document, revision });
  assert.strictEqual(d.allowed, true);
  const pub = toPublicDocument({ useCase, document, revision });
  assert.ok(pub.previewUrl.includes('tpl_demo'));
});

test('planRevisionActivation retires previous active revision', () => {
  const document = {
    id: 'doc1',
    useCaseId: 'tpl_x',
    ownerTenantId: 'co1',
    activeRevisionId: 'rev1',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const previous = {
    id: 'rev1',
    attachmentId: 'doc1',
    status: 'active',
    scanStatus: 'clean',
    previewStatus: 'ready',
    previewMime: 'application/pdf',
    previewStorageKey: 'previews/00000000-0000-4000-8000-000000000001',
    ordinal: 1,
  };
  const candidate = {
    id: 'rev2',
    attachmentId: 'doc1',
    status: 'staged',
    scanStatus: 'clean',
    previewStatus: 'ready',
    previewMime: 'application/pdf',
    previewStorageKey: 'previews/00000000-0000-4000-8000-000000000002',
    ordinal: 2,
  };
  const planned = planRevisionActivation(document, candidate, previous, '2026-02-01T00:00:00.000Z');
  assert.strictEqual(planned.candidate.status, 'active');
  assert.strictEqual(planned.previous.status, 'retired');
  assert.strictEqual(planned.attachment.activeRevisionId, 'rev2');
});

console.log('\nLinux storage:');
test('storage writes immutable original and rejects traversal keys', async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'starter-doc-'));
  const store = await LinuxManagedDocumentStorage.open(root);
  const key = newManagedStorageKey('originals');
  storageKeyParts(key, 'originals');
  async function* body() {
    yield Buffer.from('%PDF-1.4\n');
  }
  const written = await store.putStagedOriginal({ generatedStorageKey: key, input: body(), maxBytes: 1024 });
  assert.ok(written.sha256.length === 64);
  assert.throws(
    () => storageKeyParts('originals/../etc/passwd'),
    (err) => err instanceof StarterDocumentDomainError && err.code === 'INVALID_STORAGE_KEY'
  );
  await fs.promises.rm(root, { recursive: true, force: true });
});

console.log('\nPhase C upload validation:');
const { validateUploadDeclaration } = require('../services/starterDocuments/starterDocumentUploadValidation');
const { attachmentToAdminDto } = require('../services/starterDocuments/starterDocumentAdminDto');

test('rejects path segments in filename', () => {
  assert.throws(
    () => validateUploadDeclaration({
      filename: '../evil.pdf',
      byteLength: 100,
      claimedMime: 'application/pdf',
    }),
    (err) => err.code === 'INVALID_FILENAME'
  );
});

test('rejects mime/extension mismatch', () => {
  assert.throws(
    () => validateUploadDeclaration({
      filename: 'report.pdf',
      byteLength: 100,
      claimedMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    (err) => err.code === 'MIME_MISMATCH'
  );
});

test('admin DTO omits storage keys and sha256', () => {
  const dto = attachmentToAdminDto(
    {
      id: 'att1',
      useCaseId: 'tpl1',
      title: 'T',
      description: '',
      category: 'general',
      sortOrder: 0,
      visibility: 'public',
      publication: 'draft',
      activeRevisionId: null,
      updatedAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    [
      {
        id: 'rev1',
        ordinal: 1,
        originalName: 'a.pdf',
        mime: 'application/pdf',
        sizeBytes: 10,
        sha256: 'abc',
        originalStorageKey: 'originals/secret',
        previewStorageKey: 'previews/secret',
        scanStatus: 'pending',
        previewStatus: 'pending',
        status: 'staged',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]
  );
  const json = JSON.stringify(dto);
  assert.ok(!json.includes('originalStorageKey'));
  assert.ok(!json.includes('previewStorageKey'));
  assert.ok(!json.includes('"sha256"'));
});

console.log('\nPhase E public flag + DTO:');
const {
  isStarterPublicPublishingEnabled,
} = require('../services/starterDocuments/starterDocumentPublicFlag');
const { toPublicDocument: toPublicDocDto } = require('../services/starterDocuments/starterDocumentDomain');

test('public publishing flag defaults off', () => {
  const prev = process.env.STARTER_PUBLIC_PUBLISHING_ENABLED;
  delete process.env.STARTER_PUBLIC_PUBLISHING_ENABLED;
  assert.strictEqual(isStarterPublicPublishingEnabled(), false);
  process.env.STARTER_PUBLIC_PUBLISHING_ENABLED = 'true';
  assert.strictEqual(isStarterPublicPublishingEnabled(), true);
  process.env.STARTER_PUBLIC_PUBLISHING_ENABLED = '0';
  assert.strictEqual(isStarterPublicPublishingEnabled(), false);
  if (prev === undefined) delete process.env.STARTER_PUBLIC_PUBLISHING_ENABLED;
  else process.env.STARTER_PUBLIC_PUBLISHING_ENABLED = prev;
});

test('public document DTO exposes preview URL only', () => {
  const useCase = {
    id: 'tpl_demo',
    ownerTenantId: 'co1',
    publication: 'published',
    publishedAt: '2026-01-01T00:00:00.000Z',
  };
  const document = {
    id: 'doc1',
    useCaseId: 'tpl_demo',
    ownerTenantId: 'co1',
    title: 'Pack',
    description: 'd',
    category: 'general',
    sortOrder: 1,
    publication: 'published',
    visibility: 'public',
    activeRevisionId: 'rev1',
  };
  const revision = {
    id: 'rev1',
    attachmentId: 'doc1',
    status: 'active',
    scanStatus: 'clean',
    previewStatus: 'ready',
    previewMime: 'application/pdf',
    previewStorageKey: 'previews/00000000-0000-4000-8000-000000000001',
    ordinal: 1,
  };
  const dto = toPublicDocDto({ useCase, document, revision });
  assert.strictEqual(dto.previewUrl, '/api/public/starter-use-cases/tpl_demo/documents/doc1/preview');
  assert.strictEqual(dto.mime, 'application/pdf');
  assert.ok(!JSON.stringify(dto).includes('previewStorageKey'));
  assert.ok(!JSON.stringify(dto).includes('sha256'));
});

test('public routes module loads', () => {
  const routes = require('../routes/starterDocumentPublicRoutes');
  assert.ok(routes);
  const svc = require('../services/starterDocuments/starterDocumentPublicService');
  assert.strictEqual(typeof svc.listPublishedUseCases, 'function');
  assert.strictEqual(typeof svc.getPublishedUseCaseDetail, 'function');
  assert.strictEqual(typeof svc.resolvePublicPreview, 'function');
});

console.log('\nPhase F embed security:');
const {
  frameAncestorsCsp,
  getPublicEmbedPolicy,
} = require('../services/starterDocuments/starterDocumentEmbedSecurity');

test('embed CSP includes tiemaccorporation.com by default', () => {
  const prev = process.env.STARTER_PUBLIC_EMBED_ORIGINS;
  delete process.env.STARTER_PUBLIC_EMBED_ORIGINS;
  const csp = frameAncestorsCsp();
  assert.ok(csp.includes("frame-ancestors"));
  assert.ok(csp.includes('https://tiemaccorporation.com'));
  assert.ok(csp.includes("'self'"));
  const policy = getPublicEmbedPolicy();
  assert.ok(policy.allowedOrigins.includes('https://tiemaccorporation.com'));
  if (prev === undefined) delete process.env.STARTER_PUBLIC_EMBED_ORIGINS;
  else process.env.STARTER_PUBLIC_EMBED_ORIGINS = prev;
});

console.log('\nModule wiring:');
test('starterDocuments index exports repository and storage', () => {
  const mod = require('../services/starterDocuments');
  assert.strictEqual(typeof mod.createAttachment, 'function');
  assert.strictEqual(typeof mod.openDocumentStorage, 'function');
  assert.strictEqual(typeof mod.assessPublicDocument, 'function');
});

async function runDbTests() {
  if (process.env.RUN_STARTER_DOC_DB_TESTS !== '1') {
    console.log('\nMongo repository tests: skipped (set RUN_STARTER_DOC_DB_TESTS=1)\n');
    return;
  }
  const mongoose = require('mongoose');
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/taaib_starter_doc_test';
  await mongoose.connect(uri);
  const IndustryUseCaseTemplate = require('../models/IndustryUseCaseTemplate');
  const {
    createAttachment,
    createRevision,
    activateRevision,
    updateRevisionProcessingState,
  } = require('../services/starterDocuments');

  const templateId = `tpl_test_${Date.now()}`;
  await IndustryUseCaseTemplate.create({
    templateId,
    displayName: 'Test Starter',
    sourceCompanyId: 'test-co',
    sourceSimulationId: `sim-${Date.now()}`,
    status: 'active',
    starterPublication: 'published',
    starterPublishedAt: new Date(),
  });

  const attachment = await createAttachment({
    templateId,
    ownerTenantId: 'test-co',
    title: 'Spec',
    createdBySubject: 'test',
  });
  const key = newManagedStorageKey('originals');
  const rev = await createRevision({
    attachmentId: attachment.id,
    originalName: 'spec.pdf',
    mime: 'application/pdf',
    sizeBytes: 12,
    sha256: 'a'.repeat(64),
    originalStorageKey: key,
    createdBySubject: 'test',
  });
  await updateRevisionProcessingState(rev.id, {
    scanStatus: 'clean',
    previewStatus: 'ready',
    previewMime: 'application/pdf',
    previewStorageKey: newManagedStorageKey('previews'),
  });
  const activated = await activateRevision({
    attachmentId: attachment.id,
    revisionId: rev.id,
    expectedAttachmentUpdatedAt: attachment.updatedAt,
  });
  assert.strictEqual(activated.attachment.activeRevisionId, rev.id);
  await IndustryUseCaseTemplate.deleteOne({ templateId });
  await mongoose.disconnect();
  passed++;
  console.log('  ✓ repository activateRevision (Mongo)');
}

Promise.all(pending)
  .then(() => runDbTests())
  .then(() => {
    console.log(`\n${passed} passed, ${failed} failed\n`);
    process.exit(failed > 0 ? 1 : 0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

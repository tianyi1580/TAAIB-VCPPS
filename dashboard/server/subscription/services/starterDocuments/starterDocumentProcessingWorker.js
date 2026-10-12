const { createHash } = require('crypto');
const { StarterDocumentDomainError } = require('./starterDocumentErrors');
const { readBoundedBinary, inspectDocumentBinary, MIME_PDF } = require('./starterDocumentInspection');
const { scanBytes } = require('./starterDocumentClamAv');
const { newManagedStorageKey } = require('./starterDocumentStorage');
const repository = require('./starterDocumentRepository');
const { LinuxManagedDocumentStorage } = require('./starterDocumentStorage');

async function openDocumentStorage() {
  const root = (process.env.STARTER_DOC_STORAGE_ROOT || process.env.STARTER_DOCUMENT_STORAGE_ROOT || '').trim();
  if (!root) {
    throw new StarterDocumentDomainError('STORAGE_NOT_CONFIGURED', 'STARTER_DOC_STORAGE_ROOT is not set');
  }
  return LinuxManagedDocumentStorage.open(root);
}

const WORKER_ID = `starter-doc-${process.pid}`;
const LEASE_MS = Number(process.env.STARTER_DOC_JOB_LEASE_MS || 600000);
let timer = null;

async function renderPreviewBuffer(mime, source) {
  if (mime === MIME_PDF) {
    inspectDocumentBinary(source, mime);
    return source;
  }
  throw new StarterDocumentDomainError('CONVERTER_UNAVAILABLE', 'Office conversion is not configured on this host');
}

async function processNextJob() {
  const storage = await openDocumentStorage();
  const job = await repository.claimNextProcessingJob(WORKER_ID, LEASE_MS);
  if (!job) return { state: 'idle' };

  const rev = job.revision;
  if (rev.scanStatus !== 'pending' || !['pending', 'processing'].includes(rev.previewStatus)) {
    await repository.markProcessingJobFailed(job.claimToken, {
      revisionId: rev.id,
      reason: 'invalid_job_state',
      scanStatus: 'error',
    });
    return { state: 'failed', revisionId: rev.id };
  }

  await repository.updateRevisionProcessingState(rev.id, { previewStatus: 'processing' });

  try {
    const source = await readBoundedBinary(storage.streamOriginalForWorker(rev.originalStorageKey));
    const sha = createHash('sha256').update(source).digest('hex');
    if (source.length !== rev.sizeBytes || sha !== rev.sha256) {
      throw new StarterDocumentDomainError('ORIGINAL_INTEGRITY_FAILURE', 'Stored original checksum/size mismatch');
    }
    inspectDocumentBinary(source, rev.mime);

    const verdict = await scanBytes((async function* () { yield source; })());
    if (verdict === 'infected') {
      await repository.markProcessingJobFailed(job.claimToken, {
        revisionId: rev.id,
        reason: 'malware_detected',
        scanStatus: 'infected',
      });
      return { state: 'failed', revisionId: rev.id, failure: 'infected' };
    }
    if (verdict !== 'clean') {
      throw new StarterDocumentDomainError('SCANNER_INVALID_RESULT', 'Unrecognized scan result');
    }

    const previewBuffer = await renderPreviewBuffer(rev.mime, source);
    const previewKey = newManagedStorageKey('previews');
    async function* previewStream() {
      yield previewBuffer;
    }
    const written = await storage.putPreparedPreview({
      generatedStorageKey: previewKey,
      input: previewStream(),
      maxBytes: 100 * 1024 * 1024,
    });

    await repository.markProcessingJobReady(job.claimToken, {
      revisionId: rev.id,
      originalSha256: sha,
      previewKey,
      previewSha256: written.sha256,
      previewBytes: written.sizeBytes,
    });
    return { state: 'ready', revisionId: rev.id };
  } catch (err) {
    const reason = err.code || err.message || 'processing_failed';
    const scanStatus = err.code === 'MALWARE_FOUND' || reason === 'malware_detected' ? 'infected' : 'error';
    try {
      await repository.markProcessingJobFailed(job.claimToken, {
        revisionId: rev.id,
        reason: String(reason).slice(0, 500),
        scanStatus,
      });
    } catch {
      /* claim may have expired */
    }
    return { state: 'failed', revisionId: rev.id, failure: scanStatus === 'infected' ? 'infected' : 'processing' };
  }
}

function startStarterDocumentProcessingWorker() {
  if (process.env.STARTER_DOC_WORKER_ENABLED === 'false') return;
  if (timer) return;
  const intervalMs = Number(process.env.STARTER_DOC_WORKER_INTERVAL_MS || 15000);
  timer = setInterval(() => {
    processNextJob().catch((err) => {
      console.warn('[starter-doc-worker]', err.message || err);
    });
  }, intervalMs);
  console.log('[starter-doc-worker] started');
}

function stopStarterDocumentProcessingWorker() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = {
  processNextJob,
  startStarterDocumentProcessingWorker,
  stopStarterDocumentProcessingWorker,
};

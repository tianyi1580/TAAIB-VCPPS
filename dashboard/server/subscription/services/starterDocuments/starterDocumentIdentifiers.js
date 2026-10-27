const { StarterDocumentDomainError } = require('./starterDocumentErrors');

const PUBLIC_ID_RE = /^[a-z0-9][a-z0-9_-]{0,127}$/i;

function assertSafePublicId(value) {
  const raw = String(value || '').trim();
  if (!PUBLIC_ID_RE.test(raw) || raw.includes('..') || raw.includes('/') || raw.includes('\\')) {
    throw new StarterDocumentDomainError('INVALID_ID', 'Unsafe public identifier');
  }
  return raw;
}

const UUID_RE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KEY_PATTERN = new RegExp(`^(originals|previews)/(${UUID_RE})$`, 'i');

function newManagedStorageKey(kind) {
  if (kind !== 'originals' && kind !== 'previews') {
    throw new StarterDocumentDomainError('INVALID_STORAGE_KEY', 'Invalid storage kind');
  }
  const { randomUUID } = require('crypto');
  return `${kind}/${randomUUID()}`;
}

function storageKeyParts(key, expectedKind) {
  if (typeof key !== 'string') {
    throw new StarterDocumentDomainError('INVALID_STORAGE_KEY', 'Storage keys are server-issued');
  }
  const found = KEY_PATTERN.exec(key);
  if (!found || (expectedKind && found[1] !== expectedKind)) {
    throw new StarterDocumentDomainError('INVALID_STORAGE_KEY', 'Unsafe or unexpected managed document storage key');
  }
  return { kind: found[1], filename: found[2] };
}

module.exports = {
  assertSafePublicId,
  newManagedStorageKey,
  storageKeyParts,
};

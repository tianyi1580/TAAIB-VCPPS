const domain = require('./starterDocumentDomain');
const storage = require('./starterDocumentStorage');
const repository = require('./starterDocumentRepository');
const useCasePort = require('./starterDocumentUseCasePort');
const { StarterDocumentDomainError } = require('./starterDocumentErrors');

function resolveStorageRoot() {
  return (
    process.env.STARTER_DOC_STORAGE_ROOT
    || process.env.STARTER_DOCUMENT_STORAGE_ROOT
    || ''
  ).trim();
}

async function openDocumentStorage() {
  const root = resolveStorageRoot();
  if (!root) {
    throw new StarterDocumentDomainError('STORAGE_NOT_CONFIGURED', 'STARTER_DOC_STORAGE_ROOT is not set');
  }
  return storage.LinuxManagedDocumentStorage.open(root);
}

module.exports = {
  ...domain,
  ...storage,
  ...repository,
  ...useCasePort,
  StarterDocumentDomainError,
  openDocumentStorage,
  resolveStorageRoot,
};

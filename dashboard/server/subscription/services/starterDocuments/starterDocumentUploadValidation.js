const { StarterDocumentDomainError } = require('./starterDocumentErrors');

const DEFAULT_UPLOAD_PROFILE = Object.freeze({
  maxBytes: 50 * 1024 * 1024,
  allowed: Object.freeze({
    '.pdf': 'application/pdf',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }),
});

function normalizeDisplayLabel(value, maxLen) {
  const trimmed = String(value || '').replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed.length > maxLen) {
    throw new StarterDocumentDomainError('INVALID_FILENAME', 'Invalid display filename');
  }
  return trimmed;
}

function validateUploadDeclaration(input, profile = DEFAULT_UPLOAD_PROFILE) {
  const displayFilename = normalizeDisplayLabel(input.filename, 220);
  if (/[/\\]/.test(displayFilename) || /(^\.|\.\.|[.]$)/.test(displayFilename)) {
    throw new StarterDocumentDomainError('INVALID_FILENAME', 'Provide a simple display filename with no path segments');
  }
  const dot = displayFilename.lastIndexOf('.');
  const extension = dot < 0 ? '' : displayFilename.slice(dot).toLowerCase();
  const expectedMime = profile.allowed[extension];
  if (!expectedMime) {
    throw new StarterDocumentDomainError('UNSUPPORTED_FILE_TYPE', 'Allowed uploads: PDF, DOCX, XLSX');
  }
  const byteLength = Number(input.byteLength);
  if (!Number.isSafeInteger(byteLength) || byteLength <= 0 || byteLength > profile.maxBytes) {
    throw new StarterDocumentDomainError('INVALID_FILE_SIZE', 'Invalid file size or upload limit exceeded');
  }
  if (String(input.claimedMime || '').trim().toLowerCase() !== expectedMime) {
    throw new StarterDocumentDomainError('MIME_MISMATCH', 'Declared content type does not match file extension');
  }
  return { displayFilename, extension, expectedMime, sizeBytes: byteLength };
}

module.exports = {
  DEFAULT_UPLOAD_PROFILE,
  validateUploadDeclaration,
};

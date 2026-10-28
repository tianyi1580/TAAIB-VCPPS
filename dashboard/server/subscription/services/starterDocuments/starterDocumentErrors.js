class StarterDocumentDomainError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StarterDocumentDomainError';
    this.code = code;
  }
}

module.exports = { StarterDocumentDomainError };

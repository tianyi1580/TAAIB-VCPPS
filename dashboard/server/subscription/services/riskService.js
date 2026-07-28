const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'aol.com',
  'icloud.com', 'protonmail.com', 'mail.com', 'yandex.com', 'live.com',
]);

function isFreeEmailDomain(email) {
  const domain = email.split('@')[1]?.toLowerCase();
  return domain ? FREE_EMAIL_DOMAINS.has(domain) : false;
}

function assessRisk(registrationFields) {
  const {
    primaryContactEmail,
    acceptedTerms,
    authorizedRepresentativeConfirmed,
    legalName,
    exportControlConfirmed,
    businessRegistrationNumber,
  } = registrationFields;
  let flag = 'none';
  const notes = [];

  if (primaryContactEmail && isFreeEmailDomain(primaryContactEmail)) {
    flag = 'low';
    notes.push('Free email domain detected');
  }

  if (!legalName || legalName.trim().length < 3) {
    if (flag === 'none') flag = 'low';
    notes.push('Short or missing legal name');
  }

  if (!authorizedRepresentativeConfirmed) {
    flag = flag === 'none' || flag === 'low' ? 'medium' : flag;
    notes.push('Authorized representative not confirmed');
  }

  if (exportControlConfirmed === false) {
    flag = 'medium';
    notes.push('Export control not confirmed');
  }

  // Escalate to high / manual_review when multiple risk signals combine
  const riskSignals = notes.length;
  if (
    !businessRegistrationNumber
    && isFreeEmailDomain(primaryContactEmail || '')
    && !authorizedRepresentativeConfirmed
  ) {
    flag = 'high';
    notes.push('Multiple high-risk signals (free email + no business registration + no authorized rep)');
  } else if (riskSignals >= 3 && flag !== 'high') {
    flag = 'manual_review';
    notes.push('Multiple risk signals — manual review required');
  }

  return { fraudFlag: flag, riskNotes: notes, shouldAutoSuspend: flag === 'high' };
}

module.exports = { assessRisk, isFreeEmailDomain };

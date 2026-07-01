const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'aol.com',
  'icloud.com', 'protonmail.com', 'mail.com', 'yandex.com', 'live.com',
]);

function isFreeEmailDomain(email) {
  const domain = email.split('@')[1]?.toLowerCase();
  return domain ? FREE_EMAIL_DOMAINS.has(domain) : false;
}

function assessRisk(registrationFields) {
  const { primaryContactEmail, acceptedTerms, authorizedRepresentativeConfirmed, legalName } = registrationFields;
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
    if (flag === 'none') flag = 'medium';
    notes.push('Authorized representative not confirmed');
  }

  return { fraudFlag: flag, riskNotes: notes };
}

module.exports = { assessRisk, isFreeEmailDomain };

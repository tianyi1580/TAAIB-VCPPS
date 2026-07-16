/**
 * Keycloak JWT verification via JWKS (signature + issuer + expiry).
 * Set SUBSCRIPTION_JWT_VERIFY=false only for local/emergency decode-only mode.
 */
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const axios = require('axios');

const KEYCLOAK_URL = (process.env.KEYCLOAK_URL || 'https://keycloak.tiemac.com').replace(/\/$/, '');
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM || 'TAAIBRealm';
const KEYCLOAK_ISSUER = process.env.KEYCLOAK_ISSUER || `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`;
const KEYCLOAK_CLIENT_ID = process.env.KEYCLOAK_CLIENT_ID || 'taaib-vcpps-public';
const JWKS_URI = process.env.KEYCLOAK_JWKS_URI
  || `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect/certs`;

const CACHE_TTL_MS = Number(process.env.KEYCLOAK_JWKS_CACHE_MS || 10 * 60 * 1000);

let jwksCache = { keys: null, fetchedAt: 0 };

function isJwtVerifyEnabled() {
  return String(process.env.SUBSCRIPTION_JWT_VERIFY || 'true').toLowerCase() !== 'false';
}

function jwkToPem(jwk) {
  return crypto.createPublicKey({ key: jwk, format: 'jwk' }).export({ type: 'spki', format: 'pem' });
}

async function getJwks() {
  const now = Date.now();
  if (jwksCache.keys && now - jwksCache.fetchedAt < CACHE_TTL_MS) {
    return jwksCache.keys;
  }
  const resp = await axios.get(JWKS_URI, { timeout: 10000 });
  const keys = resp.data?.keys || [];
  if (!keys.length) throw new Error('JWKS returned no keys');
  jwksCache = { keys, fetchedAt: now };
  return keys;
}

function findSigningKey(keys, kid) {
  if (kid) {
    const match = keys.find((k) => k.kid === kid && k.kty === 'RSA');
    if (match) return match;
  }
  return keys.find((k) => k.kty === 'RSA' && (k.use === 'sig' || !k.use)) || keys[0];
}

function assertAuthorizedParty(decoded) {
  const azp = decoded.azp || decoded.client_id;
  if (!azp) return;
  const allowed = String(process.env.KEYCLOAK_ALLOWED_AZP || KEYCLOAK_CLIENT_ID)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.length && !allowed.includes(azp)) {
    throw new Error(`Token azp '${azp}' is not an allowed client`);
  }
}

/**
 * Verify (or decode when verify disabled) a Bearer JWT string.
 * @returns {object} decoded payload
 */
async function verifyAccessToken(token) {
  if (!token) throw new Error('Missing token');

  if (!isJwtVerifyEnabled()) {
    const decoded = jwt.decode(token);
    if (!decoded || typeof decoded !== 'object') throw new Error('Invalid token');
    return decoded;
  }

  const header = jwt.decode(token, { complete: true });
  if (!header?.header) throw new Error('Invalid token header');

  const keys = await getJwks();
  const jwk = findSigningKey(keys, header.header.kid);
  if (!jwk) throw new Error('No matching JWKS signing key');

  const pem = jwkToPem(jwk);
  const decoded = jwt.verify(token, pem, {
    algorithms: ['RS256'],
    issuer: KEYCLOAK_ISSUER,
    clockTolerance: 30,
  });

  assertAuthorizedParty(decoded);
  return decoded;
}

function clearJwksCache() {
  jwksCache = { keys: null, fetchedAt: 0 };
}

module.exports = {
  verifyAccessToken,
  isJwtVerifyEnabled,
  clearJwksCache,
  KEYCLOAK_ISSUER,
  KEYCLOAK_CLIENT_ID,
  JWKS_URI,
};

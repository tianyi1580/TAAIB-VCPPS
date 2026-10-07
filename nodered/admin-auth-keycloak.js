/**
 * Node-RED adminAuth: full editor write only for Keycloak realm role platform_super_admin.
 * Expects oauth2-proxy upstream headers (OAUTH2_PROXY_PASS_ACCESS_TOKEN=true).
 *
 * Tenant uibuilder apps (/preprocessing, /dashboard, /plc-logic) bypass oauth2 in nginx
 * and use http-in routes — not protected by adminAuth.
 */
const ISSUER = process.env.KEYCLOAK_ISSUER_URL || 'https://keycloak.tiemac.com/realms/TAAIBRealm';
const SUPER_ROLE = 'platform_super_admin';
const JWKS_URL = `${ISSUER.replace(/\/$/, '')}/protocol/openid-connect/certs`;

let jwksClient = null;
let jose = null;

function loadJose() {
  if (jose) return jose;
  try {
    // eslint-disable-next-line global-require, import/no-extraneous-dependencies
    jose = require('jose');
    return jose;
  } catch (err) {
    console.warn('[admin-auth-keycloak] jose not installed — adminAuth disabled:', err.message);
    return null;
  }
}

function getJwks() {
  const j = loadJose();
  if (!j) return null;
  if (!jwksClient) {
    jwksClient = j.createRemoteJWKSet(new URL(JWKS_URL));
  }
  return jwksClient;
}

function extractToken(req) {
  const xf = req.headers['x-forwarded-access-token'];
  if (xf && String(xf).trim()) return String(xf).trim();
  const auth = req.headers.authorization || req.headers.Authorization;
  if (auth && String(auth).toLowerCase().startsWith('bearer ')) {
    return String(auth).slice(7).trim();
  }
  return null;
}

function hasSuperAdminRole(payload) {
  const realm = payload?.realm_access?.roles;
  if (Array.isArray(realm) && realm.includes(SUPER_ROLE)) return true;
  const resource = payload?.resource_access || {};
  for (const client of Object.values(resource)) {
    if (client?.roles?.includes(SUPER_ROLE)) return true;
  }
  return false;
}

async function verifyToken(rawToken) {
  const j = loadJose();
  const jwks = getJwks();
  if (!j || !jwks) {
    return null;
  }
  try {
    const { payload } = await j.jwtVerify(rawToken, jwks, {
      issuer: ISSUER,
    });
    return payload;
  } catch (err) {
    console.warn('[admin-auth-keycloak] JWT verify failed:', err.message);
    return null;
  }
}

async function userFromToken(rawToken) {
  const payload = await verifyToken(rawToken);
  if (!payload || !hasSuperAdminRole(payload)) {
    return null;
  }
  const username =
    payload.preferred_username ||
    payload.email ||
    payload.sub ||
    'platform_super_admin';
  return { username: String(username), permissions: '*' };
}

module.exports = {
  type: 'credentials',
  tokens: async function tokens(tokenFromHeader) {
    const raw = tokenFromHeader || null;
    if (!raw) {
      console.warn('[admin-auth-keycloak] no bearer token on admin request');
      return null;
    }
    const user = await userFromToken(raw);
    if (!user) {
      console.warn('[admin-auth-keycloak] token rejected (verify failed or missing platform_super_admin)');
    }
    return user;
  },
  // Passport deserializeUser calls users(username) after tokens() succeeded.
  // Returning null here clears the session and forces the Node-RED login form.
  users: async function users(username) {
    if (!username) return null;
    return { username: String(username), permissions: '*' };
  },
  // No local username/password — Keycloak via oauth2-proxy only.
  authenticate: async function authenticate() {
    return null;
  },
};

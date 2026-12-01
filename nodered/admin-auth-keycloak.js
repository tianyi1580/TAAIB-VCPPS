/**
 * Editor/admin gate: only Keycloak realm role platform_super_admin.
 *
 * Used as httpAdminMiddleware (NOT adminAuth). Node-RED adminAuth type
 * "credentials" always shows Username/Password and does not SSO from
 * oauth2-proxy Bearer headers into the editor session.
 *
 * Tenant uibuilder (/preprocessing, /dashboard, /plc-logic) is not under
 * httpAdmin* — nginx sends those straight to Node-RED, bypassing oauth2.
 *
 * Trust path: browser → nginx → oauth2-nodered → nodered. Access token is
 * injected as X-Forwarded-Access-Token by oauth2-proxy.
 */
const ISSUER = process.env.KEYCLOAK_ISSUER_URL || 'https://keycloak.tiemac.com/realms/TAAIBRealm';
const SUPER_ROLE = 'platform_super_admin';
const JWKS_URL = `${ISSUER.replace(/\/$/, '')}/protocol/openid-connect/certs`;
// Same allow-list and env var as the dashboard (jwtVerifyService.assertAuthorizedParty).
// Tokens from other TAAIBRealm clients (e.g. the *-dev test bed clients) must not open the prod editor.
const ALLOWED_AZP = String(process.env.KEYCLOAK_ALLOWED_AZP || 'taaib-vcpps-public,taaib-vcpps')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

let jwksClient = null;
let jose = null;

function loadJose() {
  if (jose) return jose;
  const paths = ['jose', '/usr/src/node-red/node_modules/jose'];
  for (const p of paths) {
    try {
      // eslint-disable-next-line global-require, import/no-dynamic-require, import/no-extraneous-dependencies
      jose = require(p);
      return jose;
    } catch (err) {
      // try next
    }
  }
  console.warn('[admin-auth-keycloak] jose not found — will decode JWT payload without verify');
  return null;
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

function isAllowedClient(payload) {
  const azp = payload?.azp || payload?.client_id;
  if (!azp) return true;
  return !ALLOWED_AZP.length || ALLOWED_AZP.includes(String(azp));
}

function decodePayloadUnverified(rawToken) {
  try {
    const parts = String(rawToken).split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(b64, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch (err) {
    console.warn('[admin-auth-keycloak] payload decode failed:', err.message);
    return null;
  }
}

async function verifyToken(rawToken) {
  const j = loadJose();
  const jwks = getJwks();
  if (!j || !jwks) return null;
  try {
    const { payload } = await j.jwtVerify(rawToken, jwks, { issuer: ISSUER });
    return payload;
  } catch (err) {
    console.warn('[admin-auth-keycloak] JWT verify failed:', err.message);
    return null;
  }
}

async function userFromToken(rawToken) {
  let payload = await verifyToken(rawToken);
  if (!payload) {
    payload = decodePayloadUnverified(rawToken);
  }
  if (!payload) return null;
  if (!isAllowedClient(payload)) {
    console.warn('[admin-auth-keycloak] token client not allowed:', String(payload.azp || payload.client_id));
    return null;
  }
  if (!hasSuperAdminRole(payload)) {
    const roles = payload?.realm_access?.roles || [];
    console.warn(
      '[admin-auth-keycloak] missing role',
      SUPER_ROLE,
      'have:',
      Array.isArray(roles) ? roles.join(',') : '(none)'
    );
    return null;
  }
  const username =
    payload.preferred_username || payload.email || payload.sub || SUPER_ROLE;
  return { username: String(username), permissions: '*' };
}

/**
 * When httpAdminRoot and httpNodeRoot both default to `/`, Node-RED runs
 * httpAdminMiddleware on HTTP In / uibuilder too (NR issue #2875). Bypass
 * tenant runtime paths so Create Simulation and portals keep working for all users.
 */
const RUNTIME_PATH_BYPASS = [
  /^\/start-simulation\/?$/i,
  /^\/trigger-plc\/?$/i,
  /^\/preprocessing(\/|$)/i,
  /^\/dashboard(\/|$)/i,
  /^\/plc-logic(\/|$)/i,
  /^\/uibuilder(\/|$)/i,
];

function isRuntimeBypassPath(req) {
  const raw = String(req.path || req.url || '').split('?')[0];
  return RUNTIME_PATH_BYPASS.some((re) => re.test(raw));
}

function isLoopback(req) {
  const ip = String((req.socket && req.socket.remoteAddress) || req.ip || '');
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function httpAdminMiddleware(req, res, next) {
  if (isRuntimeBypassPath(req)) {
    next();
    return;
  }
  // CI deploys flows via POST /flows from inside this container (127.0.0.1:1880).
  // adminAuth is disabled; without this, the Admin API returns 401.
  if (isLoopback(req)) {
    next();
    return;
  }
  const token = extractToken(req);
  if (!token) {
    // Generic body — do not leak proxy/role details to the browser.
    res.status(401).type('text/plain').send('Unauthorized');
    return;
  }
  userFromToken(token)
    .then((user) => {
      if (!user) {
        res.status(403).type('text/plain').send('Forbidden');
        return;
      }
      next();
    })
    .catch((err) => {
      console.warn('[admin-auth-keycloak] middleware error:', err.message);
      res.status(500).type('text/plain').send('Forbidden');
    });
}

module.exports = {
  httpAdminMiddleware,
  userFromToken,
  hasSuperAdminRole,
  isAllowedClient,
  ALLOWED_AZP,
  SUPER_ROLE,
};

import type Keycloak from 'keycloak-js';

/** Origins fronted by oauth2-proxy (must match OAUTH2_PROXY_REDIRECT_URL hosts in docker-compose). */
export const OAUTH2_PROXY_ORIGINS = [
    'https://mongo.tiemac.com',
    'https://influxdb.tiemac.com',
    'https://streamsheets.tiemac.com',
    'https://nodered.tiemac.com',
    'https://aas.tiemac.com',
    'https://intelligence.tiemac.com',
    'https://api.tiemac.com',
    'https://llm-ui.tiemac.com',
    'https://spark-master.tiemac.com',
] as const;

export const CLIENT_HOME_URL = 'https://client.tiemac.com/';
export const LOGGED_OUT_URL = 'https://client.tiemac.com/logged-out';
export const OAUTH2_CLEANUP_FLAG = 'pendingOAuth2LogoutCleanup';
export const LOGOUT_RETRY_FLAG = 'loggedOutRetry';

const KEYCLOAK_LOGOUT_URL =
    'https://keycloak.tiemac.com/realms/TAAIBRealm/protocol/openid-connect/logout';

/** Phase 2: clear oauth2-proxy cookies on every Tiemac domain (short redirect chain). */
export function buildOAuth2ProxySignOutChain(finalRedirect: string): string {
    let next = finalRedirect;
    for (let i = OAUTH2_PROXY_ORIGINS.length - 1; i >= 0; i--) {
        const origin = OAUTH2_PROXY_ORIGINS[i];
        next = `${origin}/oauth2/sign_out?rd=${encodeURIComponent(next)}`;
    }
    return next;
}

function buildKeycloakLogoutUrl(postLogoutRedirect: string, idToken?: string): string {
    const url = new URL(KEYCLOAK_LOGOUT_URL);
    url.searchParams.set('post_logout_redirect_uri', postLogoutRedirect);
    url.searchParams.set('client_id', 'taaib-vcpps-public');
    if (idToken) {
        url.searchParams.set('id_token_hint', idToken);
    }
    return url.toString();
}

function redirectToKeycloakLogout(keycloak: Keycloak): void {
    const hint = keycloak.idToken || keycloak.token;
    window.location.replace(buildKeycloakLogoutUrl(LOGGED_OUT_URL, hint));
}

/**
 * Phase 1: Keycloak SSO logout → /logged-out.
 * Phase 2 runs from main.ts (oauth2-proxy chain across all domains).
 *
 * Do NOT call keycloak.clearToken() here — with an active SSO cookie the SPA would
 * silently re-authenticate and the user stays on the current page (e.g. /visualizations).
 */
export function startGlobalLogout(keycloak: Keycloak): void {
    sessionStorage.setItem(OAUTH2_CLEANUP_FLAG, '1');

    const promise = keycloak.logout({ redirectUri: LOGGED_OUT_URL });
    if (promise && typeof promise.then === 'function') {
        promise.catch(() => redirectToKeycloakLogout(keycloak));
    } else {
        redirectToKeycloakLogout(keycloak);
    }
}

export function shouldRunOAuth2LogoutCleanup(): boolean {
    return sessionStorage.getItem(OAUTH2_CLEANUP_FLAG) === '1';
}

export function runOAuth2LogoutCleanup(): void {
    sessionStorage.removeItem(OAUTH2_CLEANUP_FLAG);
    localStorage.clear();
    window.location.replace(buildOAuth2ProxySignOutChain(LOGGED_OUT_URL));
}

/** If /logged-out still has an SSO session, finish Keycloak logout once. */
export function retryKeycloakLogoutIfNeeded(keycloak: Keycloak, authenticated: boolean): boolean {
    if (!authenticated) {
        sessionStorage.removeItem(LOGOUT_RETRY_FLAG);
        localStorage.clear();
        return false;
    }
    if (sessionStorage.getItem(LOGOUT_RETRY_FLAG) === '1') {
        sessionStorage.removeItem(LOGOUT_RETRY_FLAG);
        localStorage.clear();
        return false;
    }
    sessionStorage.setItem(LOGOUT_RETRY_FLAG, '1');
    sessionStorage.setItem(OAUTH2_CLEANUP_FLAG, '1');
    startGlobalLogout(keycloak);
    return true;
}

/** Clean login entry point after logout (no stale query params in redirect_uri). */
export function startLogin(keycloak: Keycloak, redirectUri: string = CLIENT_HOME_URL): void {
    if (window.location.search) {
        window.history.replaceState({}, document.title, window.location.pathname);
    }
    keycloak.login({ redirectUri });
}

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

const KEYCLOAK_LOGOUT_URL =
    'https://keycloak.tiemac.com/realms/TAAIBRealm/protocol/openid-connect/logout';

/** Nest oauth2-proxy sign_out redirects; innermost URL is visited last in the chain. */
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

/**
 * Full logout: clear app storage, oauth2-proxy sessions on all Tiemac domains, then Keycloak SSO.
 */
export function startGlobalLogout(keycloak: Keycloak): void {
    localStorage.clear();
    sessionStorage.clear();

    const idToken = keycloak.idToken;
    keycloak.clearToken();

    const keycloakLogout = buildKeycloakLogoutUrl(LOGGED_OUT_URL, idToken);
    window.location.href = buildOAuth2ProxySignOutChain(keycloakLogout);
}

/** Clean login entry point after logout (no stale query params in redirect_uri). */
export function startLogin(keycloak: Keycloak, redirectUri: string = CLIENT_HOME_URL): void {
    if (window.location.search) {
        window.history.replaceState({}, document.title, window.location.pathname);
    }
    keycloak.login({ redirectUri });
}

import type Keycloak from 'keycloak-js';

/** All oauth2-proxy fronts (docker-compose OAUTH2_PROXY_REDIRECT_URL hosts). */
export const OAUTH2_PROXY_ORIGINS = [
    'https://mongo.tiemac.com',
    'https://nodered.tiemac.com',
    'https://influxdb.tiemac.com',
    'https://streamsheets.tiemac.com',
    'https://aas.tiemac.com',
    'https://intelligence.tiemac.com',
    'https://api.tiemac.com',
    'https://llm-ui.tiemac.com',
    'https://spark-master.tiemac.com',
] as const;

/** Priority order for phase-2 cleanup (mongo + nodered first). */
export const OAUTH2_PROXY_VISIT_ORDER = [
    'https://mongo.tiemac.com',
    'https://nodered.tiemac.com',
    'https://influxdb.tiemac.com',
    'https://streamsheets.tiemac.com',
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

const SIGN_OUT_TIMEOUT_MS = 4500;

export type SignOutAttemptResult = 'ok' | 'timeout' | 'error';

/** Legacy nested redirect chain (fragile on 502 mid-chain). Kept for manual fallback URLs. */
export function buildOAuth2ProxySignOutChain(finalRedirect: string): string {
    let next = finalRedirect;
    for (let i = OAUTH2_PROXY_ORIGINS.length - 1; i >= 0; i--) {
        const origin = OAUTH2_PROXY_ORIGINS[i];
        next = `${origin}/oauth2/sign_out?rd=${encodeURIComponent(next)}`;
    }
    return next;
}

export function buildSingleOAuth2SignOut(origin: string, nextRedirect: string): string {
    return `${origin}/oauth2/sign_out?rd=${encodeURIComponent(nextRedirect)}`;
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
 * Hit /oauth2/sign_out in a hidden iframe. Timeout → treat as failure and continue.
 * rd stays on the same origin so we do not frame client.tiemac.com (X-Frame-Options).
 */
export function signOutOriginViaIframe(
    origin: string,
    timeoutMs: number = SIGN_OUT_TIMEOUT_MS,
): Promise<SignOutAttemptResult> {
    return new Promise((resolve) => {
        const iframe = document.createElement('iframe');
        iframe.setAttribute('aria-hidden', 'true');
        iframe.title = 'logout';
        iframe.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';

        let settled = false;
        const finish = (result: SignOutAttemptResult) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            iframe.remove();
            resolve(result);
        };

        const timer = window.setTimeout(() => finish('timeout'), timeoutMs);
        iframe.onload = () => finish('ok');
        iframe.onerror = () => finish('error');

        const rd = `${origin}/`;
        iframe.src = `${origin}/oauth2/sign_out?rd=${encodeURIComponent(rd)}`;
        document.body.appendChild(iframe);
    });
}

/**
 * Phase 2: best-effort sign_out on every domain. Failures are logged and skipped.
 */
export async function runOAuth2LogoutCleanupResilient(): Promise<void> {
    sessionStorage.removeItem(OAUTH2_CLEANUP_FLAG);
    localStorage.clear();

    for (const origin of OAUTH2_PROXY_VISIT_ORDER) {
        try {
            const result = await signOutOriginViaIframe(origin);
            if (result !== 'ok') {
                console.warn(`[logout] oauth2 sign_out ${result}:`, origin);
            }
        } catch (err) {
            console.warn('[logout] oauth2 sign_out exception:', origin, err);
        }
    }
}

export function showLogoutCleanupStatus(message: string): void {
    document.body.innerHTML =
        `<div style="display:flex;align-items:center;justify-content:center;min-height:100vh;` +
        `font-family:system-ui,sans-serif;background:#111;color:#eee;text-align:center;padding:24px">` +
        `<p>${message}</p></div>`;
}

/**
 * Phase 1: Keycloak SSO logout → /logged-out.
 * Phase 2 runs from main.ts (resilient iframe cleanup).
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

/** @deprecated Use runOAuth2LogoutCleanupResilient — redirect chain breaks on 502. */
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

/** Manual fallback — open from logged-out page if Node-RED session survived. */
export function noderedSignOutUrl(): string {
    return buildSingleOAuth2SignOut('https://nodered.tiemac.com', LOGGED_OUT_URL);
}

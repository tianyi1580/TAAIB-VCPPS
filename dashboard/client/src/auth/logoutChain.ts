import type Keycloak from 'keycloak-js';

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

export const OAUTH2_PROXY_VISIT_ORDER = [...OAUTH2_PROXY_ORIGINS];

export const CLIENT_HOME_URL = 'https://client.tiemac.com/';
export const LOGGED_OUT_URL = 'https://client.tiemac.com/logged-out';
export const OAUTH2_CLEANUP_FLAG = 'pendingOAuth2LogoutCleanup';
export const LOGOUT_CLEANUP_RUNNING_FLAG = 'logoutCleanupRunning';

const KEYCLOAK_LOGOUT_URL =
    'https://keycloak.tiemac.com/realms/TAAIBRealm/protocol/openid-connect/logout';

const SIGN_OUT_TIMEOUT_MS = 2500;

export type SignOutAttemptResult = 'ok' | 'timeout' | 'error';
export type LogoutProgressCallback = (origin: string, result: SignOutAttemptResult) => void;

let dotsTimer: ReturnType<typeof setInterval> | null = null;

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

export function initLogoutCleanupUI(): void {
    document.body.innerHTML = `
<div id="logout-cleanup-root" style="min-height:100vh;background:#111;color:#eee;font-family:system-ui,sans-serif;padding:32px 24px;box-sizing:border-box">
  <div style="max-width:420px;margin:0 auto">
    <p id="logout-cleanup-title" style="font-size:1.1rem;margin:0 0 20px">
      Signing out of all services<span id="logout-dots">.</span>
    </p>
    <ul id="logout-cleanup-log" style="list-style:none;padding:0;margin:0;font-size:0.9rem;line-height:1.8;color:#bbb"></ul>
  </div>
</div>`;

    restartDotsAnimation();
}

function restartDotsAnimation(): void {
    const dotsEl = document.getElementById('logout-dots');
    if (dotsTimer) clearInterval(dotsTimer);
    let n = 0;
    dotsTimer = setInterval(() => {
        if (!dotsEl) return;
        n = (n % 3) + 1;
        dotsEl.textContent = '.'.repeat(n);
    }, 400);
}

export function stopLogoutCleanupUI(): void {
    if (dotsTimer) {
        clearInterval(dotsTimer);
        dotsTimer = null;
    }
}

export function setLogoutCleanupTitle(text: string): void {
    const title = document.getElementById('logout-cleanup-title');
    if (!title) return;
    title.innerHTML = `${text}<span id="logout-dots">.</span>`;
    restartDotsAnimation();
}

export function appendLogoutCleanupLog(origin: string, result: SignOutAttemptResult): void {
    const ul = document.getElementById('logout-cleanup-log');
    if (!ul) return;

    const label = origin.replace('https://', '');
    const li = document.createElement('li');
    if (result === 'ok') {
        li.textContent = `✓ ${label} — signed out`;
        li.style.color = '#8fdf8f';
    } else {
        li.textContent = `— ${label} — skipped (${result})`;
        li.style.color = '#c9a227';
    }
    ul.appendChild(li);
}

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

export async function runOAuth2LogoutCleanupResilient(
    onProgress?: LogoutProgressCallback,
): Promise<void> {
    sessionStorage.removeItem(OAUTH2_CLEANUP_FLAG);
    sessionStorage.setItem(LOGOUT_CLEANUP_RUNNING_FLAG, '1');

    for (const origin of OAUTH2_PROXY_VISIT_ORDER) {
        const label = origin.replace('https://', '');
        setLogoutCleanupTitle(`Signing out ${label}`);

        let result: SignOutAttemptResult = 'error';
        try {
            result = await signOutOriginViaIframe(origin);
            if (result !== 'ok') {
                console.warn(`[logout] oauth2 sign_out ${result}:`, origin);
            }
        } catch (err) {
            console.warn('[logout] oauth2 sign_out exception:', origin, err);
        }
        onProgress?.(origin, result);
    }

    localStorage.clear();
}

export function startGlobalLogout(keycloak: Keycloak): void {
    sessionStorage.setItem(OAUTH2_CLEANUP_FLAG, '1');
    sessionStorage.removeItem(LOGOUT_CLEANUP_RUNNING_FLAG);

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

/** Stale OIDC callback landed on /logged-out — leave immediately (prevents infinite loop). */
export function hasStaleOAuthCallbackOnLoggedOut(): boolean {
    const params = new URLSearchParams(window.location.search);
    return params.has('code') || params.has('session_state') || params.has('state');
}

/**
 * Leave /logged-out with a hard redirect. Never call keycloak.init() on this path.
 */
export function finishLogoutToLogin(): void {
    stopLogoutCleanupUI();
    sessionStorage.removeItem(OAUTH2_CLEANUP_FLAG);
    sessionStorage.removeItem(LOGOUT_CLEANUP_RUNNING_FLAG);
    localStorage.clear();

    setLogoutCleanupTitle('Redirecting to login…');

    window.location.replace(CLIENT_HOME_URL);
}

export function startLogin(keycloak: Keycloak, redirectUri: string = CLIENT_HOME_URL): void {
    if (window.location.search) {
        window.history.replaceState({}, document.title, window.location.pathname);
    }
    keycloak.login({ redirectUri });
}

export function noderedSignOutUrl(): string {
    return buildSingleOAuth2SignOut('https://nodered.tiemac.com', LOGGED_OUT_URL);
}

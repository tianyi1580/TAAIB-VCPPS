import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ToastPlugin from 'vue-toast-notification'
import 'vue-toast-notification/dist/theme-bootstrap.css';
import './style.css'
import './features/platform-content/styles/tokens.css'
import './features/platform-content/styles/content-hub.css'
import './features/landing-home/styles/landing.css'
import App from './App.vue'
import router from './router'
import { registerLandingNavigationHandler } from './features/landing-home'
import keycloak from './auth/keycloak.ts';
import {
    appendLogoutCleanupLog,
    CLIENT_HOME_URL,
    finishLogoutToLogin,
    hasStaleOAuthCallbackOnLoggedOut,
    initLogoutCleanupUI,
    LOGOUT_CLEANUP_RUNNING_FLAG,
    runOAuth2LogoutCleanupResilient,
    setLogoutCleanupTitle,
    shouldRunOAuth2LogoutCleanup,
} from './auth/logoutChain.ts';
import { isPublicNoAuthPath as checkPublicNoAuthPath } from './config/publicPaths';
import axios from "axios";

const urlParams = new URLSearchParams(window.location.search);
const subscriptionId:any = urlParams.get("subscriptionId");
const isLoggedOutPage = window.location.pathname === '/logged-out';

const isPublicNoAuthRoute = checkPublicNoAuthPath(window.location.pathname);

if (window.location.pathname.startsWith('/subscription/verify-email')) {
    const verifyToken = urlParams.get('token');
    if (verifyToken) {
        sessionStorage.setItem('pendingVerificationToken', verifyToken);
    }
}

const isSubscriptionPath = window.location.pathname.startsWith('/subscription/');
const azureToken:any = isSubscriptionPath ? null : urlParams.get('token');

if (azureToken) {
    fetch('https://client.tiemac.com/api/decode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token:azureToken })
    }).catch((err) => console.error('Error fetching subscription:', err));

    localStorage.setItem("aztoken",azureToken);
    localStorage.setItem("subscriptionId",subscriptionId);
    window.history.replaceState({}, document.title, window.location.pathname);
}

/** Attach Keycloak Bearer token to all API calls (dashboard + create-simulation). */
function registerKeycloakAxiosAuth() {
    axios.interceptors.request.use(async (config) => {
        try {
            if (keycloak?.authenticated && keycloak.token) {
                await keycloak.updateToken(30);
                config.headers = config.headers || {};
                // Always overwrite: tenantApi.auth() snapshots the token before refresh.
                config.headers.Authorization = `Bearer ${keycloak.token}`;
            }
        } catch (err) {
            // Do not redirect to login here — that wipes unsaved create-simulation work.
            console.warn('[axios] token refresh failed', err);
            if (keycloak?.token) {
                config.headers = config.headers || {};
                config.headers.Authorization = `Bearer ${keycloak.token}`;
            }
        }
        return config;
    });
}

function mountApp() {
    registerLandingNavigationHandler(async (action) => {
        if (action.mode === 'internal') {
            await router.push(action.href);
            return;
        }
        if (action.mode === 'external') window.open(action.href, '_blank', 'noopener,noreferrer');
    });
    const app = createApp(App);
    app.use(createPinia());
    app.use(router);
    app.use(ToastPlugin);
    app.provide("$keycloak", keycloak);
    app.config.globalProperties.$keycloak = keycloak;
    app.mount('#app');
}

async function verifyUserAndMountApp() {
    const email = keycloak.tokenParsed?.email || keycloak.tokenParsed?.preferred_username;
    const userId = keycloak.tokenParsed?.sub;
    const validRoles = ["level0","level1","level2","level3","level4","level5","Pilot","Full Scale"];
    const platformAdminRoles = [
        "platform_super_admin","platform_subscription_admin","platform_support_admin",
        "platform_billing_admin","platform_access_admin","platform_admin"
    ];
    const roles = keycloak.tokenParsed?.realm_access?.roles || [];
    const userLevel = roles.find((role: string) => validRoles.includes(role));
    const platformAdminRole = roles.find((role: string) => platformAdminRoles.includes(role));

    const response:any = await axios.post('https://client.tiemac.com/api/verifyuser', {
        email, userId, azureToken
    }, {
        headers: { Authorization: `Bearer ${keycloak.token}` },
    });

    // Platform staff skip org registration. Keep the company when this login already has one.
    if (platformAdminRole) {
        localStorage.setItem("user_role", platformAdminRole);
        localStorage.setItem("user_roles", JSON.stringify(roles));
        localStorage.setItem("firstLogin", "false");
        if (response.data?.status && response.data.company?._id) {
            localStorage.setItem("companyID", response.data.company._id);
            localStorage.setItem("companyName", response.data.company.company_name || "");
        } else {
            localStorage.removeItem('companyID');
            localStorage.removeItem('companyName');
        }
        mountApp();
        return;
    }

    if(!response.data.status){
        localStorage.removeItem('companyID');
        localStorage.removeItem('companyName');
        localStorage.setItem("firstLogin","true");
    } else {
        if (userLevel) localStorage.setItem("user_role", userLevel);
        localStorage.setItem("user_roles", JSON.stringify(roles));
        localStorage.setItem("firstLogin","false");
        if(response.data.company){
            localStorage.setItem("companyID",response.data.company._id);
            localStorage.setItem("companyName",response.data.company.company_name);
        }
        // Pending payment / review: land on subscription dashboard, not org register
        const lifecycle = response.data.subscription?.lifecycleStatus;
        if (lifecycle && lifecycle !== 'Active' && !window.location.pathname.startsWith('/subscription/')) {
            sessionStorage.setItem('postLoginRedirect', '/subscription/dashboard');
        }
    }
    mountApp();
}

function initLoggedOutPage() {
    if (window.location.search) {
        window.history.replaceState({}, document.title, window.location.pathname);
    }

    keycloak
        .init({
            onLoad: 'check-sso',
            checkLoginIframe: false,
            responseMode: 'query',
            redirectUri: CLIENT_HOME_URL,
        })
        .then(() => mountApp())
        .catch((error: any) => {
            console.error('Keycloak init on logged-out failed', error);
            mountApp();
        });
}

function initPublicApp() {
    if (window.location.pathname.startsWith('/subscription/verify-email')) {
        const verifyToken = urlParams.get('token');
        if (verifyToken) {
            sessionStorage.setItem('pendingVerificationToken', verifyToken);
        }
    }

    // Public signup/verify must never require Keycloak login.
    mountApp();
}

if (isPublicNoAuthRoute) {
    initPublicApp();
} else if (isLoggedOutPage) {
    // OIDC callback on /logged-out → infinite loop if we init Keycloak here
    if (hasStaleOAuthCallbackOnLoggedOut()) {
        finishLogoutToLogin();
    } else if (shouldRunOAuth2LogoutCleanup()) {
        initLogoutCleanupUI();
        runOAuth2LogoutCleanupResilient((origin, result) => {
            appendLogoutCleanupLog(origin, result);
        })
            .then(() => {
                setLogoutCleanupTitle('Done — redirecting to login');
                window.setTimeout(() => finishLogoutToLogin(), 400);
            })
            .catch((err) => {
                console.error('[logout] oauth2 cleanup failed', err);
                finishLogoutToLogin();
            });
    } else if (sessionStorage.getItem(LOGOUT_CLEANUP_RUNNING_FLAG) === '1') {
        finishLogoutToLogin();
    } else {
        initLoggedOutPage();
    }
} else {
    if (checkPublicNoAuthPath(window.location.pathname)) {
        initPublicApp();
    } else {
    keycloak
        .init({
            onLoad: "login-required",
            checkLoginIframe: false,
            responseMode: "query",
        })
        .then(async(authenticated:boolean) => {
            if (authenticated) {
                registerKeycloakAxiosAuth();
                await verifyUserAndMountApp();
            } else {
                console.warn("User is not authenticated");
            }
        })
        .catch((error:any) => console.error("Keycloak initialization failed", error));
    }
}

import { createApp } from 'vue'
import ToastPlugin from 'vue-toast-notification'
import 'vue-toast-notification/dist/theme-bootstrap.css';
import './style.css'
import App from './App.vue'
import router from './router'
import keycloak from './auth/keycloak.ts';
import axios from "axios";

const urlParams = new URLSearchParams(window.location.search);
const subscriptionId:any = urlParams.get("subscriptionId");

// ── Email verification token rescue ──────────────────────────────────────────
// The verify-email page uses ?token= as its verification token. The Azure SaaS
// handler below also reads ?token= and strips the URL, destroying the verify
// token BEFORE Keycloak runs. Capture and save it to sessionStorage first.
if (window.location.pathname.startsWith('/subscription/verify-email')) {
    const verifyToken = urlParams.get('token');
    if (verifyToken) {
        sessionStorage.setItem('pendingVerificationToken', verifyToken);
    }
}

// ── Azure SaaS token handler ──────────────────────────────────────────────────
// Only treat ?token= as an Azure token when NOT on subscription paths
// (to avoid stealing the email verification token).
const isSubscriptionPath = window.location.pathname.startsWith('/subscription/');
const azureToken:any = isSubscriptionPath ? null : urlParams.get('token');

if (azureToken) {
    fetch('https://client.tiemac.com/api/decode', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ token:azureToken })
    })
        .then((res) => res.json())
        .then((data) => {
            console.log('SaaS Subscription Info:', data);
        })
        .catch((err) => {
            console.error('Error fetching subscription:', err);
        });

    localStorage.setItem("aztoken",azureToken);
    localStorage.setItem("subscriptionId",subscriptionId);
    // Only strip URL when it's actually an Azure token (not a subscription path)
    window.history.replaceState({}, document.title, window.location.pathname);
}

// Initialize Keycloak and wait for authentication
keycloak
    .init({
        onLoad: "login-required",  // Ensures the login page loads
        checkLoginIframe: false,   // Fix iframe login issue
        responseMode: "query",     // Ensures Keycloak returns tokens correctly
    })
    .then(async(authenticated:boolean) => {
        if (authenticated) {

            const email = keycloak.tokenParsed?.email;
            const userId = keycloak.tokenParsed?.sub;

            console.log("Token Parsed:");
            console.log(keycloak.tokenParsed);

            const response:any = await axios.post('https://client.tiemac.com/api/verifyuser', {
                email,
                userId,
                azureToken
            }, {
                headers: {
                    Authorization: `Bearer ${keycloak.token}`,
                },
            });

            //  const isValid = response.data?.valid;


            if(!response.data.status){



                localStorage.setItem("firstLogin","true");
            }else{

                const validRoles = [
                    "level0",
                    "level1",
                    "level2",
                    "level3",
                    "level4",
                    "level5",
                    "Pilot",
                    "Full Scale"
                ];

                // Platform admin roles used by subscription module
                const platformAdminRoles = [
                    "platform_super_admin",
                    "platform_subscription_admin",
                    "platform_support_admin",
                    "platform_billing_admin",
                    "platform_access_admin",
                    "platform_admin"
                ];

                const roles = keycloak.tokenParsed?.realm_access?.roles || [];

                const userLevel = roles.find(role => validRoles.includes(role));
                const platformAdminRole = roles.find(role => platformAdminRoles.includes(role));

                if (userLevel) {
                    localStorage.setItem("user_role", userLevel);
                    console.log("Saved user level:", userLevel);
                } else if (platformAdminRole) {
                    localStorage.setItem("user_role", platformAdminRole);
                    console.log("Saved platform admin role:", platformAdminRole);
                } else {
                    console.warn("No matching user level found in roles.");
                }

                // Store all KC roles for subscription role checks
                localStorage.setItem("user_roles", JSON.stringify(roles));

                localStorage.setItem("firstLogin","false");

                if(response.data.company){

                    localStorage.setItem("companyID",response.data.company._id)
                    localStorage.setItem("companyName",response.data.company.company_name)
                }
            }

            console.log(response);


            const app = createApp(App);
            app.use(router);
            app.use(ToastPlugin);
            app.provide("$keycloak", keycloak); // ✅ Provide Keycloak instance globally

            app.config.globalProperties.$keycloak = keycloak;
            app.mount('#app');





        } else {
            console.warn("User is not authenticated");
        }
    })
    .catch((error:any) => console.error("Keycloak initialization failed", error));

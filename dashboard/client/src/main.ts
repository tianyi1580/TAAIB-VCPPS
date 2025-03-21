import { createApp } from 'vue'
import ToastPlugin from 'vue-toast-notification'
import 'vue-toast-notification/dist/theme-bootstrap.css';
import './style.css'
import App from './App.vue'
import router from './router'
import keycloak from './auth/keycloak.ts';

// Initialize Keycloak and wait for authentication
keycloak
    .init({
        onLoad: 'check-sso', // 👈 Don’t auto-login unless session exists
        checkLoginIframe: false,   // Fix iframe login issue
        responseMode: "query",     // Ensures Keycloak returns tokens correctly
    })
    .then(authenticated => {
        if (authenticated) {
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
    .catch(error => console.error("Keycloak initialization failed", error));

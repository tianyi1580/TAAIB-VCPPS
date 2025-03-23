import { createApp } from 'vue'
import ToastPlugin from 'vue-toast-notification'
import 'vue-toast-notification/dist/theme-bootstrap.css';
import './style.css'
import App from './App.vue'
import router from './router'
import keycloak from './auth/keycloak.ts';
import axios from "axios";

// Initialize Keycloak and wait for authentication
keycloak
    .init({
        onLoad: "login-required",  // Ensures the login page loads
        checkLoginIframe: false,   // Fix iframe login issue
        responseMode: "query",     // Ensures Keycloak returns tokens correctly
    })
    .then(async(authenticated) => {
        if (authenticated) {

            const email = keycloak.tokenParsed?.email;
            const userId = keycloak.tokenParsed?.sub;


            const response:any = await axios.post('https://client.tiemac.com/api/verifyuser', {
                email,
                userId,
            }, {
                headers: {
                    Authorization: `Bearer ${keycloak.token}`,
                },
            });

          //  const isValid = response.data?.valid;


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
    .catch(error => console.error("Keycloak initialization failed", error));

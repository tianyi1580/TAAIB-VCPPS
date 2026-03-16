import Keycloak from "keycloak-js";

const keycloak = new Keycloak({
    url: "https://keycloak.tiemac.com",  // Use Keycloak's container name
    realm: "TAAIBRealm",  // Change this to your Keycloak realm
    clientId: "taaib-vcpps-public",  // Public client for JavaScript SDK
});

export default keycloak;

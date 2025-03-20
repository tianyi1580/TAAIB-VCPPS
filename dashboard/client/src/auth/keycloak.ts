import Keycloak from "keycloak-js";

const keycloak = new Keycloak({
    url: "https://keycloak.tiemac.com",  // Use Keycloak's container name
    realm: "TAAIBRealm",  // Change this to your Keycloak realm
    clientId: "taaib-vcpps",  // Change this to your Keycloak client ID
});

export default keycloak;

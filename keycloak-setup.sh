#!/bin/bash

# Keycloak CLI Configuration Script
# Run this inside the keycloak container

KEYCLOAK_URL="http://localhost:8080"
REALM="TAAIBRealm"
CLIENT_ID="taaib-vcpps"
CLIENT_ID_PUBLIC="taaib-vcpps-public"
CLIENT_SECRET="28ClHN4XBXvfDKN1S9d0lTrHwA8TLHLZ"
CLIENT_ID_GRAFANA="grafana"
GRAFANA_CLIENT_SECRET="Jd6BHrrRFTSYLoKPL2k2ilaV4Fm8TPlU"
GRAFANA_ROOT_URL="https://grafana.tiemac.com"

echo "===== Keycloak Configuration Script ====="

# Login as admin
/opt/keycloak/bin/kcadm.sh config credentials --server $KEYCLOAK_URL --realm master --user admin --password admin

# Check if realm exists, if not create it
echo "Checking realm $REALM..."
/opt/keycloak/bin/kcadm.sh get realms/$REALM > /dev/null 2>&1
if [ $? -ne 0 ]; then
    echo "Creating realm $REALM..."
    /opt/keycloak/bin/kcadm.sh create realms -s realm=$REALM -s enabled=true
else
    echo "Realm $REALM already exists"
fi

# Apply custom login theme (Sign up link on login page)
echo "Setting login theme to taaib-vcpps..."
/opt/keycloak/bin/kcadm.sh update realms/$REALM -s loginTheme=taaib-vcpps

# Session window. Building a simulation is done entirely in the browser, so a 30 minute
# idle timeout ended sessions mid-edit and sent users back to the login page. The client
# warns at 25 minutes and stops refreshing at 30, so the realm must allow a wider window.
echo "Setting session timeouts (idle 60m, max 10h)..."
/opt/keycloak/bin/kcadm.sh update realms/$REALM \
    -s ssoSessionIdleTimeout=3600 \
    -s ssoSessionMaxLifespan=36000 \
    -s accessTokenLifespan=300

# Check if client exists
echo "Checking confidential client $CLIENT_ID (for oauth2-proxy)..."
CLIENT_UUID=$(/opt/keycloak/bin/kcadm.sh get clients -r $REALM --fields id,clientId | grep -B1 "\"clientId\" : \"$CLIENT_ID\"" | grep "\"id\"" | cut -d'"' -f4)

if [ -z "$CLIENT_UUID" ]; then
    echo "Creating confidential client $CLIENT_ID..."
    /opt/keycloak/bin/kcadm.sh create clients -r $REALM \
        -s clientId=$CLIENT_ID \
        -s enabled=true \
        -s clientAuthenticatorType=client-secret \
        -s secret=$CLIENT_SECRET \
        -s publicClient=false \
        -s standardFlowEnabled=true \
        -s directAccessGrantsEnabled=true \
        -s 'redirectUris=["https://aas.tiemac.com/*","https://nodered.tiemac.com/*","https://streamsheets.tiemac.com/*","https://mongo.tiemac.com/*","https://influxdb.tiemac.com/*","https://intelligence.tiemac.com/*","https://api.tiemac.com/*","https://llm-ui.tiemac.com/*","https://spark-master.tiemac.com/*"]' \
        -s 'webOrigins=["https://aas.tiemac.com","https://nodered.tiemac.com","https://streamsheets.tiemac.com","https://mongo.tiemac.com","https://influxdb.tiemac.com","https://intelligence.tiemac.com","https://api.tiemac.com","https://llm-ui.tiemac.com","https://spark-master.tiemac.com"]'
    
    echo "Confidential client created successfully!"
else
    echo "Confidential client already exists with UUID: $CLIENT_UUID"
    echo "Updating confidential client configuration..."
    
    /opt/keycloak/bin/kcadm.sh update clients/$CLIENT_UUID -r $REALM \
        -s enabled=true \
        -s clientAuthenticatorType=client-secret \
        -s secret=$CLIENT_SECRET \
        -s publicClient=false \
        -s standardFlowEnabled=true \
        -s directAccessGrantsEnabled=true \
        -s 'redirectUris=["https://aas.tiemac.com/*","https://nodered.tiemac.com/*","https://streamsheets.tiemac.com/*","https://mongo.tiemac.com/*","https://influxdb.tiemac.com/*","https://intelligence.tiemac.com/*","https://api.tiemac.com/*","https://llm-ui.tiemac.com/*","https://spark-master.tiemac.com/*"]' \
        -s 'webOrigins=["https://aas.tiemac.com","https://nodered.tiemac.com","https://streamsheets.tiemac.com","https://mongo.tiemac.com","https://influxdb.tiemac.com","https://intelligence.tiemac.com","https://api.tiemac.com","https://llm-ui.tiemac.com","https://spark-master.tiemac.com"]'
    
    echo "Confidential client updated successfully!"
fi

# Check if public client exists
echo ""
echo "Checking public client $CLIENT_ID_PUBLIC (for dashboard JavaScript)..."
CLIENT_PUBLIC_UUID=$(/opt/keycloak/bin/kcadm.sh get clients -r $REALM --fields id,clientId | grep -B1 "\"clientId\" : \"$CLIENT_ID_PUBLIC\"" | grep "\"id\"" | cut -d'"' -f4)

if [ -z "$CLIENT_PUBLIC_UUID" ]; then
    echo "Creating public client $CLIENT_ID_PUBLIC..."
    /opt/keycloak/bin/kcadm.sh create clients -r $REALM \
        -s clientId=$CLIENT_ID_PUBLIC \
        -s enabled=true \
        -s publicClient=true \
        -s standardFlowEnabled=true \
        -s directAccessGrantsEnabled=true \
        -s 'redirectUris=["https://client.tiemac.com/*","https://intelligence.tiemac.com/*"]' \
        -s 'webOrigins=["https://client.tiemac.com","https://intelligence.tiemac.com"]' \
        -s 'attributes.post.logout.redirect.uris=https://client.tiemac.com/logged-out'
else
    echo "Public client already exists with UUID: $CLIENT_PUBLIC_UUID"
    echo "Updating public client configuration..."
    
    /opt/keycloak/bin/kcadm.sh update clients/$CLIENT_PUBLIC_UUID -r $REALM \
        -s enabled=true \
        -s publicClient=true \
        -s standardFlowEnabled=true \
        -s directAccessGrantsEnabled=true \
        -s 'redirectUris=["https://client.tiemac.com/*","https://intelligence.tiemac.com/*"]' \
        -s 'webOrigins=["https://client.tiemac.com","https://intelligence.tiemac.com"]' \
        -s 'attributes.post.logout.redirect.uris=https://client.tiemac.com/logged-out'
fi

# Grafana OIDC client (Grafana Generic OAuth — NOT oauth2-proxy)
echo ""
echo "Checking Grafana client $CLIENT_ID_GRAFANA (for Grafana Generic OAuth)..."
CLIENT_GRAFANA_UUID=$(/opt/keycloak/bin/kcadm.sh get clients -r $REALM --fields id,clientId | grep -B1 "\"clientId\" : \"$CLIENT_ID_GRAFANA\"" | grep "\"id\"" | cut -d'"' -f4)

if [ -z "$CLIENT_GRAFANA_UUID" ]; then
    echo "Creating Grafana client $CLIENT_ID_GRAFANA..."
    /opt/keycloak/bin/kcadm.sh create clients -r $REALM \
        -s clientId=$CLIENT_ID_GRAFANA \
        -s enabled=true \
        -s clientAuthenticatorType=client-secret \
        -s secret=$GRAFANA_CLIENT_SECRET \
        -s publicClient=false \
        -s standardFlowEnabled=true \
        -s directAccessGrantsEnabled=false \
        -s 'redirectUris=["'"$GRAFANA_ROOT_URL"'/login/generic_oauth","'"$GRAFANA_ROOT_URL"'/*"]' \
        -s 'webOrigins=["'"$GRAFANA_ROOT_URL"'"]' \
        -s 'attributes.post.logout.redirect.uris='"$GRAFANA_ROOT_URL"'/*'

    echo "Grafana client created successfully!"
else
    echo "Grafana client already exists with UUID: $CLIENT_GRAFANA_UUID"
    echo "Updating Grafana client configuration..."

    /opt/keycloak/bin/kcadm.sh update clients/$CLIENT_GRAFANA_UUID -r $REALM \
        -s enabled=true \
        -s clientAuthenticatorType=client-secret \
        -s secret=$GRAFANA_CLIENT_SECRET \
        -s publicClient=false \
        -s standardFlowEnabled=true \
        -s directAccessGrantsEnabled=false \
        -s 'redirectUris=["'"$GRAFANA_ROOT_URL"'/login/generic_oauth","'"$GRAFANA_ROOT_URL"'/*"]' \
        -s 'webOrigins=["'"$GRAFANA_ROOT_URL"'"]' \
        -s 'attributes.post.logout.redirect.uris='"$GRAFANA_ROOT_URL"'/*'

    echo "Grafana client updated successfully!"
fi

# Enable unmanaged user attributes (Keycloak 24+ defaults to Disabled and silently drops custom attrs)
echo ""
echo "Enabling unmanaged user attributes on realm $REALM..."
/opt/keycloak/bin/kcadm.sh update users/profile -r $REALM -s unmanagedAttributePolicy=ENABLED \
    && echo "unmanagedAttributePolicy=ENABLED" \
    || echo "WARN: could not set unmanagedAttributePolicy (set manually in Realm settings -> General)"

# Add protocol mappers for grafana_org and grafana_role user attributes
echo ""
echo "Setting up Grafana protocol mappers (grafana_org, grafana_role, groups)..."
CLIENT_GRAFANA_UUID=$(/opt/keycloak/bin/kcadm.sh get clients -r $REALM --fields id,clientId | grep -B1 "\"clientId\" : \"$CLIENT_ID_GRAFANA\"" | grep "\"id\"" | cut -d'"' -f4)

for ATTR_NAME in grafana_org grafana_role; do
    EXISTING=$(/opt/keycloak/bin/kcadm.sh get clients/$CLIENT_GRAFANA_UUID/protocol-mappers/models -r $REALM | grep "\"name\" : \"$ATTR_NAME\"" || true)
    if [ -z "$EXISTING" ]; then
        echo "Creating mapper: $ATTR_NAME"
        /opt/keycloak/bin/kcadm.sh create clients/$CLIENT_GRAFANA_UUID/protocol-mappers/models -r $REALM \
            --body '{"name":"'"$ATTR_NAME"'","protocol":"openid-connect","protocolMapper":"oidc-usermodel-attribute-mapper","config":{"user.attribute":"'"$ATTR_NAME"'","claim.name":"'"$ATTR_NAME"'","jsonType.label":"String","id.token.claim":"true","access.token.claim":"true","userinfo.token.claim":"true"}}' \
            && echo "Mapper $ATTR_NAME created." || echo "Mapper $ATTR_NAME create failed (may already exist)."
    else
        echo "Mapper $ATTR_NAME already exists, skipping."
    fi
done

GROUPS_EXISTING=$(/opt/keycloak/bin/kcadm.sh get clients/$CLIENT_GRAFANA_UUID/protocol-mappers/models -r $REALM | grep "\"name\" : \"groups\"" || true)
if [ -z "$GROUPS_EXISTING" ]; then
    /opt/keycloak/bin/kcadm.sh create clients/$CLIENT_GRAFANA_UUID/protocol-mappers/models -r $REALM \
        --body '{"name":"groups","protocol":"openid-connect","protocolMapper":"oidc-group-membership-mapper","config":{"full.path":"true","id.token.claim":"true","access.token.claim":"true","claim.name":"groups","userinfo.token.claim":"true"}}' \
        && echo "Mapper groups created." || echo "Mapper groups create failed."
else
    echo "Mapper groups already exists, skipping."
fi
echo ""
echo "===== Creating User ====="
USER_ID=$(/opt/keycloak/bin/kcadm.sh get users -r $REALM -q username=developer --fields id | grep "\"id\"" | cut -d'"' -f4)

if [ -z "$USER_ID" ]; then
    echo "Creating user 'developer'..."
    /opt/keycloak/bin/kcadm.sh create users -r $REALM \
        -s username=developer \
        -s enabled=true \
        -s email=developer@tiemac.com \
        -s emailVerified=true
    
    # Get the newly created user ID
    USER_ID=$(/opt/keycloak/bin/kcadm.sh get users -r $REALM -q username=developer --fields id | grep "\"id\"" | cut -d'"' -f4)
    
    # Set password
    echo "Setting password for user 'developer'..."
    /opt/keycloak/bin/kcadm.sh set-password -r $REALM --username developer --new-password 'K9@baddf3$pW8jN'
    
    echo "User 'developer' created successfully!"
else
    echo "User 'developer' already exists with ID: $USER_ID"
    echo "Resetting password for user 'developer'..."
    /opt/keycloak/bin/kcadm.sh set-password -r $REALM --username developer --new-password 'K9@baddf3$pW8jN'
    echo "Password updated successfully!"
fi

# Verify configuration
echo ""
echo "===== Verification ====="
echo "Confidential client $CLIENT_ID (for oauth2-proxy):"
/opt/keycloak/bin/kcadm.sh get clients/$CLIENT_UUID -r $REALM --fields clientId,publicClient,secret

echo ""
echo "Public client $CLIENT_ID_PUBLIC (for dashboard JavaScript):"
/opt/keycloak/bin/kcadm.sh get clients/$CLIENT_PUBLIC_UUID -r $REALM --fields clientId,publicClient,attributes

echo ""
echo "Grafana client $CLIENT_ID_GRAFANA (for Grafana Generic OAuth):"
/opt/keycloak/bin/kcadm.sh get clients/$CLIENT_GRAFANA_UUID -r $REALM --fields clientId,publicClient,secret,redirectUris

echo ""
echo "Post-logout redirect (taaib-vcpps-public):"
/opt/keycloak/bin/kcadm.sh get clients/$CLIENT_PUBLIC_UUID -r $REALM --fields attributes | grep -i logout || true

echo ""
echo "User 'developer' details:"
/opt/keycloak/bin/kcadm.sh get users/$USER_ID -r $REALM --fields username,email,enabled

echo ""
echo "===== Configuration Complete! ====="
echo "Summary:"
echo "  - Realm: $REALM"
echo "  - Confidential Client: $CLIENT_ID (with secret for oauth2-proxy)"
echo "  - Public Client: $CLIENT_ID_PUBLIC (for dashboard)"
echo "  - Grafana Client: $CLIENT_ID_GRAFANA (Generic OAuth; set GRAFANA_OAUTH_CLIENT_SECRET in .env)"
echo "  - User: developer / K9@baddf3\$pW8jN"

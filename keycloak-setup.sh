#!/bin/bash

# Keycloak CLI Configuration Script
# Run this inside the keycloak container

KEYCLOAK_URL="http://localhost:8080"
REALM="TAAIBRealm"
CLIENT_ID="taaib-vcpps"
CLIENT_SECRET="28ClHN4XBXvfDKN1S9d0lTrHwA8TLHLZ"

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

# Check if client exists
echo "Checking client $CLIENT_ID..."
CLIENT_UUID=$(/opt/keycloak/bin/kcadm.sh get clients -r $REALM --fields id,clientId | grep -B1 "\"clientId\" : \"$CLIENT_ID\"" | grep "\"id\"" | cut -d'"' -f4)

if [ -z "$CLIENT_UUID" ]; then
    echo "Creating client $CLIENT_ID..."
    /opt/keycloak/bin/kcadm.sh create clients -r $REALM \
        -s clientId=$CLIENT_ID \
        -s enabled=true \
        -s clientAuthenticatorType=client-secret \
        -s secret=$CLIENT_SECRET \
        -s publicClient=false \
        -s standardFlowEnabled=true \
        -s directAccessGrantsEnabled=true \
        -s 'redirectUris=["https://aas.tiemac.com/*","https://nodered.tiemac.com/*","https://streamsheets.tiemac.com/*","https://mongo.tiemac.com/*","https://influxdb.tiemac.com/*"]' \
        -s 'webOrigins=["https://aas.tiemac.com","https://nodered.tiemac.com","https://streamsheets.tiemac.com","https://mongo.tiemac.com","https://influxdb.tiemac.com"]'
    
    echo "Client created successfully!"
else
    echo "Client already exists with UUID: $CLIENT_UUID"
    echo "Updating client configuration..."
    
    /opt/keycloak/bin/kcadm.sh update clients/$CLIENT_UUID -r $REALM \
        -s enabled=true \
        -s clientAuthenticatorType=client-secret \
        -s secret=$CLIENT_SECRET \
        -s publicClient=false \
        -s standardFlowEnabled=true \
        -s directAccessGrantsEnabled=true \
        -s 'redirectUris=["https://aas.tiemac.com/*","https://nodered.tiemac.com/*","https://streamsheets.tiemac.com/*","https://mongo.tiemac.com/*","https://influxdb.tiemac.com/*"]' \
        -s 'webOrigins=["https://aas.tiemac.com","https://nodered.tiemac.com","https://streamsheets.tiemac.com","https://mongo.tiemac.com","https://influxdb.tiemac.com"]'
    
    echo "Client updated successfully!"
fi

# Verify configuration
echo ""
echo "===== Verification ====="
echo "Client configuration:"
/opt/keycloak/bin/kcadm.sh get clients/$CLIENT_UUID -r $REALM

echo ""
echo "===== Configuration Complete! ====="

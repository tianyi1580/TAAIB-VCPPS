#!/bin/bash
# Safe Keycloak JIT setup for Grafana (deck path). Does NOT reset passwords/clients.
# Prerequisites: kcadm already logged in as master admin.
#
#   docker cp scripts/keycloak-grafana-jit-setup.sh keycloak:/tmp/
#   docker exec -it keycloak bash
#   /opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master --user admin --password '...'
#   bash /tmp/keycloak-grafana-jit-setup.sh

set -euo pipefail

REALM="${REALM:-TAAIBRealm}"
CLIENT_ID_GRAFANA="${CLIENT_ID_GRAFANA:-grafana}"
KCADM="${KCADM:-/opt/keycloak/bin/kcadm.sh}"
TENANT_ID="${TENANT_ID:-6a79a5f7055b21819f6cbdd0}"
GRAFANA_ORG_NAME="${GRAFANA_ORG_NAME:-marek}"
USER_EMAIL="${USER_EMAIL:-developer@tiemac.com}"

echo "=== 1) unmanagedAttributePolicy=ENABLED ==="
$KCADM update users/profile -r "$REALM" -s unmanagedAttributePolicy=ENABLED
echo OK

echo "=== 2) Protocol mappers on client grafana ==="
CLIENT_UUID=$($KCADM get clients -r "$REALM" -q clientId="$CLIENT_ID_GRAFANA" --fields id \
  | tr -d '[:space:]' | sed -n 's/.*"id":"\([^"]*\)".*/\1/p' | head -1)
if [ -z "$CLIENT_UUID" ]; then
  CLIENT_UUID=$($KCADM get clients -r "$REALM" --fields id,clientId \
    | grep -B1 "\"clientId\" : \"$CLIENT_ID_GRAFANA\"" | grep '"id"' | head -1 | cut -d'"' -f4)
fi
echo "client=$CLIENT_UUID"

create_mapper() {
  local NAME="$1"
  local BODY="$2"
  if $KCADM get clients/"$CLIENT_UUID"/protocol-mappers/models -r "$REALM" 2>/dev/null | grep -q "\"name\" : \"$NAME\""; then
    echo "mapper $NAME exists"
  else
    $KCADM create clients/"$CLIENT_UUID"/protocol-mappers/models -r "$REALM" --body "$BODY"
    echo "mapper $NAME created"
  fi
}

create_mapper grafana_org '{"name":"grafana_org","protocol":"openid-connect","protocolMapper":"oidc-usermodel-attribute-mapper","config":{"user.attribute":"grafana_org","claim.name":"grafana_org","jsonType.label":"String","id.token.claim":"true","access.token.claim":"true","userinfo.token.claim":"true"}}'
create_mapper grafana_role '{"name":"grafana_role","protocol":"openid-connect","protocolMapper":"oidc-usermodel-attribute-mapper","config":{"user.attribute":"grafana_role","claim.name":"grafana_role","jsonType.label":"String","id.token.claim":"true","access.token.claim":"true","userinfo.token.claim":"true"}}'
create_mapper groups '{"name":"groups","protocol":"openid-connect","protocolMapper":"oidc-group-membership-mapper","config":{"full.path":"true","id.token.claim":"true","access.token.claim":"true","claim.name":"groups","userinfo.token.claim":"true"}}'

echo "=== 3) Group path /taaib/tenants/$TENANT_ID/grafana/admin ==="
ensure_top() {
  local name="$1"
  local id
  id=$($KCADM get groups -r "$REALM" --fields id,name,path 2>/dev/null | grep -B3 "\"name\" : \"$name\"" | grep '"id"' | head -1 | cut -d'"' -f4 || true)
  if [ -n "$id" ]; then echo "$id"; return; fi
  $KCADM create groups -r "$REALM" -s name="$name" >/dev/null
  $KCADM get groups -r "$REALM" --fields id,name | grep -B1 "\"name\" : \"$name\"" | grep '"id"' | head -1 | cut -d'"' -f4
}
ensure_child() {
  local parent="$1" name="$2" id
  id=$($KCADM get groups/"$parent"/children -r "$REALM" --fields id,name 2>/dev/null | grep -B1 "\"name\" : \"$name\"" | grep '"id"' | head -1 | cut -d'"' -f4 || true)
  if [ -n "$id" ]; then echo "$id"; return; fi
  $KCADM create groups/"$parent"/children -r "$REALM" -s name="$name" >/dev/null
  sleep 0.3
  $KCADM get groups/"$parent"/children -r "$REALM" --fields id,name | grep -B1 "\"name\" : \"$name\"" | grep '"id"' | head -1 | cut -d'"' -f4
}

G1=$(ensure_top taaib)
G2=$(ensure_child "$G1" tenants)
G3=$(ensure_child "$G2" "$TENANT_ID")
G4=$(ensure_child "$G3" grafana)
G5=$(ensure_child "$G4" admin)
echo "group admin id=$G5"

echo "=== 4) User attributes + group membership ==="
USER_ID=$($KCADM get users -r "$REALM" -q email="$USER_EMAIL" --fields id | grep '"id"' | head -1 | cut -d'"' -f4)
echo "user=$USER_ID"
$KCADM update users/"$USER_ID" -r "$REALM" \
  -s "attributes.grafana_org=[\"$GRAFANA_ORG_NAME\"]" \
  -s 'attributes.grafana_role=["Admin"]'
# Join group (PUT)
$KCADM update users/"$USER_ID"/groups/"$G5" -r "$REALM" -n

echo "=== 5) Verify ==="
$KCADM get users/"$USER_ID" -r "$REALM" --fields username,email,attributes
$KCADM get users/"$USER_ID"/groups -r "$REALM" --fields name,path || true

echo ""
echo "DONE. Expected attributes: grafana_org=[$GRAFANA_ORG_NAME], grafana_role=[Admin]"
echo "Expected group path: /taaib/tenants/$TENANT_ID/grafana/admin"
echo "Next: deploy server (reconcile), logout Grafana, login Keycloak as $USER_EMAIL"

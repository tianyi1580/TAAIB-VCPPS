#!/bin/bash
# Add grafana_org / grafana_role as MANAGED User Profile attributes, then set them on developer.
# Run inside keycloak container with kcadm already authenticated.

set -euo pipefail
REALM="${REALM:-TAAIBRealm}"
KCADM="${KCADM:-/opt/keycloak/bin/kcadm.sh}"
USER_EMAIL="${USER_EMAIL:-developer@tiemac.com}"
GRAFANA_ORG_NAME="${GRAFANA_ORG_NAME:-marek}"

echo "=== Fetch user profile ==="
$KCADM get users/profile -r "$REALM" > /tmp/kc-profile.json

python3 - <<'PY'
import json
p=json.load(open("/tmp/kc-profile.json"))
attrs=p.get("attributes") or []
names={a.get("name") for a in attrs}
for name, display in [("grafana_org","Grafana Org"),("grafana_role","Grafana Role")]:
    if name in names:
        print(f"profile attr {name} exists")
        continue
    attrs.append({
        "name": name,
        "displayName": display,
        "permissions": {"view": ["admin","user"], "edit": ["admin"]},
        "multivalued": False,
        "required": False,
    })
    print(f"added profile attr {name}")
p["attributes"]=attrs
p["unmanagedAttributePolicy"]="ENABLED"
json.dump(p, open("/tmp/kc-profile-out.json","w"))
print("wrote /tmp/kc-profile-out.json")
PY

echo "=== Update user profile ==="
$KCADM update users/profile -r "$REALM" -f /tmp/kc-profile-out.json
echo OK

USER_ID=$($KCADM get users -r "$REALM" -q email="$USER_EMAIL" --fields id | grep '"id"' | head -1 | cut -d'"' -f4)
echo "user=$USER_ID"

echo "=== Set attributes ==="
$KCADM update users/"$USER_ID" -r "$REALM" \
  -s "attributes.grafana_org=[\"$GRAFANA_ORG_NAME\"]" \
  -s 'attributes.grafana_role=["Admin"]'

echo "=== Verify ==="
$KCADM get users/"$USER_ID" -r "$REALM" --fields username,email,attributes
$KCADM get users/"$USER_ID"/groups -r "$REALM" --fields name,path || true

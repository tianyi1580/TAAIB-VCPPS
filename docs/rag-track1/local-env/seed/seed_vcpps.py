"""Print a mongosh script that writes the three synthetic vCPPS documents (from backend/demo_data/vcpps_sample.json)."""
import copy, json, sys
from pathlib import Path

# The sample is "json-ish"; the backend's own loader parses it (standard library only).
sys.path.insert(0, str(Path(sys.argv[1]) / "backend"))
from app.data_loader import load_vcpps_sample

base = load_vcpps_sample()["payload"]
docs = []
for vcpps, tenant, name in [("line-01", "tenant-a", "Synthetic Line 01 (demo)"),
                            ("line-02", "tenant-a", "Synthetic Line 02 (demo)"),
                            ("line-03", "tenant-b", "Synthetic Line 03 (other tenant)")]:
    p = copy.deepcopy(base)
    p.update({"vcppsId": vcpps, "tenantId": tenant, "companyId": f"company-{tenant[-1]}", "userFriendlyName": name,
              "userId": "demo-operator"})
    docs.append({"_id": vcpps, "payload": p})
print("const d=db.getSiblingDB('vcpps'); d.vcpps.deleteMany({_id:{$in:['line-01','line-02','line-03']}}); "
      "d.vcpps.insertMany(%s); print('vcpps documents: ' + d.vcpps.countDocuments())" % json.dumps(docs, default=str))

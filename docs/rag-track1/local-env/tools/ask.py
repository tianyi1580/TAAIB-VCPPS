"""Ask the local workbench a question through the gateway and print a short summary (synthetic data only)."""
import json, sys, urllib.request
import os
BASE = "http://127.0.0.1:%s/intelligence/rag/workbench" % os.environ.get("LOCAL_PORT", "8088")

def call(path, body=None):
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json"}, method="POST" if body is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=240) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")

if __name__ == "__main__":
    question, vcpps = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "line-01")
    extra = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
    status, d = call("/query/execute", {"question": question, "context": {"tenant_id": "tenant-a", "vcpps_id": vcpps, **extra}})
    print("HTTP", status)
    if status != 200:
        print(json.dumps(d)[:600]); sys.exit(1)
    plan = d.get("plan") or d.get("source_plan") or {}
    print("intent:", plan.get("intent_class"), "| selected:", [x["source"] for x in plan.get("decisions", []) if x.get("selected")])
    a = d.get("answer") or {}
    print("outcome:", a.get("outcome"), "| cited:", len(a.get("cited_evidence_ids") or []), "| correlation:", d.get("correlation_id"))
    print("answer:", (a.get("text") or "")[:500].replace("\n", " "))
    print("gaps:", [g.get("code") for g in d.get("gaps", [])])

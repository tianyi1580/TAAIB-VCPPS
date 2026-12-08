"""Pre-flight check of the local stack before a demo: PASS / WARN / FAIL per item (synthetic data only).

Usage (through local.sh): ./local.sh check
Expectations depend on the mode the stack was started in:
  local       documents on  (./local.sh up)                       -> R questions are answered from the manuals
  production  documents off (./local.sh up --production-settings) -> R questions are withheld, as on the platform
"""
import json, os, sys, time, urllib.error, urllib.parse, urllib.request

PORT = os.environ.get("LOCAL_PORT", "8088")
BASE = "http://127.0.0.1:%s/intelligence" % PORT
mode, ctx_path = sys.argv[1], sys.argv[2]
ctx = json.load(open(ctx_path))
counts = {"PASS": 0, "WARN": 0, "FAIL": 0}
llm_down = False
declined = False

Q001 = "What is the correct startup procedure for the selected packaging line?"
Q006 = "What is happening right now on the selected line?"
Q011 = "Why is throughput down on this vCPPS compared with the prior window?"
Q010 = "Is current plant operation putting business commitments at risk?"


def req(method, path, body=None, params=None, timeout=300):
    url = BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"}, method=method)
    t = time.time()
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            raw, status = resp.read(), resp.status
    except urllib.error.HTTPError as e:
        raw, status = e.read(), e.code
    except (urllib.error.URLError, OSError) as e:
        return 0, str(e), round(time.time() - t, 1)
    try:
        payload = json.loads(raw)
    except ValueError:
        payload = raw[:120].decode(errors="replace")
    return status, payload, round(time.time() - t, 1)


def report(level, name, detail=""):
    counts[level] += 1
    print("%-4s %s%s" % (level, name, (" | " + str(detail)[:240]) if detail != "" else ""), flush=True)


def check(name, ok, detail=""):
    report("PASS" if ok else "FAIL", name, detail)


def ask(question, vcpps, with_run=True):
    global llm_down
    context = {"tenant_id": "tenant-a", "vcpps_id": vcpps, **(ctx if with_run else {})}
    s, p, secs = req("POST", "/rag/workbench/query/execute", {"question": question, "context": context})
    if s != 200 or not isinstance(p, dict):
        return s, {}, secs
    a = p.get("answer") or {}
    plan = p.get("plan") or p.get("source_plan") or {}
    gaps = [g.get("code") for g in p.get("gaps", [])]
    if "LLM_UNAVAILABLE" in gaps:
        llm_down = True
    return s, {"selected": [x["source"] for x in plan.get("decisions", []) if x.get("selected")],
               "outcome": a.get("outcome"), "cited": len(a.get("cited_evidence_ids") or []), "gaps": gaps,
               "text": a.get("text") or "", "correlation_id": p.get("correlation_id")}, secs


def summary(r, secs):
    return "%ss selected=%s outcome=%s cited=%s gaps=%s" % (secs, r.get("selected"), r.get("outcome"), r.get("cited"), r.get("gaps"))


def is_answered(r, must_select, must_contain=None, must_not_contain=None):
    ok = r.get("outcome") == "answered" and set(must_select) <= set(r.get("selected") or [])
    if ok and must_contain:
        ok = must_contain in r["text"]
    if ok and must_not_contain:
        ok = must_not_contain not in r["text"]
    return ok


def model_declined(r):
    # The model replied that the evidence does not cover the question. The code labels this R_NO_MATCH even when R was
    # not asked. It happens now and then on the same evidence; asking again usually works.
    return r.get("outcome") == "no_evidence" and r.get("gaps") == ["R_NO_MATCH"]


def answered(name, question, vcpps, must_select, must_contain=None, must_not_contain=None, with_run=True):
    global declined
    s, r, secs = ask(question, vcpps, with_run)
    if is_answered(r, must_select, must_contain, must_not_contain):
        check(name, True, summary(r, secs))
    elif model_declined(r):
        declined = True
        s, r2, secs2 = ask(question, vcpps, with_run)
        if is_answered(r2, must_select, must_contain, must_not_contain):
            report("WARN", name + " (model declined once, answered on the 2nd try)", summary(r2, secs2))
        else:
            check(name + " (2 tries)", False, summary(r2, secs2))
        r = r2
    elif "LLM_UNAVAILABLE" in (r.get("gaps") or []):
        report("WARN", name + " (LLM unavailable: quoted evidence only)", summary(r, secs))
    else:
        check(name, False, summary(r, secs))
    return r


def withheld(name, r, secs, must_gap):
    check(name, r.get("outcome") not in (None, "answered") and must_gap in (r.get("gaps") or []), summary(r, secs))


print("Mode:", mode, "| saved run:", ctx.get("run_id"), "| window ends", (ctx.get("time_window") or {}).get("end"))

# 1. Pages and service health through the gateway.
s, _, _ = req("GET", "/")
check("UI page /intelligence/ -> 200", s == 200, s)
s, p, _ = req("GET", "/health")
check("health -> ok", s == 200 and isinstance(p, dict) and p.get("status") == "ok", s)
s, p, _ = req("GET", "/rag/workbench/status")
check("workbench identity and context checks bound", s == 200 and isinstance(p, dict) and p.get("identity_bound") and p.get("context_authorizer_bound"),
      {k: p.get(k) for k in ("adapters_bound", "require_host_identity", "require_context_authorizer")} if isinstance(p, dict) else (s, p))
s, p, _ = req("GET", "/rag/workbench/sources/health", params={"tenant_id": "tenant-a", "vcpps_id": "line-01", "run_id": ctx["run_id"]})
tiles = {x.get("source"): x.get("lifecycle_state") for x in p} if s == 200 and isinstance(p, list) else {}
check("source tiles A, T, D ready; E unavailable", all(tiles.get(k) == "ready" for k in "ATD") and tiles.get("E") == "unavailable", tiles or (s, p))
s, p, _ = req("GET", "/rag/documents", params={"vcpps_id": "line-01"})
if mode == "production":
    check("documents panel -> 503 (document search off, as on the platform)", s == 503, s)
else:
    n = len(p.get("documents", [])) if isinstance(p, dict) else 0
    check("documents panel lists Line 01 manuals", s == 200 and n >= 4, (s, n))

# 2. Finish the saved run's dashboard computation, as Open Dashboard does in the UI (D reads it).
params = {"tenantId": "tenant-a", "vcppsId": "line-01", "runId": ctx["run_id"], "streamId": "stream-1", "horizon": "shift",
          "skuMode": "all", "skuValues": "SKU1,SKU2", "selectedDescriptiveModels": "anomaly_detection,predictive_maintenance,forecasting"}
meta = {}
for _ in range(40):
    s, p, _ = req("GET", "/api/dashboard", params=params, timeout=120)
    meta = p.get("meta", {}) if isinstance(p, dict) else {}
    if s == 200 and not any(meta.get(k) for k in ("run_compute_in_progress", "run_compute_partial", "served_from_previous_successful_run")):
        break
    time.sleep(6)
check("dashboard computed for the saved run", s == 200 and not meta.get("run_compute_in_progress"), s)

# 3. Questions on Synthetic Line 01.
r = answered("Q006 telemetry question answered from A and T", Q006, "line-01", ["A", "T"])
first_corr = r.get("correlation_id")
answered("Q011 throughput question answered with D selected", Q011, "line-01", ["A", "T", "D"])
if mode == "production":
    s, r, secs = ask(Q001, "line-01", with_run=False)
    withheld("Q001 manual question withheld (R off)", r, secs, "REQUIRED_EVIDENCE_MISSING")
else:
    answered("Q001 Line 01 cites its own manual (AMBER-READY)", Q001, "line-01", ["A", "R"], must_contain="AMBER-READY", with_run=False)
    answered("Q001 Line 02 cites its own manual (COBALT-READY), not Line 01's", Q001, "line-02", ["A", "R"],
             must_contain="COBALT-READY", must_not_contain="AMBER-READY", with_run=False)
s, r, secs = ask(Q010, "line-01")
withheld("Q010 ERP question withheld (ERP not bound)", r, secs, "SOURCE_UNAVAILABLE")

# 4. Isolation and replay.
s, p, _ = req("POST", "/rag/workbench/query/execute", {"question": Q006, "context": {"tenant_id": "tenant-a", "vcpps_id": "line-03"}})
check("other tenant's vCPPS (line-03) -> 403", s == 403, s)
s, p, _ = req("POST", "/rag/workbench/query/execute", {"question": Q006, "context": {"tenant_id": "tenant-b", "vcpps_id": "line-01"}})
check("tenant in request not matching the session -> 403", s == 403, s)
if first_corr:
    s, _, _ = req("GET", "/rag/workbench/evidence/" + first_corr)
    check("replay of the Q006 answer -> 200", s == 200, s)
s, _, _ = req("GET", "/rag/workbench/evidence/does-not-exist")
check("replay of an unknown ID -> 404", s == 404, s)

print("\nResult: %(PASS)d passed, %(WARN)d warnings, %(FAIL)d failed" % counts)
if declined:
    print("The model declined a question once (shown as R_NO_MATCH). In the demo, ask the same question again.")
if llm_down:
    print("The LLM endpoint did not answer: check LLM_API_URL / LLM_API_TOKEN, or demo with quoted evidence.")
sys.exit(1 if counts["FAIL"] else 0)

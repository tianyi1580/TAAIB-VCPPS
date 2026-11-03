# CP05 — Intelligence rollback runbook

**Purpose:** RG-07 — make rollback operational before promoting an Intelligence candidate as the authoritative baseline.  
**Host (live):** webserver / `intelligence.tiemac.com` (compose stack with `intelligence-ws-a` + `intelligence-ws-a-run-compute-worker`).  
**Audience:** Zayn / Marek / DevOps.

This is a **runbook**, not a claim that a production rollback was executed today.

---

## Version hashes (release candidates)

| Role | Git SHA | Note |
|---|---|---|
| CP04 code on `main` | `69f1804` | Timescale-down preflight, Spark heap class, CCPP notes/e2e checklist |
| CP04 live evidence on `main` | `98d84c9` | Screenshots + filled `CP04_CCPP_E2E_EVIDENCE.md` |
| Prior `main` (pre-CP04 Intelligence code) | `86b1ecf` | Azure Backup UI polish — last `main` tip before CP04 commit |
| Pipeline proof | `evidence/2026-11-02-cp04-pipeline-main-69f1804-passed.png` | GitLab pipeline Passed for `69f1804` |

Prefer **redeploy previous known-good image/tag** over ad-hoc file edits on the server.

---

## What “rollback” means here

1. **Application rollback** — redeploy Intelligence stack from a prior git SHA / CI artifact so behavior matches a known PASS baseline (e.g. CP03-era worker cutover still intact at `86b1ecf` lineage, or the last green deploy Marek names).  
2. **Executor emergency rollback** — keep deployed code, set `RUN_COMPUTE_EXECUTOR=thread` so compute runs inside `ws-a` again (documented in `backend/app/run_jobs.py`). Use only if the external worker is broken; not a substitute for a bad code deploy.  
3. **Do not** raise public nginx 60s as a “fix.”  
4. **Do not** invent a 10k plant as part of rollback validation.

---

## Smoke after any deploy / rollback

On https://intelligence.tiemac.com (Platform Admin / jpsco):

1. Open Combined Cycle **or** Tire_Line.  
2. Set a **short** in-range window (prefer ≤4h; avoid full Available lookback).  
3. Open Dashboard — save returns without nginx 504.  
4. Overview shows Reading/Computing then **Current** (or clear Failed detail).  
5. Confirm Timescale attribution (not silent Influx success).  
6. Optional host checks:
   - `docker ps` → `intelligence-ws-a` and `intelligence-ws-a-run-compute-worker` (if executor=worker)  
   - `docker exec intelligence-ws-a printenv RUN_COMPUTE_EXECUTOR`

Record screenshots as `evidence/YYYY-MM-DD-cp05-rollback-smoke-*.png` if this is a formal RG-07 proof.

---

## Executor emergency switch (worker → thread)

Only with ops approval:

1. Set on `intelligence-ws-a`: `RUN_COMPUTE_EXECUTOR=thread` (compose override / env).  
2. Recreate `intelligence-ws-a` (worker container may idle; document state).  
3. Run short Tire_Line smoke (§Smoke).  
4. To restore CP03 path: `RUN_COMPUTE_EXECUTOR=worker`, ensure companion worker is up, smoke again.

---

## Dry-run checklist (tick for RG-07)

| Step | Done? | Note |
|---|---|---|
| Identify current deploy SHA / image tag on host | **Yes (paper)** | Live Intelligence after pipeline Passed for `69f1804` (`evidence/2026-11-02-cp04-pipeline-main-69f1804-passed.png`). Evidence tip also `98d84c9`. Host image digest not SSH-confirmed this session. |
| Identify rollback target SHA / image (e.g. pre-`69f1804` or Marek-named) | **Yes (paper)** | Prior `main` tip `86b1ecf` (pre-CP04 Intelligence code). Marek may name another. |
| Confirm CI artifact or git checkout path for that target | **Yes (paper)** | Both SHAs on `origin/main` lineage; redeploy via normal GitLab pipeline / compose image tag for chosen SHA. |
| Walk smoke steps on paper / staging | **Yes** | Procedure = §Smoke; proven live 2026-11-02 CCPP + Tire_Line (`evidence/2026-11-02-cp04-*`) without raising nginx 60s. |
| Confirm who can approve production rollback | **Yes (paper)** | Marek / DevOps (program owners). Zayn does not self-approve production rollback. |
| Optional: execute staging rollback + attach smoke SS | **Deferred** | No staging rollback executed 2026-11-02 (no host SSH). Optional if Marek requires for GO. |

**2026-11-02:** Paper dry-run completed against known SHAs + live CP04 smoke reuse. Production/staging rollback **not** executed. Marek may accept paper + smoke reuse or require a staged rollback SS.

---

## Related evidence already on disk

- CP03 worker cutover: `evidence/2026-10-20-cp03-worker-*.png`  
- CP03 mid-job kill + retry: `evidence/2026-10-19-cp03-resume-*`  
- CP04 live CCPP + Tire_Line: `evidence/2026-11-02-cp04-*`  
- Process restart messaging: `PROCESS_RESTART_DETAIL` in `backend/app/run_jobs.py`

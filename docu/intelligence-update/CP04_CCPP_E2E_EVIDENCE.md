# CP04 — CCPP end-to-end evidence pack

**Purpose:** Operator checklist to capture live CP04 e2e evidence on Combined Cycle (large plant).  
**Not a PASS until** every required row below is filled with date + screenshot/log path.  
**Plant:** Combined cycle power plant  
**vcppsId:** `VCPPS-20121a09-da1e-4bf6-9b2a-8486d2f6dea5-1791367718720`  
**Contrast small plant (optional):** Tire_Line_100312  
**Host:** https://intelligence.tiemac.com  
**Companion:** `CP04_CCPP_RESOURCE_NOTES.md`, worklog CP04 entries.

Do **not** invent a 10k plant. Do **not** raise public nginx 60s as the “fix.”

---

## Before you start

1. Log in as Platform Admin / operator that can open Intelligence (e.g. jpsco).
2. Confirm Dashboard shows Combined Cycle **running**.
3. Optional host checks (SSH / docker on webserver):
   - `docker exec intelligence-ws-a printenv RUN_COMPUTE_EXECUTOR` → expect `worker`
   - `docker ps` shows `intelligence-ws-a-run-compute-worker` up
4. Save screenshots under `docu/intelligence-update/evidence/` as `2026-MM-DD-cp04-…`.

---

## Required evidence matrix

| # | Step | Expect | Evidence file / note | Pass? |
|---|---|---|---|---|
| E1 | Open Intelligence → pick Combined Cycle | Plant loads; form usable | | |
| E2 | Set known window (prefer prior: **13 Oct 2026 11:45–15:45** local/+02) | Form shows data-point count (historically **289,920**) | | |
| E3 | Open Dashboard / save setup | Save returns quickly (&lt;60s); no nginx 504 on save | | |
| E4 | While computing | Overview shows reading/computing (not fake “no data”); hierarchy still browsable | | |
| E5 | Job finishes | Current / Timescale path; missing document signals noted (historically **0 of 906**) | | |
| E6 | Hierarchy on CCPP | Manifest first; Show machines / Load more works | | |
| E7 | Small plant smoke (Tire_Line) | 4/4 cards, no large-plant paging bar | | |
| E8 | Worker path | Queued → worker claim → reading (or completed/failed with clear detail) | | |
| E9 | Resource class (if heap hits) | Detail contains `spark_resource_exhausted:java_heap` **or** note prior 10-19/20 heap class + resource notes doc | | |
| E10 | Timescale-down class (code on this branch) | Unit tests green; live inject only if ops approves — otherwise mark “covered by unit test” | `test_cp04_timescale_down.py` | |

---

## Optional API checks (same session cookie / browser)

Use DevTools Network on intelligence host (paths under `/intelligence/api/`):

| Call | Expect |
|---|---|
| `GET …/telemetry-access` | `backend: timescale` (or configured live backend); models may be unavailable (I1) |
| `GET …/vcpps-list?tenant_id=…` | Includes Combined Cycle id above |
| Dashboard poll while job active | `run_compute_in_progress` true until terminal |

---

## Result summary (fill after run)

| Field | Value |
|---|---|
| Date (UTC+5 / local) | |
| Operator | |
| Branch / deploy SHA | |
| E1–E8 | |
| E9 / E10 | |
| Blockers | |
| Ready to propose CP04 PASS? | Yes / No — why |

---

## How this closes toward CP04 PASS

After this pack is filled and slices 1–2 are on a reviewed branch:

1. Append dated worklog entry with evidence filenames.  
2. Update `OPEN_POINTS.md` I2 → ready for PASS review.  
3. Only then mark **CP04 PASS** in the checkpoint table (same style as CP03).

Still separate: I1 models, CP05, other NEG-* if deck lists more than Timescale-down + NEG-04.

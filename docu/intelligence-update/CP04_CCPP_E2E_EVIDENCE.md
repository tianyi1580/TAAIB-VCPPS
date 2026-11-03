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
| E1 | Open Intelligence → pick Combined Cycle | Plant loads; form usable | Live 2026-11-02; Active plant Combined cycle; `evidence/2026-11-02-cp04-overview-reading-computing.png` | **Yes** |
| E2 | Set known window (prefer prior: **13 Oct 2026 11:45–15:45** local/+02) | Form shows data-point count (historically **289,920**) | **31 Oct 2026 10:00–14:00** (13 Oct telemetry no longer in available lookback 26 Oct–2 Nov). Count **289,920**. `evidence/2026-11-02-cp04-window-289920-31oct-10-14.png`. Context: full available range was **12,168,486** — not used (`…-window-full-available-12m-points.png`) | **Yes** |
| E3 | Open Dashboard / save setup | Save returns quickly (&lt;60s); no nginx 504 on save | 2026-11-02 Open Dashboard → Overview Computing without 504; deploy `main` `69f1804` pipeline Passed (`evidence/2026-11-02-cp04-pipeline-main-69f1804-passed.png`) | **Yes** |
| E4 | While computing | Overview shows reading/computing (not fake “no data”); hierarchy still browsable | Reading: `…-overview-reading-computing.png`. Scoring: `…-overview-scoring-computing.png`. Hierarchy while Reading: `…-hierarchy-browsable-while-reading.png` | **Yes** |
| E5 | Job finishes | Current / Timescale path; missing document signals noted (historically **0 of 906**) | Current + Active run; Timescale; Influx unused; **0 of 906** (560 sensors, 346 actuators). `evidence/2026-11-02-cp04-overview-current-timescale-0of906.png` | **Yes** |
| E6 | Hierarchy on CCPP | Manifest first; Show machines / Load more works | Show machines: `…-hierarchy-show-machines.png`. Machines expanded (Paused cards): `…-hierarchy-machines-expanded.png` | **Yes** |
| E7 | Small plant smoke (Tire_Line) | 4/4 cards, no large-plant paging bar | Live 2026-11-02 Tire_Line `…1792145083646`; window **31 Oct 10:00–14:00**, **3,840** pts; Current Timescale **0 of 12**; hierarchy **2/2 · 4/4** full machine cards (no Show-machines paging). `evidence/2026-11-02-cp04-tire-line-window-3840-31oct-10-14.png`, `…-overview-current-0of12.png`, `…-hierarchy-4-machine-cards.png` | **Yes** |
| E8 | Worker path | Queued → worker claim → reading (or completed/failed with clear detail) | Job reached Reading → Scoring → Current on live host after CP03 worker cutover; no fresh docker claim SS this session (prior CP03: `2026-10-20-cp03-worker-*.png`) | **Yes (implied)** |
| E9 | Resource class (if heap hits) | Detail contains `spark_resource_exhausted:java_heap` **or** note prior 10-19/20 heap class + resource notes doc | No heap this run (4h / 289,920). Covered by `CP04_CCPP_RESOURCE_NOTES.md` + prior live heap class | **N/A this run** |
| E10 | Timescale-down class (code on this branch) | Unit tests green; live inject only if ops approves — otherwise mark “covered by unit test” | `test_cp04_timescale_down.py` on `main` @ `69f1804`; live inject not approved | **Yes (unit)** |

---

## Optional API checks (same session cookie / browser)

Use DevTools Network on intelligence host (paths under `/intelligence/api/`):

| Call | Expect |
|---|---|
| `GET …/telemetry-access` | `backend: timescale` (or configured live backend); models may be unavailable (I1) |
| `GET …/vcpps-list?tenant_id=…` | Includes Combined Cycle id above |
| Dashboard poll while job active | `run_compute_in_progress` true until terminal |

*(Not captured in Network panel this session; UI path already showed Timescale + Current.)*

---

## Result summary (fill after run)

| Field | Value |
|---|---|
| Date (UTC+5 / local) | 2026-11-02 (~11:55–12:17 PKT) |
| Operator | Zayn (live UI on intelligence.tiemac.com) |
| Branch / deploy SHA | `main` @ `69f1804` (pipeline Passed) |
| E1–E8 | E1–E7 **Yes**; E8 implied Yes |
| E9 / E10 | E9 N/A this window; E10 unit-covered |
| Blockers | None on happy path. Oct 13 window unavailable — used equivalent 4h **31 Oct 10:00–14:00** (CCPP **289,920**; Tire_Line **3,840**). |
| Ready to propose CP04 PASS? | **Yes — live CCPP + Tire_Line e2e filled** — formal PASS still needs reviewer tick (confirm deck NEG-* beyond Timescale-down + heap class). Do **not** auto-mark PASS in checkpoint table until that review. |

---

## How this closes toward CP04 PASS

After this pack is filled and slices 1–2 are on a reviewed branch:

1. Append dated worklog entry with evidence filenames.  
2. Update `OPEN_POINTS.md` I2 → ready for PASS review.  
3. Only then mark **CP04 PASS** in the checkpoint table (same style as CP03).

Still separate: I1 models; Intelligence **CP05** release pack (`CP05_RELEASE_EVIDENCE.md` — started 2026-11-02); other NEG-* if deck lists more than Timescale-down + NEG-04.

# CP05 — Release validation evidence pack

**Purpose:** GO / NO-GO evidence for Intelligence Layer **CP05 Release validation** (slide 34 / 36).  
**Not Azure Backup CP05.**  
**Not a PASS until** Marek (or program) reviews and ticks formal CP05 PASS.  
**Host:** https://intelligence.tiemac.com  
**Deploy baseline under review:** `main` @ `69f1804` (CP04 code) + evidence `98d84c9` (+ CP05 docs/tests this change).  
**Companions:** `CP04_CCPP_E2E_EVIDENCE.md`, `CP04_CCPP_RESOURCE_NOTES.md`, `CP05_ROLLBACK_RUNBOOK.md`, worklog.

Do **not** invent a 10k plant. Do **not** invent formal PASS. I1 live `.pkl` models stay deferred unless directed.

---

## How to use this pack

1. Prefer **reuse** of CP01–CP04 / Gate A evidence already on disk.  
2. Only run **Still need** rows.  
3. Save new screenshots under `docu/intelligence-update/evidence/` as `2026-MM-DD-cp05-…`.  
4. Fill Result summary; ask Marek for GO / NO-GO.

---

## A. GO / NO-GO matrix (RG-01 … RG-07)

| ID | Requirement | Reuse / evidence | Still need? | Status |
|---|---|---|---|---|
| RG-01 | Timescale active telemetry path for required Intelligence services | Live Current + Timescale CCPP + Tire_Line 2026-11-02: `evidence/2026-11-02-cp04-overview-current-timescale-0of906.png`, `…-tire-line-overview-current-0of12.png`. CP01 / Gate A PASS. | Optional Network `telemetry-access` | **Reuse — Yes** |
| RG-02 | Source labels, provenance, tenant identity correct on deployed build | UI Timescale; Influx unused; tenant-scoped plant ids. MIG-16 no fabricated scores (I1). | Optional DevTools | **Reuse — Yes** |
| RG-03 | Small-plant journey without UI/compute regression | Tire_Line E7: 3,840 pts; Current; **2/2 · 4/4**. `evidence/2026-11-02-cp04-tire-line-*` | None | **Reuse — Yes** |
| RG-04 | CCPP config persists; compute async; 504 paths resolved | 2026-11-02 save → Reading/Scoring/Current; CP03 worker SS; pipeline `69f1804` Passed | None | **Reuse — Yes** |
| RG-05 | Large-plant hierarchy / timeseries / compute vs budgets | CCPP Show machines; 289,920; `CP04_CCPP_RESOURCE_NOTES.md`. Live 10k **waived**. | Optional NFR re-measure | **Reuse — Yes (10k waived)** |
| RG-06 | No unauthorized access; no unintended writes; no auth/migration regressions | Unit tenant cache + session delete scope (`test_cp05_release_gaps`); unauthenticated `/intelligence/` → Keycloak (2026-11-02) | Live two-tenant adversarial optional | **Yes (unit + auth gate)** |
| RG-07 | Rollback plan tested; release artifacts, version hashes, traces, runbook | `CP05_ROLLBACK_RUNBOOK.md` — paper dry-run ticked 2026-11-02 (SHAs `69f1804` / `98d84c9` / rollback `86b1ecf`; smoke = CP04 live). Staging rollback deferred. | Staging rollback SS only if Marek requires | **Yes (paper dry-run)** |

---

## B. Observability (OBS-01)

| ID | Requirement | Reuse / evidence | Still need? | Status |
|---|---|---|---|---|
| OBS-01 | One correlation ID browser → API → worker → Timescale/BaSyx → results | **Program key = `run_id`.** Unit: enqueue → Claimed log `run_id=…` → execute → peek completed (`test_cp05_release_gaps.Cp05Obs01RunIdChainTests`). Live: CP03 worker claim SS `evidence/2026-10-20-cp03-worker-claimed-run.png`. No separate HTTP middleware header required when `run_id` is durable end-to-end. | Optional operator Network panel SS matching same `run_id` | **Yes (unit + prior live claim)** |

---

## C. Fault / negative cases (slide 33)

| ID | Requirement | Reuse / evidence | Still need? | Status |
|---|---|---|---|---|
| NEG-01 | Timescale unavailable after config saved | `test_cp04_timescale_down.py` (forces thread executor). Live inject optional. | Live inject optional | **Yes (unit)** |
| NEG-02 | Mapped AAS signal absent / wrong unit | `signals_with_zero_rows` lists `missingSignalIds`; humanize no-rows / model unavailable is not a fabricated score (`test_cp05_release_gaps.Cp05Neg02MappingMissTests`). Live completeness “N of M” already shown on CCPP/Tire_Line. | Wrong-unit inject optional | **Yes (unit)** |
| NEG-03 | Tenant isolation (pool/cache/worker) | Cache key differs by tenant schema; session delete requires matching tenant+plant (`Cp05Neg03TenantIsolationTests`). | Live two-tenant optional | **Yes (unit)** |
| NEG-04 | AAS change between manifest and paging | Closed 2026-10-20 — revision mismatch unit + CLOSED_POINTS | None | **Yes (closed)** |
| NEG-05 | Chunk twice / worker dies / cancel | Checkpoint + cancel units; CP03 resume live `evidence/2026-10-19-cp03-resume-*` | Optional fresh UI cancel | **Yes (unit + prior live)** |
| NEG-06 | Browser closes during compute — durable job | Clear in-memory jobs → peek still queued from durable store; thread restart fails job with `PROCESS_RESTART_DETAIL` but keeps session (`Cp05Neg06DurableAfterLeaveTests`). | Optional fresh browser SS | **Yes (unit)** |

---

## D. Local regression pack (executed 2026-11-02)

```text
pytest backend/tests/test_cp05_release_gaps.py \
  backend/tests/test_run_jobs.py \
  backend/tests/test_run_compute_worker.py \
  backend/tests/test_cp04_timescale_down.py \
  backend/tests/test_cp04_spark_resources.py \
  backend/tests/test_hierarchy_pages.py \
  backend/tests/test_compute_read_checkpoint.py \
  backend/tests/test_telemetry_batches.py -q
```

**Result:** **61 passed**.

New file: `backend/tests/test_cp05_release_gaps.py` (OBS-01, NEG-02, NEG-03, NEG-06).

---

## E. Release artifact pointer

| Artifact | Path / value |
|---|---|
| Requirements deck | `docu/intelligence-update/TAAIB-vCPPS-Intelligence-Layer-…Requirements-v1.pptx` (slides 34–36) |
| CP04 live e2e | `CP04_CCPP_E2E_EVIDENCE.md` + `evidence/2026-11-02-cp04-*` |
| Resource / heap notes | `CP04_CCPP_RESOURCE_NOTES.md` |
| Rollback runbook | `CP05_ROLLBACK_RUNBOOK.md` (paper dry-run ticked) |
| CP05 gap tests | `backend/tests/test_cp05_release_gaps.py` |
| Code SHA (CP04) | `69f1804` |
| Evidence SHA | `98d84c9` |
| Pipeline evidence | `evidence/2026-11-02-cp04-pipeline-main-69f1804-passed.png` |
| Worker path | CP03: `evidence/2026-10-20-cp03-worker-*.png` |

---

## F. Live smoke after deploy (2026-11-03)

Post-pipeline live on https://intelligence.tiemac.com (`main` @ `f66e246` lineage).

### Tire_Line

| Step | Evidence |
|---|---|
| Window 27 Oct 11:18–12:17 · **936** pts | `evidence/2026-11-03-cp05-tire-line-window-936-27oct-1118-1217.png` |
| Current · Timescale · **0 of 12** · throughput 118 | `…-tire-line-overview-current-0of12.png` |
| Hierarchy **2/2 · 4/4** full cards | `…-tire-line-hierarchy-4-machine-cards.png` |

Scoring stage too fast to capture on small plant — expected; Current + hierarchy is enough.

### CCPP

| Step | Evidence |
|---|---|
| Window 31 Oct 10:00–14:00 · **289,920** pts | `evidence/2026-11-03-cp05-ccpp-window-289920-31oct-10-14.png` |
| Reading / Computing | `…-ccpp-overview-reading-computing.png` |
| Scoring / Computing | `…-ccpp-overview-scoring-computing.png` |
| Current · Timescale · **0 of 906** · throughput 234.67 | `…-ccpp-overview-current-timescale-0of906.png` |
| Hierarchy Show machines | `…-ccpp-hierarchy-show-machines.png` |

### Still optional (not required for smoke)

1. Network panel `run_id` ↔ worker Claimed line  
2. Staging rollback SS  
3. Live two-tenant / wrong-unit inject  

Unauthenticated `/intelligence/` → Keycloak remains the auth-gate smoke.

---

## Result summary

| Field | Value |
|---|---|
| Date (UTC+5) | 2026-11-02 pack + **2026-11-03 live smoke** |
| Operator | Zayn |
| Branch / SHAs | `main` @ `f66e246` (CP05 pack) after `98d84c9` / `69f1804` |
| RG-01 … RG-05 | **Reuse + live reconfirm 2026-11-03** |
| RG-06 | **Yes (unit + Keycloak gate)** |
| RG-07 | **Yes (paper dry-run)** — staging rollback deferred |
| OBS-01 | **Yes (unit + prior worker claim)** |
| NEG-01 … NEG-06 | **Yes** (unit and/or prior live) |
| Live smoke 2026-11-03 | Tire_Line + CCPP **Yes** — see §F |
| Local pytest | **61 passed** |
| Blockers for GO | Marek review only |
| Ready to propose CP05 PASS? | **Yes for pack + live smoke — formal PASS still Marek tick.** Do **not** invent formal CP05 PASS in the checkpoint table. |

---

## Marek GO / NO-GO ask

Please review this pack + CP04 live evidence + `test_cp05_release_gaps.py`.

- **GO** if unit + paper RG-07 + CP01–CP04 reuse are enough.  
- **NO-GO** if §F live items are mandatory first.

Formal **CP05 PASS** only after your tick (same rule as CP04).

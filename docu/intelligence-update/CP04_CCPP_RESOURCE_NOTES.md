# CP04 — CCPP resource notes (live large plant)

**Plant:** Combined cycle power plant  
**vcppsId:** `VCPPS-20121a09-da1e-4bf6-9b2a-8486d2f6dea5-1791367718720`  
**Role in CP04:** live large fixture (>100 machines). Live 10k plant is **waived** — do not invent one.  
**Audience:** Zayn / Marek / next agent. Facts only from prior live evidence (worklog).

---

## Scale (already evidenced)

| Fact | Source |
|---|---|
| ~285 machines, 906 unique signals (560 sensors + 346 actuators) | CP02 PASS / CCPP template |
| Whole-plant window **289,920** rows (13 Oct 2026 11:45–15:45 +02) | CP01 / CP02 / CP03 smokes |
| Hierarchy pages (Show machines / Load more, page size 20, API cap 100) | CP02 |
| Small plant contrast: Tire_Line_100312 (4/4) | A-G04 / CP02 |

---

## Request / process budgets

| Budget | Value | Note |
|---|---|---|
| Public Intelligence nginx | **60s** | Must not hold save for full compute (SCL-12). Do not raise as primary fix. |
| oauth2-intelligence upstream | 500s | Inner |
| `/intelligence/api/` proxy_read | 300s | Inner |
| `RUN_COMPUTE_MAX_CONCURRENT` | default **1** | Extra jobs queue |
| Spark materialize subprocess | `SPARK_MATERIALIZE_TIMEOUT_SEC` default **900** | |
| Timescale connect | 10s | CP04 preflight `timescale_readiness` |

---

## Compute execution (CP03 live)

| Item | Observation |
|---|---|
| Executor | `RUN_COMPUTE_EXECUTOR=worker` on `intelligence-ws-a` |
| Worker | `intelligence-ws-a-run-compute-worker` claims queued jobs outside uvicorn |
| Save vs compute | Save returns; job goes Queued → Reading → … on worker |
| Evidence | `evidence/2026-10-20-cp03-worker-started.png`, `…-claimed-run.png` |

---

## Known resource failure class (Spark heap)

| Item | Observation |
|---|---|
| Class | Spark **Java heap space** / `OutOfMemoryError` during materialize |
| Seen | 2026-10-19 back-to-back second job; 2026-10-20 CP03 PASS run later failed same class |
| CP03 stance | Orchestration PASS; heap is **separate** resource risk |
| CP04 stance | Tag job detail `spark_resource_exhausted:java_heap:…` + operator-facing copy (shorter window / fewer machines). Saved setup kept. |
| Mitigation (ops) | Shorter form window; machine-scope selection; raise Spark heap only via ops env — not by raising public nginx 60s |

---

## What this note is / is not

**Is:** CP04 resource evidence pack seed for CCPP (scale + budgets + known heap class).  
**Is not:** formal CP04 PASS; not a claim that heap is fixed; not a 10k plant.

**Next for CP04:** remaining NEG-* from deck slide 33 (when pptx available), live CCPP e2e evidence pack, then formal PASS.

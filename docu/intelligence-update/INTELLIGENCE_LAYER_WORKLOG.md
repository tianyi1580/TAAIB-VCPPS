# Intelligence Layer work log

Living log for the Timescale conformance and large-plant scalability initiative.
Audience: the next developer and the next coding agent. Append a dated entry. Do not rewrite history.

Governing requirements (local, not the source of truth for status):
`docu/intelligence-update/TAAIB-vCPPS-Intelligence-Layer-TimescaleDB-Conformance-Large-Plant-Scalability-Development-Requirements-v1.pptx`

Tracked companions: `docu/OPEN_POINTS.md`, `docu/CLOSED_POINTS.md`.
The rest of `docu/` and all of `docs/` are gitignored. This file is an explicit exception in `.gitignore`.

## Completion against slide 34

Checkpoints are PASS/FAIL. **CP00–CP03 are PASS** (2026-10-20). Gate A is PASS (models deferred to `OPEN_POINTS.md` **I1**). Rough program weight, not a score the deck defines: about **65–70%**.

| Checkpoint | Deck asks | Where we are |
|---|---|---|
| CP00 Baseline + diagnosis | Deployed baseline, CCPP traces, gap list, SLO budgets | **PASS** 2026-10-20. Browser 504 + mitigation evidenced. Server ws-a span for 13 Oct waived (containers recreated; journal empty). Gap list + working SLO note below. |
| CP01 Timescale correctness | Live path, tenant, mapping, attribution, per-module parity | **PASS** 2026-10-20 with Gate A. Live scores waived → stay on **`OPEN_POINTS.md` I1**. Timescale parity kept (289,920; `P10M1S4`; 0 of 906 gaps). |
| CP02 Scalable hierarchy | Manifest, pages, lazy load, small-plant UX kept | **PASS** 2026-10-20. Largest live plant is CCPP (~285 machines, 906 unique signals). Small plant: Tire_Line_100312 (4/4). 100/10k page caps proven in `test_hierarchy_pages.py`. No live 10k plant will be built; that hole is waived, not hidden. |
| CP03 Bounded compute | Save separated from run, scoped Timescale, durable job | **PASS** 2026-10-20. Save/job durable + concurrency + mid-job resume already live. External worker cutover live: `RUN_COMPUTE_EXECUTOR=worker`, `intelligence-ws-a-run-compute-worker` claims and runs outside uvicorn. Evidence: `evidence/2026-10-20-cp03-worker-started.png`, `evidence/2026-10-20-cp03-worker-claimed-run.png`. Spark Java heap OOM on a large window is a separate risk, not a CP03 fail. |
| CP04 Scale + resilience | 4 / 100 / 10k, CCPP end-to-end, faults, resources | **Live e2e filled** 2026-11-02 on `main` @ `69f1804` (CCPP E1–E6 + Tire_Line E7). Still open: other NEG-* if deck lists more, **formal PASS** after review. |
| CP05 Release validation | Security, regression, packaging, observability, rollback | **Pack filled** 2026-11-02 — RG/OBS/NEG closed via reuse + `test_cp05_release_gaps.py` + paper RG-07. Local pytest **61 passed**. Formal PASS not marked (Marek tick). |

Shipped outside a closed checkpoint: real SKU ids from the vCPPS document (`ab65855`); forecast kept on a later 504 (`f03dd46`). Slide 28 computing state is on `main` in `7c97d20`: while a run is computing, the overview says so and keeps process-area cards from the vCPPS document. That is not a checkpoint PASS.

## Weekly parts (how to tell weeks apart)

Use these labels in standup / boss notes. Dated entries below stay as history.

| Part | Week focus | Deck ids | State |
|---|---|---|---|
| **Part 1** | Timescale conformance + 504 mitigation + document-signal completeness | Gate A A-G01–A-G05, MIG-01, SCL-12 save/compute | **Closed** with Gate A / CP01 PASS 2026-10-20. Model scores → `OPEN_POINTS.md` I1. |
| **Part 2** | Scalable hierarchy first slice + progressive overview UX | Slide 22 **SCL-01**, **SCL-02**; Slide 28 **SCL-19** (large-plant progressive + 4-machine path coded) | Shipped on `main` (`c3da674`, `906d8a2`). CCPP live hierarchy and Zayn CCPP progressive UX checked. |
| **Part 3** | Hierarchy paging correctness | Slide 22 **SCL-03**, **SCL-04**, **SCL-05**; Slide 23 **SCL-06** | Closed with CP02 PASS 2026-10-20. SCL-03–06 in code. 100/10k fixtures. Live large plant is CCPP. |
| **Part 4** | Bounded Timescale reads | Slide 24 **SCL-07**–**SCL-11** | In code. Models (A-G03 pkl) stay with the other track. |

**SCL-03 in plain language:** after Part 2, pages use a simple offset cursor (`"20"`, `"40"`). SCL-03 means that cursor is a **stable continuation token**, every page response carries the plant **revision**, and if the plant document changed (or the client resumes an old page) the API rejects or restarts instead of returning missing/duplicated machines. Same for refresh, resume, and Apply mutations. Part 2 answered “do not ship the full tree.” Part 3 answers “paging must not lie when the plant moves.”

## Status

| Item | State |
|---|---|
| CP00 browser evidence for the Run 504 | captured 2026-10-13, see entry below |
| CP00 server trace (ws-a log, correlation id, which SQL ran) | waived with CP00 PASS 2026-10-20 — unavailable after recreates; browser 504 + mitigation stand |
| NFR-04 / SCL-12 config ACK (save returns, compute is a separate read) | deployed in `1dd5a6e` |
| SCL-19 keep a drawn forecast; do not call health/behavior while compute is in progress | this follow-up, pushed after `1dd5a6e` |
| Timescale vs Influx on this exact request | not proven from the browser capture |
| SKU list for CCPP | verified on the server after `ab65855`: `available_skus` is `SKU1`–`SKU10`, warning says the keys were read from the live vCPPS document. |
| Production KPI cards / throughput from `skuProduction` | on `main` in `7c97d20`. Throughput uses `dailyTarget` scaled to the run window. When that document value is present, OEE, downtime, and quality yield are marked unavailable instead of the 100% / 0 min telemetry placeholders. |
| SCL-19 overview states (slide 28) | on `main`. A larger plant keeps the computing state and document cards (`7c97d20`). A plant with 4 machines or fewer keeps the familiar process-area cards. |
| Form window count vs Timescale | checked 2026-10-14. Intelligence and Grafana `COUNT(*)` both return 289,920 for `…1791367718720`, 11:45–15:45 +02. Whole plant, sensors and actuators. Machine checkboxes still ignored. |
| P10M1S4 value check | checked 2026-10-15 on the live API. 320 points, min 5.4442, max 25, avg 19.4161. Grafana showed 5.44 / 25 / 19.4 for the same window. |
| CP01 remainder, CP02 paged hierarchy | One signal matches. A finished run stores the zero-row count, and the overview shows that sentence even when the count is zero. Plants with more than 4 machines load a manifest, then machine pages. Compute reads sensors and actuators in machine batches. |
| Small-plant regression (A-G04) | live 2026-10-17 on Tire_Line_100312: 4/4 machines, full hierarchy cards (no Show machines paging), Overview stage "Reading the selected window.", throughput 480 from skuProduction. Large-plant loading bar correctly absent (SCL-19). |

## Handoff — production KPI cards

For the developer taking throughput from Mongo `skuProduction`. This track does not edit `_kpi_proxy_from_frame`, `influx_native_pipeline.py` throughput columns, or the KPI card component.

The overview number **44,800 units/hr** is not parts produced. On this CCPP run Node-RED shows **0 parts**. Those two numbers are allowed to disagree, and the plant document is the one that should win.

What the card does today:

- `run_compute.py` looks for a counter whose name matches `_PRODUCTION_SIGNAL_HINTS` (`produced_units`, `good_units`, `part_counter`, `part_count`, `unit_count`, `output_count`, `cycle_count`).
- CCPP sensor ids are `P10M1S1` … `P10M1S5` (and the same pattern on the other machines). None of those names match, so no production counter is selected.
- The KPI then uses the mean of `throughput_proxy` from `influx_native_pipeline.py`. That column is the telemetry `row_count` in a time bucket, multiplied by `3600 / bucket_seconds`. It is samples per hour, displayed as units/hr.
- One sensor in the checked window (`P10M1S4`, 11:45–15:45 +02) is 320 points, about 80 samples per hour. 44,800 is that rate summed across the series that entered the compute.
- OEE 100% and quality 100% are the same placeholder. Quality is the share of non-null telemetry values. Utilization is `min(1, throughput / 720)`, so any proxy above 720 becomes 100% OEE. Slide 17 forbids fabricated successful scores.

Where the real production numbers are: Mongo `payload.skuProduction` (`volume`, `dailyVolume`, `dailyTarget`, `total` / parts). Node-RED already writes that. The card should read it. Do not treat Timescale `signal_value` on `P*M*S*` sensors as a part counter.

## 2026-10-13 — Run compute 504 on CCPP (browser)

Operator: Jesco Spica. Plant already existed. No new simulation was started for this capture.

### What failed

Only one request failed. The other four in the same Network panel stayed successful (not marked red):

- `GET .../history?tenant=6a03bb…` (tenant id truncated in the screenshot)
- `GET .../vcpps-context?vcppsId=VCPPS-20121a09-da1e-…`
- `GET .../vcpps-simulation-state?vcppsId=VCPPS-20121a09-…`
- `GET .../telemetry-window?vcppsId=VCPPS-20121a09-…`
- `POST /intelligence/api/modeling-context` — **504**

Failed call:

- URL: `POST https://intelligence.tiemac.com/intelligence/api/modeling-context`
- Status: `504 Gateway Time-out`
- Response body: nginx HTML error page, `nginx/1.27.3`, `Content-Type: text/html`, `Content-Length: 160`
- Remote address: `45.17.104.90:443`
- Response `Date`: `Tue, 13 Oct 2026 10:11:06 GMT`
- Timing: stalled 0.42 ms, request sent 0.24 ms, **waiting for server response 1 min**, content download 0.77 ms
- UI copy that followed: "Could not save configuration to the server." / "Run compute did not complete for this context." / "API 504: Gateway Time-out"

The 60-second wait matches the public vhost. `dashboard/client/nginx.conf` server `intelligence.tiemac.com` location `/` proxies to `oauth2-intelligence:4180` and does not set `proxy_read_timeout`, so nginx uses 60s. Inner timeouts are longer: `OAUTH2_PROXY_UPSTREAM_TIMEOUT=500s` on `oauth2-intelligence`, and `proxy_read_timeout 300s` on `intelligence/gateway` location `/intelligence/api/`. The browser never received the FastAPI body. A backend 503 ("configuration saved, compute failed") would only appear if the handler returned inside that 60s.

Handler that the POST hits: `create_modeling_context` in `backend/app/main.py`. It writes the session, then calls `compute_and_persist_run_dashboard(run_id, force_refresh=True)` in the same request. That path runs Spark/pandas materialization (`backend/app/run_compute.py`), which loads the telemetry window through `query_sensor_telemetry` (`backend/app/telemetry_adapter.py`).

### Request body that was sent

Readable fields from the Payload panel. Tenant id and user id were truncated in the screenshot; do not invent the missing characters.

- `vcpps`: `VCPPS-20121a09-da1e-4bf6-962a-0486d2f6dea5-179136778728`
- `tenant`: prefix `6a03bb3e76f8` (rest truncated)
- `user_display_name`: `Jesco Spica`
- `sku_mode`: `all`
- `sku`: `""`
- `sku_values`: `["SKU-001", "SKU-002", "SKU-003", "SKU-004"]`
- `target_skus`: same four ids
- `stream`: `stream-1`
- `horizon`: `shift`
- `modeling_type`: `agentic_orchestration`
- `agentic_enabled`: `true`
- `selected_descriptive_models`: `anomaly_detection`, `predictive_maintenance`, `forecasting`
- `goals`: `anomaly_detection`, `constraint_lookup`, `draft_control_logic`, `explain_system_behavior`
- `time_window.start_utc`: `2026-10-13T04:08:00.000Z`
- `time_window.end_utc`: `2026-10-13T08:08:00.000Z`

UI time pickers showed `10/13/2026 06:08 AM`–`10/13/2026 10:08 AM`, which is that UTC window in UTC+2.

UI scope line: "Selected scope: All SKUs: SKU-001, SKU-002, SKU-003, SKU-004".

### What this capture does not prove

- It does not show the earlier video failure where "Available Data: 8,437,578" sat next to a 504. In this capture `telemetry-window` completed.
- It does not show whether ws-a was still computing after nginx closed the client connection.
- It does not show the Timescale schema, the SQL, or an Influx call. `CLOSED_POINTS.md` already records prod `/ready` as `telemetry_backend: timescale`. That is a different check from this POST.

## 2026-10-13 — SKU list is the demo constant

CCPP template `industry-templates/combined_cycle_power_plant/Smart_Manufacturing_Combined_cycle_power_plant_FILLED.json` has `SKU1`–`SKU10` under `skuProduction` and `data.processAreas` (10 SKUs, 46 process-area names, 285 machines, 1625 sensors, 996 actuators).

The Run POST sent `SKU-001`..`SKU-004`. Those four strings are hardcoded:

```109:114:frontend/src/views/ContextSelector.vue
const DEFAULT_SKU_OPTIONS = [
  { id: 'SKU-001', label: 'SKU-001' },
  { id: 'SKU-002', label: 'SKU-002' },
  { id: 'SKU-003', label: 'SKU-003' },
  { id: 'SKU-004', label: 'SKU-004' },
]
```

`toSkuOptions` keeps that list whenever `available_skus` is empty:

```496:498:frontend/src/views/ContextSelector.vue
function toSkuOptions(values: string[], fallback: Array<{ id: string; label: string }>) {
  if (!values.length) return [...fallback]
  return values.map((value) => ({ id: value, label: value }))
}
```

`vcpps-context` in this capture was not a 504, and the UI still showed the four demo ids. The context response therefore arrived with an empty `available_skus` (confirm by opening that response Preview). `build_vcpps_context` in `backend/app/services.py` fills `available_skus` from Mongo `data.processAreas` keys and `skuProduction` keys, and only then from telemetry. An empty list means that lookup did not see `SKU1`–`SKU10` on the live document.

Mode `all` then submits every option in `skuOptions`, so the compute scope is the demo list, not the plant.

## Code map for the next change

Do not raise the public nginx timeout as the fix. The requirements deck forbids that as the primary remedy.

1. `POST /api/modeling-context` must acknowledge the saved configuration and return a run id without waiting for `compute_and_persist_run_dashboard`. Compute status has to be a separate read. This is the 504 on this capture.
2. SKU options must be the plant's `SKU1`–`SKU10` (or whatever the live vCPPS actually stores). Remove the silent fallback to `SKU-001`..`SKU-004` when the plant context is loaded.
3. Hierarchy and telemetry reads used to open the dashboard must not `SELECT` the whole window into one pandas frame. `query_sensor_telemetry` and `_build_telemetry_operator_plant_hierarchy_v2` currently do that. Mongo `data.processAreas` is the hierarchy source that already matches the plant.
4. KPI cards from `_kpi_proxy_from_frame` in `backend/app/run_compute.py` are a telemetry placeholder. Production numbers for this plant live on the vCPPS document in `skuProduction` (volume, dailyTarget).

## 2026-10-13 — Deployed save/compute split, then chart flicker

Commit `1dd5a6e` is on `main`. After `deploy-webserver`, `intelligence` and `intelligence-ws-a` were recreated (about 27 minutes up at the check). `oauth2-intelligence` was not recreated.

Observed on CCPP (`VCPPS-20121a09-da1e-4bf6-962a-0486d2f6dea5-179136778728`):

- Open Dashboard no longer waits inside `POST /api/modeling-context`. The overview opens and shows "Run compute is still in progress."
- A forecast chart did render on a later poll (about 09:25–10:45 local). The plot is only the last 24 buckets (`tail(24)` in `backend/app/run_compute.py`), not the full 04:08–08:08 UTC window.
- While polling, `GET /api/dashboard` 504s cleared that chart and the panel fell back to "Building forecast...". The next successful poll drew it again.
- The same screen fired repeated `health-monitoring` and `behavior-profiles` calls, many of them 504. Cause: `showHealthSection` / `showBehaviorSection` mounted those panels whenever `isLoading` was true, and each 4s poll set `isLoading`. `ZoneStatus` also calls health monitoring on mount.
- Anomaly on that run failed closed: container is missing `/app/models/live/anomaly/trained_model.pkl` and `scaler.pkl`. Forecast did not depend on those files.

## 2026-10-13 — Keep the chart, stop the side-panel storm

Follow-up pushed after `1dd5a6e`. Same rule: public nginx timeout stays at 60s.

- `useDashboardData` keeps the last good dashboard when a later poll returns 504, and a quiet poll does not set `loading` when a chart is already on screen.
- An in-progress payload with no forecast points does not replace a chart that is already visible.
- Health and behavior panels mount only after `run_compute_in_progress` is false. `ZoneStatus` skips its health overlay while compute is in progress (`defer-health`).

## 2026-10-13 — Save and compute split (deployed in 1dd5a6e)

The 60s nginx cut on the save button is handled by moving compute off the POST. No timeout change.

- `POST /api/modeling-context` saves the session and returns `run_id`. `start_run_compute` in `backend/app/run_jobs.py` runs `compute_and_persist_run_dashboard` on a daemon thread in the one uvicorn worker.
- `GET /api/dashboard` does not run that compute inside the request. While the job is `queued` or `running` it returns `meta.run_compute_in_progress=true`. The UI polls every 4s (`frontend/src/composables/useDashboardData.ts`). A finished result is read from the existing cache (`blocking=False`). A failed job sets `meta.run_compute_terminal=true` so the UI does not restart it in a loop.
- `GET /api/optimization/comparison` also refuses to compute inside the request while a job is active.

Not durable across a process restart. Not the SKU fix (`SKU-001`..`SKU-004` still goes out when `available_skus` is empty). Plant hierarchy can still be a separate slow request.

## Alignment with the requirements deck

Matches now:

- Slide 25 / SCL-12, first half: configuration save returns on its own. The browser is not held for the whole compute.
- NFR-04 for the Open Dashboard POST: that call is no longer the 60s 504.
- Slide 28 / SCL-19, this follow-up: a drawn forecast stays on screen when a later poll fails. Health and behavior do not start while compute is still marked in progress.

Does not match yet:

- The job is a thread inside the one `uvicorn` process (`intelligence-ws-a`). Slide 25 also requires a durable job record, resume after restart, and an idempotency key stored outside that process. Mongo `modeling_context_sessions` (`run_id` unique) and `run_dashboard_outputs` are the stores to use. A restart still drops a job that has not written its result.
- CP01 Timescale parity (one CCPP series compared with Grafana) is not evidenced.
- CP02 manifest / paged hierarchy is not started. Opening the plant can still 504 on `vcpps-context` or `telemetry-window`.
- SKU scope is still the demo list `SKU-001`..`SKU-004` when `available_skus` is empty. CCPP template keys are `SKU1`..`SKU10`.
- Forecast display is capped at 24 buckets. A longer selected window does not draw more points until that cap changes.

## 2026-10-13 — SKU ids from the vCPPS document (pushed after f03dd46)

The requirements deck does not list `SKU-001`..`SKU-004`. Slide 32 says the large CCPP proof is a four-SKU, four-hour run, with a correct Timescale read and no save/compute coupling or 504. Slide 9 says MongoDB stays the configuration source. The browser capture showed the form sending the demo ids because `available_skus` was empty. Mode `all` ignores that list inside compute, so this did not by itself cause the 504. It does make the scope line, and any single-SKU run, the wrong plant ids.

- `build_vcpps_context` used to read SKU keys only from the sample file. A live CCPP is not in that file, so `available_skus` came back empty.
- The UI then substituted `DEFAULT_SKU_OPTIONS` (`SKU-001`..`SKU-004`) in `ContextSelector.vue`. Mode `all` still ignores that list inside compute (`all_mode_ignores_sku_filter` in `run_compute.py`), but the scope line and any single-SKU run were the demo ids.
- The old empty-list fallback called `query_available_skus`, which `SELECT`s the telemetry window into pandas just to list `activeSku`. That call is no longer on the context path.
- Live keys now come from Mongo `vcpps` via `list_vcpps_sku_ids`: key names only, from `payload.data.processAreas`, `payload.processAreas`, and `payload.skuProduction` (plus a nested `payload.payload` copy). The plant tree is not loaded.
- After a plant context loads, an empty key list stays empty. The demo four ids remain only on the form before a plant is chosen.

## 2026-10-13 — Open Dashboard shows a no-data shell while compute runs

SKU check on CCPP `VCPPS-20121a09-da1e-4bf6-962a-0486d2f6dea5-179136778728`: `GET vcpps-context` returned `available_skus` `SKU1` through `SKU10` and `warnings: ["SKU options were read from the live vCPPS document."]`. `active_sku` was null. That part matches the document.

Open Dashboard switched immediately and the overview stayed empty except "Run compute is still in progress." Process Area Status said "No process area status is available for this run yet." Minutes later the same page filled in one step: OEE 100.0%, throughput 44,800 units/hr, downtime 0.0 min, quality yield 100.0%, Process Area P1 with 3 alerts. A following SKU1 run showed the same empty shell again.

Slide 28 / SCL-19 requires six distinct states: loading hierarchy, loading telemetry, computing, partial output, failure, and no-data. Slide 10 says show the containers early, stream status, and render results progressively. Slide 28 also says process-area cards appear immediately and partial results stay labeled so the user can browse while compute continues. The empty sentence is the no-data state. Showing it during `run_compute_in_progress` mixes computing with no-data. The page does open immediately, which is the "containers early" part. It does not keep a computing label on the process-area block, and it does not paint area cards before the job finishes.

The numbers that appeared are still `_kpi_proxy_from_frame` in `backend/app/run_compute.py` (coverage and gap proxies). Slide 17 forbids fabricated successful model scores. `skuProduction` on the vCPPS document is still not the KPI source.

## 2026-10-13 — CP01 attribution slice (MIG-19)

Not a CP01 PASS. Grafana parity, tenant mapping, and bounded SQL are still open.

`_zone_cards_from_frame` stamped every process-area card `source=live_influx` and the bullet `Source: Influx`, including when `telemetry_backend()` is Timescale. The overview then hid any card whose source was `live_timescale`, and the configuration time-window line rendered only for `live_influx`. Slide 18 / MIG-19: the provider label has to match the runtime source.

- Card source and the bullet now follow `source_fields_for_backend`.
- The overview treats `live_timescale` as live data and prints `Source: Timescale` or `Source: Influx`.
- The available-data line includes that same provider name.

## 2026-10-13 — Throughput card reads skuProduction

The overview throughput card no longer uses `_kpi_proxy_from_frame` when the live vCPPS document has daily production figures.

- `sku_production_window_units` sums `dailyTarget` for the selected SKUs, or `dailyVolume` when `dailyTarget` is missing. `volume` is not used. An empty SKU list (mode `all`) sums every key.
- The daily total is scaled by `window_seconds / 86400`, so a `dailyTarget` of 960 over the 4-hour CCPP window is 160 units for that window, not 960 units/hr. The card unit is `units` and the note is `From vCPPS skuProduction`.
- `load_vcpps_sku_production` uses the same vCPPS match as `list_vcpps_sku_ids` and projects only `skuProduction`.
- OEE, downtime, and quality yield still come from the telemetry proxy. Those fields are not on `skuProduction`. If the document or the daily figures are missing, the throughput card stays on the previous telemetry value.

## 2026-10-13 — Hierarchy uses the vCPPS document, not the telemetry scan

`GET /api/plant-hierarchy/v2` was calling `build_live_operator_plant_hierarchy_v2` first. That function does not read BaSyx. It groups telemetry rows into process areas, sets every actuator count to 0, and keeps only the first 12 sensor names. Because that result is marked `source=live`, the endpoint returned it and never reached Mongo `data.processAreas`.

- The v2 endpoint now loads the vCPPS document first and builds the hierarchy from `data.processAreas` (areas, machines, sensors, actuators).
- The telemetry scan runs only when that document is missing.
- Sensor and actuator counts use the full lists on the machine. The detail pane still shows at most 8 sensor rows.
- `build_live_plant_hierarchy` returns nothing when BaSyx answers with the milling demo fallback, so that demo is not shown as the selected plant.

## 2026-10-13 — Timescale label seen on CCPP; KPI cards handed off

Overview for `VCPPS-20121a09-da1e-4bf6-962a-0486d2f6dea5-179136778728` after `e4e266a`: Process Area P1, P10, and P11 show `Source: Timescale` on the badge and in the bullet. That matches MIG-19 for the label.

The same cards still say `Live telemetry (heuristic)`, severity Critical, 3 alerts, recency 7303s. In `_zone_cards_from_frame`, recency at or above 600s is mapped to critical and `alertsCount` 3. That is the heuristic, not a signed-off plant alarm, and not the production KPI.

The other developer is taking production KPI cards and throughput from Mongo `skuProduction`. This track leaves `_kpi_proxy_from_frame` and the KPI card payload alone.

Next on this track, still CP01, still not a PASS: one CCPP series compared with Grafana (same tenant, time window, row count). Slide 20 Gate A stays in front of hierarchy paging and the 10k scale work.

## 2026-10-13 — Grafana screenshots for one CCPP series

Saved under `docu/intelligence-update/evidence/`. Not a CP01 PASS. The windows are not the same four hours.

- Intelligence form: 13 Oct 2026 11:45–15:45 local, available range 7 Oct 12:32–13 Oct 17:45, 10,507,788 points, label Timescale. File: `2026-10-13-intelligence-time-window.png`.
- Grafana Overview, Jamaica Public Service Company, picker `Combined cycle power plant - 1791367718720`, sensor `P10M1S4`. File kept: `2026-10-13-grafana-sensor-P10M1S4.png`. The Last-4-hours overview and the Trend Outlook shot were removed; that chart is throughput, not this sensor.
- Datasources: Influx `TAAIB Telemetry` and PostgreSQL `TAAIB Timescale` (default). File: `2026-10-13-grafana-datasources.png`.
- `information_schema.tables` lists `taaib_tenant_6ac61f6b.sensor_telemetry` and `taaib_tenant_6ac61f6b.vcpps_labels`. The character after `61` is hex `f`, not the digit `1` and not the letter `l`. A query spelled with the digit fails: relation does not exist. File: `2026-10-13-grafana-schema-sensor-telemetry.png`.

Earlier Intelligence plant id ended `179136778728` with tenant prefix `6a03bb3e`. This Grafana schema is `taaib_tenant_6ac61f6b` and the picker suffix is `1791367718720`. The count query shows those are different vCPPS ids.

Overlap of the two clocks, if both are UTC+2: about 13:50–15:45. The SQL below pins 11:45–15:45+02 so the count matches the Intelligence form, not Grafana "Last 4 hours".

## 2026-10-13 — Schema confirmed, comparison window pinned to the form

`information_schema` shows `taaib_tenant_6ac61f6b.sensor_telemetry` (hex `f` after `61`). The comparison query uses the Intelligence form window, `2026-10-13 11:45:00+02` through `15:45:00+02`, not Grafana Last 4 hours. Grafana's time picker can stay on Last 4 hours; the SQL does not use it.

## 2026-10-13 — Reference series P10M1S4 from Timescale

Datasource `TAAIB Timescale (Jamaica Public Service Company)`, table `taaib_tenant_6ac61f6b.sensor_telemetry`. Window `2026-10-13 11:45:00+02` to `15:45:00+02`. Sensor `P10M1S4`. Screenshot: `docu/intelligence-update/evidence/2026-10-13-grafana-P10M1S4-counts.png`.

| vcpps_id | points | first_point | last_point | min | max | avg |
|---|---|---|---|---|---|---|
| `VCPPS-20121a09-da1e-4bf6-9b2a-8486d2f6dea5-1791367718720` | 320 | 2026-10-13 11:45:41 | 2026-10-13 15:44:56 | 5.44 | 25 | 19.4 |

This is the Grafana/Timescale reference for that sensor and window. The earlier Intelligence plant id ended `179136778728` (`962a` / `0486d2f6dea5`). This row ends `1791367718720` (`9b2a` / `8486d2f6dea5`). Those are different vCPPS ids. The green Grafana line (about 25, down to about 5, back toward 18) matches this min/max/avg. Intelligence Trend Outlook is throughput and is not this sensor.

## 2026-10-13 — Intelligence scope row count for P10M1

Workflow scope on the same form window, machine `P10M1` selected. Screenshot: `docu/intelligence-update/evidence/2026-10-13-intelligence-scope-P10M1.png`.

The detail panel says: 5 sensor channels, 1,600 telemetry rows, source `timescale.sensor_telemetry`, sensors `P10M1S1`–`P10M1S5`. The count is `len(machine_group)` in `_build_telemetry_operator_plant_hierarchy_v2` (`backend/app/services.py`). The sentence says "in process area P10"; the number is the selected machine, not the whole area.

`1,600 / 5 = 320`. That is the Grafana count for `P10M1S4` in `2026-10-13 11:45:00+02`–`15:45:00+02`. Row-count parity for this machine holds when the form is that plant (`…1791367718720`) and that window. This screen does not print the vCPPS id or the clock, and it does not show min 5.44 / max 25 / avg 19.4. CP01 stays open on value parity.

## 2026-10-13 — Throughput 44,800 is not parts produced

The overview card `44,800 units/hr` is not Node-RED parts and not Mongo `skuProduction`. CCPP sensor ids (`P10M1S4` and the rest) do not match `_PRODUCTION_SIGNAL_HINTS` (`produced_units`, `part_counter`, and the other counter names) in `backend/app/run_compute.py`. With no counter, the KPI mean falls through to `throughput_proxy`.

`influx_native_pipeline.py` sets that column to the bucket's telemetry `row_count` multiplied by `3600 / bucket_seconds`. It is samples per hour, labeled units/hr. One sensor in this window is 320 points over about four hours, about 80 samples/hour. Node-RED `0` parts produced is the production fact. This card stays with the other developer (`skuProduction`). Do not use it to judge CP01. The handoff section at the top of this log is the note for that developer.

## 2026-10-13 — Scope tree from the vCPPS document

`GET /api/plant-hierarchy/v2` used to call `_build_telemetry_operator_plant_hierarchy_v2` first. That function `SELECT`s every sensor row in the window (`query_sensor_telemetry`) and builds the tree in pandas. On CCPP that is the scope screen the operator opened (1,600 rows on `P10M1`, source `timescale.sensor_telemetry`).

When the Mongo document has `data.processAreas` (or root `processAreas`), the handler now returns `build_operator_plant_hierarchy_v2_from_payload` and does not issue that scan. Timescale remains the fallback only when the document has no process areas. Compute (`run_compute`) still loads the full window. That is the next bound on this track, not KPI cards and not CP02 paging.

## 2026-10-14 — KPI card no longer shows placeholder OEE and quality as production

The 44,800 units/hr figure is the telemetry sample-rate proxy. When `skuProduction` has a daily target, the throughput card keeps the window-scaled document value. OEE, downtime, and quality yield are not on that document, so those three cards are `sourceMode=unavailable` with the note "Not on the vCPPS document" instead of 100%, 0 min, and 100%. The telemetry placeholders remain only when the document has no daily figure. `_kpi_proxy_from_frame` is still used by the model path.

## 2026-10-14 — Overview keeps a computing state while the run is in progress

Slide 28 / SCL-19. The empty sentence "No process area status is available for this run yet." is the no-data state. Showing it while `run_compute_in_progress` is set mixed computing with no-data.

- The overview badge says Computing while that flag is set.
- KPI, insight, trend, and maintenance copy says the run is still computing. After the job finishes with nothing to show, the no-data sentence remains.
- A failed run says the run failed, including when the page is serving the previous successful result.
- Process-area cards for the wait come from `GET /api/plant-hierarchy/v2` (the vCPPS document). They are labeled Source: vCPPS document and "Telemetry still computing". They are not telemetry scores. Live cards replace them when compute returns zone status. If some live cards are already present, the block is labeled Partial.
- This does not change `run_compute` or the Timescale window load.

## 2026-10-14 — Four-machine overview stays on the familiar cards

Slide 28, the 4-machine half. A plant with 4 machines or fewer still gets process-area cards immediately, using the existing card wording and the existing Root Cause click once live status arrives. It does not get the large-plant Computing chip or the "browse the plant document" line. Plants with more than 4 machines keep that computing state. Machine, sensor, and actuator expansion stays on the Plant Hierarchy page. `run_compute` is unchanged.

## 2026-10-14 — Clock count uses the form window

`GET /api/telemetry-window` used a 168-hour lookback for `row_count`. The Start/End fields and the machine checkboxes did not affect that number. The form now sends Start and End. `row_count` is `COUNT(*)` for that interval: sensors and actuators, the whole plant, no machine filter. `available_start_utc` / `available_end_utc` stay the lookback discovery range so the pickers can still clamp. The run path is unchanged: it already uses Start/End, still ignores machine checkboxes, and still loads every sensor in one query.

## 2026-10-14 — Form window count matches Timescale

Checked after `596ebf3` on plant `VCPPS-20121a09-da1e-4bf6-9b2a-8486d2f6dea5-1791367718720`. Form Start/End `2026-10-13 11:45`–`15:45` local (UTC+2). Available-data line stayed the lookback range: Oct 7, 2026 2:25 PM – Oct 14, 2026 2:23 PM.

Intelligence step 7: **289,920** data points, sensors and actuators, whole plant (Timescale). Screenshot: `docu/intelligence-update/evidence/2026-10-14-intelligence-window-289920.png`.

Same window in Grafana, datasource `TAAIB Timescale (Jamaica Public Service Company)`:

```sql
SELECT COUNT(*) AS points
FROM taaib_tenant_6ac61f6b.sensor_telemetry
WHERE vcpps_id = 'VCPPS-20121a09-da1e-4bf6-9b2a-8486d2f6dea5-1791367718720'
  AND time >= TIMESTAMPTZ '2026-10-13 11:45:00+02'
  AND time <= TIMESTAMPTZ '2026-10-13 15:45:00+02';
```

Result: **289920**. Screenshot: `docu/intelligence-update/evidence/2026-10-14-grafana-window-count-289920.png`.

The two numbers match. This is the whole plant, every signal type, not one sensor. `P10M1S4` in this same window is still 320 points. `289920 / 320 = 906`, so about 906 signals have that cadence. The clock line does not show min/max/avg, and machine checkboxes still do not change it. CP01 stays open.

## Next on this track

The clock count and the batched machine read are in. Do not repeat the 289,920 check.

Still open:

- The P10M1S4 value check is done. Do not repeat it.
- Document signals with zero rows are counted on the run after `07d7cf9`. The overview states how many. The id list is on `meta.telemetry_signal_gaps`.
- CP02 paged hierarchy is not started.
- Do not shrink the set to avoid a 504. Do not raise the public nginx timeout. Do not put min/max/avg on the hierarchy screen. KPI cards stay with the other developer.

Server log for ws-a around `2026-10-13 10:11:06 GMT` is still missing: whether the session row was written, and the first line of `compute_and_persist_run_dashboard` / Spark.

## 2026-10-14 — Saved run survives a restart

Slide 25, the saved-run half. The configuration was already stored before compute finished. The job status lived only in the worker process, so a restart dropped a run that had not written a result.

- The job status is now stored on the same modeling-context session (`run_compute_job`). The Timescale read inside `compute_and_persist_run_dashboard` is unchanged.
- A repeated submit sends `idempotency_key`. The second submit returns the saved setup and does not start another run.
- After a restart, a job left queued or running is marked failed with "The server restarted before this run finished. The saved setup is still here."
- The overview shows that reason and **Retry this run**. Retry calls the same run id. The form does not have to be filled in again.
- This is not a checkpoint PASS. The worker is still one thread, and the compute still loads the window the way it did before.

## 2026-10-15 — Signal stats and a batched machine read

Zayn's production cards, the 4-machine overview, and the saved run are on `main` (`7c97d20`, `361b106`, `b9a44ff`). His next part waited on a sensor min/max/avg check and a batch read for the selected machines.

- `GET /api/telemetry-signal-stats` returns `points`, `min`, `max`, and `avg` for one `signalId` in the given window. This is the Grafana spot check. It is not a line on the Plant Hierarchy card. Slides 5 and 28 keep that screen as it is.
- The reference row remains `P10M1S4` on `…1791367718720`, `2026-10-13 11:45`–`15:45` +02: 320 points, min 5.44, max 25, avg 19.4. Compare the endpoint to that row after `ws-a` is recreated. The clock count of 289,920 is a different question (the whole plant).
- The run read no longer uses one `signal_type=sensor` query. It reads sensors and actuators in batches of machines (`TELEMETRY_MACHINE_BATCH_SIZE`, default 20). With no machine list, the batches are every machine that has rows in the form window. With a hierarchy selection stored on the session, the batches are only those machines.
- Applying a selection on Plant Hierarchy stores the machine ids on the session. The run already in progress keeps the read it started with. Retry, or the next Open Dashboard, uses the stored list.
- A failed batch fails the read. Rows with a blank `machine_id` are still fetched when the read is the whole plant. KPI cards are unchanged.

## 2026-10-15 — P10M1S4 matches Grafana

Live `GET /api/telemetry-signal-stats` after `5da9abd`, plant `VCPPS-20121a09-da1e-4bf6-9b2a-8486d2f6dea5-1791367718720`, signal `P10M1S4`, window `2026-10-13T09:45:00Z`–`2026-10-13T13:45:00Z` (11:45–15:45 +02). Screenshot: `docu/intelligence-update/evidence/2026-10-15-intelligence-P10M1S4-stats.png`.

| | points | min | max | avg |
|---|---|---|---|---|
| Intelligence | 320 | 5.4442 | 25 | 19.4161 |
| Grafana | 320 | 5.44 | 25 | 19.4 |

`source` is `live_timescale`. The extra digits are the same values; Grafana rounded them. This is one signal, not the 289,920 whole-plant count, and not a CP01 PASS.

## 2026-10-15 — Computing state stays visible while the page stays usable

Slide 10 says stream status and render results progressively. Slide 28 says a large plant should feel progressive rather than stalled, and the operator can browse while compute continues. SCL-19 already names the computing state. The deck does not ask for a full-page cover, and it does not ask for a percent complete.

The overview for a plant larger than 4 machines keeps the Computing chip, adds a moving bar under the title, and shortens the waiting sentences to "Still reading telemetry." The plant cards stay on screen. A 4-machine plant does not get that bar.

## 2026-10-15 — Missing anomaly model no longer says Influx

The overview badge `LIVE INFLUX IF UNAVAILABLE` is the model id used when `trained_model.pkl` is missing. The zone cards on that same run already say Timescale. The badge now says "Anomaly model unavailable". The id in the payload is unchanged.

## 2026-10-15 — Document signals with no rows are counted

A finished run compares sensor and actuator ids on the vCPPS document with the ids present in the Timescale rows it read. The overview line is `N of M document signals have no rows in this window.` It stays on screen when N is 0, so a complete window is visible. The id list is `meta.telemetry_signal_gaps.missingSignalIds`. An empty machine list uses the whole document. A machine list stored on the session limits both the read and this count. A signal with a row counts even when the value is null. KPI cards are unchanged.

## 2026-10-15 — Session delete and a hierarchy selection that starts a new read

Slide 20, Gate A-G02. A narrower machine selection is the operational scope. The previous Apply button kept that selection in the browser. The finished run was still the whole plant, and the area list was not cut down to those machines.

- Recent Sessions has Delete. It removes that session from Mongo `taaib.modeling_context_sessions` and the saved dashboard from `run_dashboard_outputs`. A run that is still computing cannot be deleted.
- Apply selected scope writes the machine ids on the session and starts the Timescale read again. Select all stores an empty list, which remains the whole plant. A subset is the only machine filter. If a read is already running, the new scope starts after it finishes.
- The overview sentence for document signals is shown when the count is zero as well as when it is not. A missing document list says so instead of leaving the line blank.
- This is not a Gate A PASS. The anomaly model file is still missing, and the server trace for the 13 Oct 504 is still missing. KPI cards are unchanged.

## 2026-10-15 — Whole-plant document is 906 unique signals, and this run had no gaps

The clarification on Gate A-G02 stands. Slide 19's `P10M1S4` / 320 points is a reference check. The analytical set is every applicable sensor and actuator on the selected vCPPS for the selected window. Chunking does not drop signals. Grafana is not the boundary.

The overview line on the new whole-plant run reads `0 of 906 document signals have no rows in this window.`

The CCPP template has 1,625 sensor entries and 996 actuator entries because the same ids repeat across SKU1–SKU10. Unique ids are **906** (560 sensors, 346 actuators). `289,920 / 320 = 906`. Every unique document signal has rows in that window. Zero is a reported result, not a hidden gap. This is the completeness half of A-G02 for that whole-plant window. It is not a Gate A PASS.

A Timescale run no longer opens the optional Influx event tables (`iox.states`, faults, PLC trace, BP observations). Those tables are not the analytical dataset. The sensor and actuator read stays the full window.

## 2026-10-15 — Running-process inventory and the two 504s

Slide 13 MIG-01 and slide 20 A-G01. `GET /api/telemetry-access` is answered by this process. It lists the live driver, the document-signal dataset, the skipped Influx event tables, and whether the anomaly, forecast, and maintenance model files are on disk. It does not return secrets or telemetry rows.

Slide 20 A-G05. The 13 Oct 504 is the browser capture: nginx closed `POST /api/modeling-context` at 60 seconds while compute was still inside that request. The earlier video 504, beside a large row count, is the same class and was not in that capture. Both are mitigated by the save returning immediately and compute continuing on the same run. Neither is a reason to drop signals.

Slide 17 MIG-16 and slide 20 A-G03. A missing model file is reported as unavailable. The compatibility text no longer tells the operator to read Influx when the profile source is Timescale. The overview line on a new run says the window was read from Timescale and the Influx event tables were not used.

Gate A is not PASS. A-G04 live small-plant check is recorded (Tire_Line_100312). The anomaly model file is still absent, so no anomaly score exists.

## 2026-10-15 — Live inventory confirms the Timescale contract

The operator opened `GET /api/telemetry-access` on the running site. The body says `backend: timescale`, `influxEventTables: skipped`, and anomaly, forecast, and maintenance models are `unavailable`. The analytical paths are the window count, the one-signal stats check, and the batched sensor/actuator read. The Influx event tables and the label-input helper are classified as skipped. Both gateway timeouts are in that body: the 13 Oct nginx 504, and the earlier large-count 504 as the same request-budget class. This is the running-process inventory for A-G01 and the classification for A-G05. It is not a Gate A PASS.

## 2026-10-15 — Manifest 500 on Plant Hierarchy

Live Plant Hierarchy showed `API 500` on `GET /api/plant-hierarchy/manifest`. The helper returned `sku` and the handler also passed `sku=`, so response construction raised. The handler now drops the helper `sku` before building the body. The UI falls back to the full hierarchy if the manifest call still fails.

## 2026-10-15 — Hierarchy manifest and machine pages (**Part 2**)

Slide 22 SCL-01 and SCL-02. This is **Part 2** of the weekly program (see table at top). Slide 28 SCL-19 keeps the familiar screen for a small plant. **Part 3** is SCL-03 (stable tokens + revision), not started here.

- `GET /api/plant-hierarchy/manifest` returns area ids, labels, and machine/sensor/actuator counts. It does not return machine cards or signal lists.
- A plant with more than 4 machines uses that manifest first. **Show machines** loads 20 cards. **Load more machines** uses the next cursor. Opening a card loads that machine's sensors and actuators.
- **Select all** loads selection keys in pages of 100. Those keys do not include signal lists. Apply still stores an empty machine list when every machine is selected, so the Timescale read stays the whole window.
- A plant with 4 machines or fewer still calls `GET /api/plant-hierarchy/v2` and keeps the full cards.
- This does not change which signals a run analyzes. An empty machine list remains the whole plant. A subset still limits the read to those machines.

## 2026-10-15 — Forecast chart draws the selected window

The trend chart kept `tail(24)` history buckets, then a shift horizon cut that list again. A 4-hour window could not draw its own buckets.

- History points are the buckets inside Start and End. A window longer than 24 buckets stays on the chart.
- The horizon limit still caps only the future forecast points. It no longer drops history inside the selected window.
- The Timescale read and the plant-hierarchy pages are unchanged.

## 2026-10-15 — Overview names the run stage

Slide 10 asks the page to say what the run is doing. A long job stayed on one Computing line until the whole result appeared.

- The overview sentence is one of three: queued, reading the selected window, or scoring the selected window.
- There is no percent. The large-plant Computing chip stays. A plant with 4 machines or fewer does not get that chip.
- The Timescale read and the plant-hierarchy pages are unchanged.

## 2026-10-15 — Partial cards stay on screen while scoring continues

Slide 10 and slide 28. The stage line said scoring, but the KPI cards and process-area scores still arrived in one step at the end.

- Once those cards are ready, the overview keeps them and labels the block Partial. Scoring continues.
- A plant document throughput still replaces the telemetry placeholder. OEE, downtime, and quality yield stay unavailable when that document value is present.
- The partial copy is dropped when the job finishes or fails. It is not the saved result after a restart.
- The Timescale read and the plant-hierarchy pages are unchanged.

## 2026-10-15 — Document throughput shows while the window is still being read

Slide 10. The Partial cards waited until scoring. On a large plant the long wait is the read, and the throughput number is already on the plant document.

- While the overview says "Reading the selected window.", the throughput card uses the document figure for that window.
- OEE, downtime, and quality yield stay unavailable. No telemetry placeholder is shown before the read finishes.
- When the document has no daily figure, those cards wait until the read, the same as before.
- The Timescale read and the plant-hierarchy pages are unchanged.

## 2026-10-15 — Forecast history draws while scoring continues

Slide 10 and slide 28. The selected window was already kept on the finished chart. That history line still waited until the future score finished.

- Once the window has been read, the history buckets draw while scoring continues.
- The future line is not on that early chart. It appears when scoring finishes.
- Cards already on screen stay. The Timescale read and the plant-hierarchy pages are unchanged.

## 2026-10-16 — RunOutputStore import restored; guard test added

Deploy after the forecast commits failed: `intelligence-ws-a` was unhealthy because `services.py` still called `RunOutputStore()` after that import was dropped. Marek restored the import in `62a6335`. A unit test now fails if `services.py` uses a name at module load that is not imported, and it checks `RunOutputStore` stays imported.

## 2026-10-16 — Live CCPP check after stage, partial, and forecast window

Plant: Combined cycle power plant. jpsco. Simulation left Running. Screenshots in `docu/intelligence-update/evidence/`.

- Reading stage: `2026-10-16-intelligence-reading-selected-window.png`
- Throughput 234.67 units during read, Partial chip: `2026-10-16-intelligence-partial-throughput-during-read.png`
- Scoring stage: `2026-10-16-intelligence-scoring-selected-window.png`
- Finished Current; Timescale; 0 of 906 gaps; document KPIs: `2026-10-16-intelligence-current-timescale-kpis.png`
- Trend history for the selected window, then future after Forecast starts: `2026-10-16-intelligence-trend-selected-window.png`

## 2026-10-17 — Part 2 closed in notes; Part 3 is SCL-03; CP00 log still open

**Part 2** (SCL-01 / SCL-02 hierarchy + progressive CCPP UX) is the shipped week slice. Next coding week is **Part 3 = Slide 22 SCL-03**: stable continuation tokens, revision on every page, no missing/duplicated equipment on paging, refresh, resume, or mutation. SCL-04 / SCL-05 follow after that.

**CP00 / A-G05 server trace.** Browser evidence for `2026-10-13T10:11:06Z` exists. To try recovering `intelligence-ws-a` logs on the webserver host (may already be rotated after recreates):

```bash
# On the webserver host, from the compose project directory
docker logs intelligence-ws-a --since "2026-10-13T09:50:00Z" --until "2026-10-13T10:30:00Z" 2>&1 | tee /tmp/ws-a-2026-10-13-504.txt

# If the container was recreated and that window is empty, check whether the host still has old json logs
sudo journalctl -u docker --since "2026-10-13 09:50:00" --until "2026-10-13 10:30:00" 2>&1 | rg -i "ws-a|modeling-context|504|traceback" | tee /tmp/ws-a-2026-10-13-journal.txt

ls -la /var/lib/docker/containers/$(docker inspect -f '{{.Id}}' intelligence-ws-a)/*-json.log 2>/dev/null
```

If those files are empty, say so in the next entry; do not invent a server span. Mitigation (save returns, compute continues) stays the A-G05 disposition until a real log appears.

## 2026-10-17 — CP00 server log for 13 Oct 504 is gone

On the webserver host, `intelligence-ws-a` (and the other Intelligence containers) were recreated after later deploys. `docker ps` shows containers started minutes ago. `journalctl -u docker` for `2026-10-13 09:50`–`10:30` with filters `ws-a|modeling-context|504|traceback` returned empty. There is no recoverable ws-a span for that POST. A-G05 stays on the browser capture plus the save/compute mitigation. Do not invent a server trace.

## 2026-10-17 — Part 3 SCL-03 continuation tokens

Even when a finished simulation rarely changes in Mongo, paging must still return the **real ordered equipment list** the operator started from. A bare `cursor=20` cannot prove that.

- `revision` is `sku:areas:machines:updatedAt:` plus a short hash of every ordered machine id. Add/rename/reorder equipment changes the revision even if `updatedAt` is empty.
- `nextCursor` is an opaque token (`v1|revision|offset`, base64). The next page must carry that token (and may also send `revision=`).
- If the live document no longer matches, the API returns **409** and the UI asks the operator to reload Plant Hierarchy — it does not invent duplicates or skip machines.
- Part 2 (manifest + pages) is unchanged in purpose. Part 3 makes those pages safe across refresh/resume.

## 2026-10-17 — Hierarchy paging UX fix after live check

Live CCPP: first **Show machines** could show a false "Plant equipment changed" (409) because the first page also compared the client revision. That check now runs only when a continuation cursor is present. The notice clears when a page loads. Scope keys stay `area::bare` (not double-prefixed), and Apply sends bare machine ids for Timescale. Apply still needs a saved run id and at least one ticked machine (or Select all).

## 2026-10-17 — A-G04 live small plant (Tire_Line_100312)

Operator opened plant **Tire_Line_100312** (4 machines / 2 process areas).

- **Hierarchy:** full cards immediately (Mixing & Building, Curing & Finishing). No "Show machines" / Load more. That is the small-plant path (SCL-19 / A-G04), not a paging bug.
- **Overview while reading:** badges Current + Active run, sentence "Reading the selected window.", throughput **480 units** from skuProduction, other KPI cards "Not on the vCPPS document."
- **No large-plant loading bar:** intentional. Slide 28 keeps the familiar small-plant overview; the moving bar is only for plants with more than 4 machines.
- **RCA:** correctly reports missing `trained_model.pkl` / `scaler.pkl` (A-G03 still open).
- **GenAI:** "Failed to fetch" on a test message — separate from Gate A hierarchy/telemetry; not treated as A-G04 failure.
- **Optimization Studio:** scenario cards rendered for this run.

A-G04 live UI parity for this plant is evidenced. Gate A still needs model files for A-G03.

## 2026-10-17 — SCL-04 fetch gate and SCL-05 hierarchy during compute

Slide 22.

- **SCL-04:** the UI runs at most two hierarchy page/scope-key fetches at a time (`hierarchyFetchGate`). Page size stays capped at 100 on the API.
- **SCL-05:** while Overview compute is in progress, Plant Hierarchy shows the run stage and says the operator can browse and select machines now. Hierarchy does not wait for the Timescale read to finish.

## 2026-10-17 — SCL-07 to SCL-11 bounded Timescale reads

Slide 24. Models (`trained_model.pkl` / `scaler.pkl`) stay with the other developer. This slice is query shape only.

- **SCL-07:** Timescale SQL already had tenant schema + `vcpps_id` + time. Compute now also accepts a signal IN-list, and `query_sensor_telemetry_batched` refuses a missing start/end (`unbounded_window_refused`). SKU discovery is `DISTINCT active_sku`, not a raw 168h pull.
- **SCL-08:** the analytical read is split by time (`TELEMETRY_TIME_PARTITION_HOURS`, default 1h) and by machine/signal batches. `cancel()` is checked between partitions. Row/byte caps (`TELEMETRY_PARTITION_WARN_ROWS` / `_BYTES`) warn; they do not truncate the window.
- **SCL-09:** compute stays `resolution=raw`. Aggregates are only the form window `COUNT(*)` and SKU DISTINCT.
- **SCL-10:** each partition records `durationMs`, rows, `estimatedBytes`. `TELEMETRY_EXPLAIN=1` adds EXPLAIN text on `/api/telemetry-signal-stats`.
- **SCL-11:** window count and SKU DISTINCT use a short in-process cache keyed by tenant schema, plant, purpose, and window. Raw frames are not cached.

Not a CP03 PASS. Live CCPP still has to show the same 289,920-row window after deploy. A-G03 model files are unchanged.

## 2026-10-17 — Time window pickers no longer reset each other

Setting Start then End on the configuration form used to write both fields back to the full available lookback whenever Start was briefly after End (datetime-local often lands on midnight while the operator is still picking the hour). That is why the 13 Oct 11:45–15:45 check kept jumping to ~11.9M points.

The count still refreshes from Start/End. A field outside available data is nudged onto the bound. A mid-edit inverted pair is left in place and labeled; it is not replaced by the 7-day range.

## 2026-10-17 — Live CCPP window still 289,920 after SCL-07–11

Operator set plant Combined cycle power plant / `…1791367718720`, Start **13 Oct 2026 11:45 AM**, End **13 Oct 2026 3:45 PM**. Form line: **289,920** data points, sensors and actuators, whole plant (Timescale). Available lookback stayed Oct 10–17 and is no longer the selected count. That is the SCL-07 window predicate on the ordinary dashboard interaction.

First Open after the picker/SCL-07–11 deploys showed SCL-12 restart: Failed + "The server restarted before this run finished." Setup stayed. **Retry this run** then finished Current: Timescale, Influx event tables unused, **0 of 906** document signals with no rows (560 sensors, 346 actuators), throughput **234.67** from skuProduction. Same window as 16 Oct. The first fail is a process-token mismatch after `ws-a` came up or was recreated, not a wrong Timescale count.

## 2026-10-17 — georgia-tech/production refreshed from main

Merged current `main` into `georgia-tech/production` (`d9fa3ac`) and pushed that branch only. GT-only commits stay. No push to `main`. They now have SCL-04/05, SCL-07–11, the picker fix, and the live CCPP notes.

## 2026-10-19 — CP03 mid-job resume (Timescale partitions)

Marek open item #1. Not a CP03 PASS.

- After each finished time partition, `compute_read_checkpoint` writes a slice file + `checkpoint.json` under `RUN_COMPUTE_CHECKPOINT_ROOT` (or lakehouse/tmp).
- `query_sensor_telemetry_batched` can continue from `resume_from_slice_index` (or auto when fingerprint matches).
- Spark materializer enables checkpoints for the Timescale bronze read (`--resume-from-slice`, `--checkpoint-dir`).
- `run_compute` clears the checkpoint after a successful materialization (including manifest-reuse).
- Same window + machine scope resumes; a changed fingerprint clears and starts over.
- Unit tests: `backend/tests/test_compute_read_checkpoint.py`. Concurrency gate tests already in `test_run_jobs.py`.

Still open for CP03: external worker/queue, orchestration outside the uvicorn process.

## 2026-10-19 — Live CCPP after CP03 deploy (`0369d80`)

Pipeline passed; Intelligence auto-deployed. Smoke + concurrency on CCPP `…1791367718720`, window **13 Oct 2026 11:45–15:45** (+02), **289,920** points.

- Form selected window **289,920** (Timescale). Evidence: `evidence/2026-10-19-intelligence-window-289920.png`
- Overview **Reading the selected window.** Evidence: `evidence/2026-10-19-intelligence-reading-selected-window.png`
- Finished **Current**: Timescale, Influx unused, **0 of 906** document signals missing. Evidence: `evidence/2026-10-19-intelligence-current-timescale.png`
- Second Open while first was reading stayed **Queued** (`RUN_COMPUTE_MAX_CONCURRENT=1`). Evidence: `evidence/2026-10-19-intelligence-cp03-queued-while-other-reading.png`, `evidence/2026-10-19-intelligence-cp03-reading-holds-slot.png`
- When the first finished reading, the queued run started. Evidence: `evidence/2026-10-19-intelligence-cp03-second-run-starts-after.png`
- Back-to-back second job hit Spark **Java heap space** OOM (`run-…093859`). Concurrency still OK; heap is a separate risk.

### Mid-job resume (live, same day)

Run `…105350-5361`. Interrupted Spark while partition checkpoints existed; Retry finished **Current**.

- `docker top` with `spark_materialize` + Java: `evidence/2026-10-19-cp03-resume-docker-top-spark-running.png`
- `kill` Spark PIDs + `checkpoint.json` (`next_slice_index: 4`, `slice_count: 4`): `evidence/2026-10-19-cp03-resume-kill-and-checkpoint-json.png`
- UI **Failed** after kill: `evidence/2026-10-19-cp03-resume-failed-after-kill.png`
- Retry restarted `spark_materialize` same `run-id`: `evidence/2026-10-19-cp03-resume-retry-spark-restarted.png`
- Retry finished **Current** (Timescale, 0 of 906 missing): `evidence/2026-10-19-cp03-resume-retry-current-timescale.png`

Not a formal CP03 PASS (still no external worker / orchestration outside ws-a). In-process concurrency + disk partition resume exercised live.

## 2026-10-20 — CP02 100 / 10k hierarchy fixtures

Slide 22 SCL-04 asked for measured page caps under 100- and 10,000-machine fixtures. Those plants do not exist live (10k is CP04). The remaining CP02 gap was the fixture, not another hierarchy API.

`backend/tests/test_hierarchy_pages.py` now walks:

- 100 machines, page size 20: 5 pages, 100 unique ids, no gaps.
- 10,000 machines: requested page size 500 is clamped to 100; 100 pages; 10,000 unique ids.
- Manifest still returns counts only (no machine bodies). Four-machine plants stay `smallPlant`.

SCL-06 (slide 23): pages re-read the live vCPPS document and reject a stale revision. There is no second cached tree.

This is not a live 10k plant and not a CP02 formal PASS. It closes the coded SCL-01–06 + fixture hole without touching CP03 jobs.

## 2026-10-20 — CP02 PASS accepted (CCPP is the largest live plant)

Operator decision: there will be no plant larger than CCPP. Waiting for a live 100- or 10,000-machine line is not a real next step.

Slide 34 CP02 asks for manifest / pages / lazy load and an unchanged small-plant screen. That is already the live path:

| SCL | What it means | Evidence |
|---|---|---|
| SCL-01 | First answer is counts, not the full tree | CCPP Plant Hierarchy uses `/manifest`. Template size: 10 SKUs, ~285 machines, 906 unique signals. |
| SCL-02 | Machines load in pages | CCPP: **Show machines** then **Load more** (20 per page). |
| SCL-03 | Old page token is rejected if the plant moved | Revision tokens in API. Live false-409 on first Show machines was fixed (`b128e03`). |
| SCL-04 | Caps under 100 / 10k | Live CCPP is already larger than 100 machines. 10k has no live plant; `test_hierarchy_pages.py` walks 10,000 unique ids with page size clamped to 100. UI fetch gate max 2. |
| SCL-05 | Browse hierarchy while Overview computes | CCPP run stays on "Reading the selected window." Hierarchy stays usable. |
| SCL-06 | No second tree | Pages re-read the Mongo document. Stale revision → 409. |
| Small plant | 4 machines stay familiar | Tire_Line_100312: 4/4 cards, no Show machines (A-G04, 2026-10-17). |

**PASS** for CP02. Not a Gate A PASS. Not a CP03 PASS. CP04 live-10k is the same waiver: do CCPP faults/resources, do not invent a 10k plant.

## 2026-10-20 — Models open point (scores only → I1)

Live Intelligence still has no `trained_model.pkl` / `scaler.pkl` under `models/live/{anomaly,forecast,pdm}/`. RCA correctly says unavailable (MIG-16). Tracked as **`docu/OPEN_POINTS.md` → I1** (deferred; does not block Gate A / CP01 after the PASS below).

## 2026-10-20 — Gate A / CP01 PASS (models waived → I1)

Operator decision: close Gate A and CP01 **without** live model scores. Scores are a separate deliverable on **`OPEN_POINTS.md` I1**, not a reason to keep Timescale conformance open.

| Gate A | Disposition |
|---|---|
| A-G01 | PASS — `GET /api/telemetry-access` inventory (timescale; Influx event tables skipped). |
| A-G02 | PASS — CCPP `…1791367718720`, 11:45–15:45 +02: **289,920** rows; `P10M1S4` vs Grafana; **0 of 906** document gaps. |
| A-G03 scores | **Waived** → I1. MIG-16 “unavailable” stays correct; no fabricated score. |
| A-G04 | PASS — Tire_Line_100312 small plant; CCPP bounded run / Timescale path. |
| A-G05 | PASS — browser 504 evidence + save/compute mitigation. Server log for 13 Oct is gone; do not invent it. |

**CP01 PASS** with Gate A. **CP02** already PASS. Still open: CP00 paper (SLO), CP03 (Zayn / external worker), CP04 faults/resources, CP05, and **I1** models.

## 2026-10-20 — GenAI "Failed to fetch" = gateway 308 on POST explain

Incognito Network: `POST /intelligence/api/agentic/explain` → **308 Permanent Redirect** to `/intelligence/agentic/explain`. Browser `fetch` does not complete that redirect for POST → UI "Failed to fetch". Background red `dashboard` / `review-requests` polls are unrelated.

Fix: gateway proxies those legacy `/api/rag` and `/api/agentic/{explain,recommend,draft-logic}` paths internally to ws-b/ws-c (no 308). Frontend GenAI calls use `/intelligence/agentic/*` and `/intelligence/rag/*` when `VITE_API_BASE_URL=/intelligence`. Review-queue stays on ws-a.

**Closed (live):** operator confirmed `POST https://intelligence.tiemac.com/intelligence/agentic/explain` → **200 OK**. UI returned a structured explain (job id visible in Technical details). Evidence: `evidence/2026-10-20-genai-explain-ok.png`. This closes the GenAI "Failed to fetch" bug only — **not** a deck CP (not CP01–05, not Gate A, not I1 models).

## 2026-10-20 — NEG-04 closed (plant immutable + unit test)

Slide 33 NEG-04: AAS/document changes between manifest and paging → revision conflict, no mixed equipment.

**Ops reality:** a defined vCPPS plant is treated as **immutable** while an operator pages hierarchy. We do **not** mutate Mongo mid-session to force a live 409.

**Evidence instead:**

- Code: revision-bound continuation tokens; UI message on API 409.
- Unit test: `test_revision_mismatch_when_document_equipment_changes` in `backend/tests/test_hierarchy_pages.py`.

**NEG-04 accepted closed** for this program. Remaining CP04 items (other NEG-*, resources) stay open and stay off Zayn’s CP03 track.

## 2026-10-20 — CP00 PASS (gap list + waived server span)

Slide 34 CP00. Same waiver style as models / no 10k plant.

**Have:**

- Deployed Intelligence baseline on `main`; CCPP live traces (window 289,920; overview Current Timescale).
- Browser capture of the 13 Oct `POST /intelligence/api/modeling-context` **504** (nginx 60s).
- Mitigation in product: save returns, compute continues (SCL-12); GenAI path fixed separately.

**Waived:** recoverable `intelligence-ws-a` server log for that exact 504 (containers recreated; 2026-10-17 journal empty). Do not invent a span.

**Migration gap list (working):**

1. Timescale is the analytical path (Gate A / CP01 PASS).
2. Hierarchy must page on large plants (CP02 PASS).
3. Save must not wait on compute (in product; CP03 formal PASS still with Zayn).
4. Live `.pkl` scores deferred → `OPEN_POINTS.md` I1.
5. No live 10k plant; CCPP is the large fixture.

**SLO budgets (working, not a separate approval meeting):**

- Public Intelligence nginx request budget **60s** — long compute must not sit in that request (already the save/compute split).
- Operator retry after process restart is allowed (SCL-12 banner + Retry).

**CP00 PASS.**

## 2026-10-19 — CP03 PR A: enqueue/execute split (`RUN_COMPUTE_EXECUTOR`)

Default stays `thread` so live Intelligence is unchanged. **Local only — not pushed.**

- `RUN_COMPUTE_EXECUTOR=thread` (default): `start_run_compute` still starts the daemon thread.
- `RUN_COMPUTE_EXECUTOR=worker`: `start_run_compute` only writes `queued` on the modeling-context session; does not start a thread. Restart recovery does not fail ACTIVE jobs (worker owns them).
- `execute_run_compute(run_id)` runs a queued/claimed job (for the upcoming worker).
- `ModelingContextStore.claim_queued_run_compute_job(worker_id=...)` atomically claims one queued job (Mongo `find_one_and_update`, file/memory fallback).
- Env note: `intelligence/.env.example`. Unit tests in `backend/tests/test_run_jobs.py`.

Still open at that point: PR B (worker process + compose), PR C (flip live to `worker`).

## 2026-10-20 — CP03 PR B: external worker + compose profile (local)

Same branch as PR A. **Local only — not pushed. Default live path unchanged.**

- `backend/app/run_compute_worker.py`: poll → `claim_queued_run_compute_job` → `execute_run_compute`.
- Compose service `ws-a-run-compute-worker` behind profile `run-compute-worker` in root `docker-compose.yml` and `intelligence/docker-compose.intelligence.yml`. Default `up` does **not** start it.
- `ws-a` keeps `RUN_COMPUTE_EXECUTOR=${RUN_COMPUTE_EXECUTOR:-thread}`.
- Enable worker only with: `docker compose --profile run-compute-worker up -d ws-a-run-compute-worker`
- Unit tests: `backend/tests/test_run_compute_worker.py`.

## 2026-10-20 — CP03 PR C: cutover defaults (local)

**Local only — not pushed.** Python unset-env fallback stays `thread` (tests / bare uvicorn).

- Removed compose profile gate: `ws-a-run-compute-worker` starts with the Intelligence stack.
- Compose / `.env.example` default: `RUN_COMPUTE_EXECUTOR=worker` on ws-a.
- Effect after deploy: Open/Save only enqueues on Mongo; worker claims and runs compute outside uvicorn.
- Rollback: set `RUN_COMPUTE_EXECUTOR=thread` on ws-a (worker can stay idle).

Formal CP03 PASS still needs live smoke after push/deploy (Queued → worker claim → Current on CCPP).

In `worker` mode, `peek_run_compute` / `start_run_compute` re-read Mongo so ws-a status follows the companion worker (not an in-memory Queued snapshot).

## 2026-10-20 — CP03 worker must be in deploy-webserver service list

`deploy-webserver` names services explicitly. First cutover deploy brought up `intelligence-ws-a` with `RUN_COMPUTE_EXECUTOR=worker` but did not start `ws-a-run-compute-worker`. CI now builds/ups that service; `intelligence` also `depends_on` it.

## 2026-10-20 — CP03 worker process_token / executor on claim worker

Live smoke showed Queued then Failed with the SCL-12 restart banner. The companion worker claimed the job (`process_token=worker_id`) then stage updates ran `_ensure_recovered` under default `thread`, which treated the claim token as a foreign process and failed the run. Worker compose now sets `RUN_COMPUTE_EXECUTOR=worker`, and the worker binds `run_jobs._PROCESS_TOKEN` to its worker id before polling.

## 2026-10-20 — CP03 PASS (external worker live on CCPP)

Live after `30cdda0` (and CI worker service list). CCPP plant `…1791367718720`.

- `docker exec intelligence-ws-a printenv RUN_COMPUTE_EXECUTOR` → `worker`.
- Companion container `intelligence-ws-a-run-compute-worker` up; poll loop started. Evidence: `evidence/2026-10-20-cp03-worker-started.png`.
- Open → Queued → Reading; worker log **Claimed** `run-…084935-2837`, models selected, CCPP `skuProduction` SKU1–10. Evidence: `evidence/2026-10-20-cp03-worker-claimed-run.png`.
- Same run later finished `failed` with Spark **Java heap space** OOM (materialize). Separate from CP03 orchestration; same heap class as 2026-10-19.

**CP03 PASS.** Still open for the program: CP04 remainder, CP05, and `OPEN_POINTS.md` I1 models.

## 2026-10-30 — CP04 kickoff + Timescale-down-after-save (first slice)

Zayn resumes Intelligence after Azure Backup host/UI on `main`. Marek cleared continuing Intelligence.

**CP04 checklist (do not invent a 10k plant):**

| Item | Status |
|---|---|
| Live 4-machine path (Tire_Line) | already evidenced under CP02 / A-G04 |
| Live large plant (CCPP >100 machines) | already evidenced under CP02 / CP03 |
| Live 10k plant | **waived** — use CCPP |
| NEG-04 (revision / immutable plant) | **closed** 2026-10-20 |
| Timescale down after save (config kept, job fails clean) | **done** 2026-10-30 — code + unit tests |
| Resource notes on CCPP (runtime / heap / worker) | **done** 2026-10-30 — `CP04_CCPP_RESOURCE_NOTES.md` + heap fail tag |
| Other NEG-* from slide 33 (deck) | open — confirm exact list against pptx when available |
| CCPP end-to-end smoke as CP04 evidence | **checklist ready** — `CP04_CCPP_E2E_EVIDENCE.md` (live fill pending) |
| Formal CP04 PASS | open |

**Slice 1 (Timescale unavailable after save):**

- `telemetry_adapter.timescale_readiness()` — cheap connect preflight.
- `compute_and_persist_run_dashboard` returns `timescale_unavailable_after_save:…` before Spark when Timescale is configured but unreachable. Saved modeling-context setup stays; job status becomes `failed` with that detail (same durable path as other compute failures).
- Unit tests: `backend/tests/test_cp04_timescale_down.py`.

## 2026-10-30 — CP04 slice 2: CCPP resource notes + Spark heap class

- Doc: `docu/intelligence-update/CP04_CCPP_RESOURCE_NOTES.md` — scale facts, nginx/worker budgets, known Spark **Java heap space** class from 2026-10-19/20 live runs (not a heap fix).
- Code: `_spark_fail_status` tags heap/OOM as `spark_resource_exhausted:java_heap:…` instead of generic `spark_materialization_failed`.
- Operator copy in `services._humanize_unavailable_reason` for heap + Timescale-after-save.
- Unit tests: `backend/tests/test_cp04_spark_resources.py`.

Not a CP04 PASS. Next: remaining NEG-* from deck + live CCPP e2e evidence pack.

## 2026-10-31 — CP04 slice 3: CCPP e2e evidence pack (checklist)

- Branch: `feature/intelligence-cp04` (cut from `main` @ `86b1ecf`; holds slices 1–2 + this doc).
- Checklist: `docu/intelligence-update/CP04_CCPP_E2E_EVIDENCE.md` — E1–E10 matrix for Combined Cycle (`…1791367718720`), optional Tire_Line contrast, worker/Timescale/heap rows.
- Live screenshots / pass marks **not** filled yet — operator run required on https://intelligence.tiemac.com.

Not a CP04 PASS until the matrix is filled and reviewed.

## 2026-11-02 — CP04 live CCPP e2e (matrix filled)

Deploy: `main` @ `69f1804` pipeline Passed (`evidence/2026-11-02-cp04-pipeline-main-69f1804-passed.png`).

Operator run on https://intelligence.tiemac.com, plant `…1791367718720`:

- Available lookback was **26 Oct–2 Nov 2026** (13 Oct window gone). Full available = **12,168,486** points — not used (heap risk).
- Selected **31 Oct 2026 10:00–14:00** → **289,920** data points (Timescale). Evidence: `evidence/2026-11-02-cp04-window-289920-31oct-10-14.png`.
- Open Dashboard → Reading / Computing → Scoring → **Current**; hierarchy browsable with Show machines while reading.
- Finish: Timescale; Influx unused; **0 of 906** document signals missing. Evidence: `evidence/2026-11-02-cp04-overview-current-timescale-0of906.png`.
- Pack: `CP04_CCPP_E2E_EVIDENCE.md` E1–E6 Yes; E7 Tire_Line optional open; E8 implied; E9 N/A this window; E10 unit-covered.

**Not a formal CP04 PASS yet** — propose after reviewer tick (optional E7 / deck NEG-*).

## 2026-11-02 — CP04 E7 Tire_Line smoke (done)

Plant `VCPPS-…1792145083646` (Tire_Line), same window **31 Oct 10:00–14:00**:

- Form: **3,840** points (Timescale). `evidence/2026-11-02-cp04-tire-line-window-3840-31oct-10-14.png`
- Overview **Current**: Timescale; **0 of 12** document signals missing; throughput **480** skuProduction. `…-tire-line-overview-current-0of12.png`
- Hierarchy: **2/2** areas · **4/4** machines as full cards (Compound Mixer / Tire Builder / Curing Press / Inspection Station); no large-plant Show-machines paging. `…-tire-line-hierarchy-4-machine-cards.png`

E7 **Yes**. Live matrix E1–E7 complete. Formal CP04 PASS still reviewer.

## 2026-11-02 — CP05 kickoff (release validation pack)

Intelligence Layer **CP05** (not Azure Backup CP05). Slide 34/36: security, regression, packaging, observability, rollback, GO/NO-GO.

Artifacts:

- `docu/intelligence-update/CP05_RELEASE_EVIDENCE.md` — RG-01…07, OBS-01, NEG-01…06 (reuse vs gap)
- `docu/intelligence-update/CP05_ROLLBACK_RUNBOOK.md` — RG-07 hashes (`69f1804` / `98d84c9` / prior `86b1ecf`), smoke + executor emergency switch

Reuse: CP04 live CCPP + Tire_Line (`evidence/2026-11-02-cp04-*`) covers RG-01…05 happy path.  
Local regression: jobs + worker + CP04/hierarchy/checkpoint/batches + **`test_cp05_release_gaps.py`** — **61 passed**. Hardened Timescale-down test to force `RUN_COMPUTE_EXECUTOR=thread`.  
Live agent check: `/intelligence/` → Keycloak (auth gate).  

## 2026-11-02 — CP05 gap slice (OBS / NEG / RG-07)

- **OBS-01:** `run_id` enqueue → Claimed log → execute → peek (`Cp05Obs01RunIdChainTests`); prior CP03 claim SS reused.  
- **NEG-02:** missing document signal ids + non-fabricated unavailable copy (`Cp05Neg02MappingMissTests`).  
- **NEG-03:** tenant cache key isolation + scoped session delete (`Cp05Neg03TenantIsolationTests`).  
- **NEG-06:** durable peek after in-memory clear; restart keeps setup (`Cp05Neg06DurableAfterLeaveTests`).  
- **RG-07:** paper dry-run ticked in `CP05_ROLLBACK_RUNBOOK.md` (SHAs + CP04 smoke reuse); staging rollback deferred.

Pack ready for Marek GO/NO-GO. **Not a formal CP05 PASS.**

## 2026-11-03 — CP05 live smoke after deploy

Live on intelligence.tiemac.com after `main` @ `f66e246`:

- **Tire_Line:** 27 Oct 11:18–12:17, **936** pts → Current / Timescale / **0 of 12**; hierarchy **4/4**. Evidence: `evidence/2026-11-03-cp05-tire-line-*`.
- **CCPP:** 31 Oct 10:00–14:00, **289,920** pts → Reading → Scoring → Current / Timescale / **0 of 906**; Show machines. Evidence: `evidence/2026-11-03-cp05-ccpp-*`.

Live smoke **Yes**. Formal CP05 PASS still Marek.


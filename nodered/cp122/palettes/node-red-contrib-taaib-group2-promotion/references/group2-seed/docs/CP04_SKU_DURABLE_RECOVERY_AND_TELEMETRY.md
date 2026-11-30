# Checkpoint 04 — multi-SKU ledger, deterministic replay, opt-in recovery, telemetry

**Development checkpoint only. Never deploy the CP04 archive independently into production.**
Node.js 20+; no additional npm dependencies. All CP01–CP03 source/test entry points remain. The final Group 2 implementation and five-view Engine tab are reserved for the **single integrated release** after CP06 acceptance.

## 1. Concurrent productive and derived SKU accounting

Optional `skuModels` lives in the **same** `taaib.engine.config/1` model as the user's PLC/BP/AMBP definitions; absence of `skuModels` is valid and does not invent production.

- **Productive**: `{id,kind:'productive',machineId,unit,allocation,yieldFraction?,capacityToRateFactor?,sourceCapacityUnit?}`.
  `allocation` is strictly greater than zero and at most 1. Sum of allocations for each machine must be at most 1. `yieldFraction` is 0–1 and defaults to 1; no hidden reject or loss behavior is introduced.
- Machine state from CP03 is the **single authoritative source** of productive capacity. Plant scan evaluates PLC, BP, AMBP, machine constraints **once**, then calculates every productive SKU from that committed same-scan machine state.
- Auto-recognized machine-unit to output-unit rates: `unit/s`, `unit/min`, `unit/h` or `unit/hour`; all ledger rates are stored as **units per simulated second**. Other conversions require `sourceCapacityUnit` exactly matching the machine's configured `capacityUnit` and explicit `capacityToRateFactor` measured as output units/second per input capacity unit. For example, if a machine's capacity is in MW and the productive output unit is MWh, configure `capacityToRateFactor: 1/3600` with `sourceCapacityUnit:'MW'`. The engine does NOT silently equate MW with MWh.
- `rate` = achievable machine rate × capacity conversion factor × SKU allocation × yield. `quantity` = rate × `periodMs / 1000`. `cumulative` = previous cumulative + current quantity, on every successfully committed scan. Machine downtime makes current rate/quantity zero; it does not reset accumulated production.
- **Derived**: `{id,kind:'derived',unit,expression}`; expressions contain `{ref:'sku',id,metric:'rate'|'quantity'|'cumulative'}` for productive sources, `{ref:'sku',id,metric:'value'}` for derived sources, `{constant:number,unit:string}`, or `{op:'sum'|'subtract'|'min'|'max'|'multiply'|'divide',args:[...]}`. Derived expressions are sorted through a topological dependency graph and evaluated after all productive SKUs, on the **same scan**.
- Addition, subtraction, min and max require identical units. Multiplication is allowed only when one argument is a dimensionless `ratio`. Division supports same-unit operands yielding `ratio`, or division by `ratio`. Unsupported physical-unit arithmetic, unknown IDs, cycles and over-allocation block compilation. Runtime division by zero and non-finite values reject that scan atomically.
- The CP04 unit checker handles explicitly declared units but is **not** a general SI dimensional-analysis framework. Cross-machine resource allocation and true dispatch/resource scheduling beyond allocations on one configured machine must be verified at final multi-use-case acceptance.

### Example configuration fragment (to be merged with the user's existing validated schema)

```json
"skuModels": [
  {"id":"SKU_A","kind":"productive","machineId":"PACKER","unit":"cases","allocation":0.6},
  {"id":"SKU_B","kind":"productive","machineId":"PACKER","unit":"cases","allocation":0.4},
  {"id":"TOTAL","kind":"derived","unit":"cases","expression":{"op":"sum","args":[
    {"ref":"sku","id":"SKU_A","metric":"cumulative"},
    {"ref":"sku","id":"SKU_B","metric":"cumulative"}
  ]}}
]
```

This example is a fragment, not a complete standalone configuration object. For an entire running example see `examples/config/cp04-multi-sku-grain.json`. SKU definitions must be mapped from the existing Smart Manufacturing **SKU tab**, not maintained in a new competing editor.

## 2. Bounded telemetry outbox / existing storage bridge

New authorized engine operations: `readTelemetry` (run scope, `{limit:1..500,afterSequence?}`), and `ackTelemetry` (`{throughSequence}`), in addition to previous operations.

Every accepted scan commits exactly one immutable-ish JSON telemetry envelope into its run-scoped in-memory pending queue. It contains tenant/vCPPS/run scope, config hash, scan ID, event list, machine states and SKU output snapshot, and a monotonically increasing sequence. This is a **storage contract**, not a direct TimescaleDB write and not an alternate authoritative database.

- Default bound: 2048 unacknowledged scan envelopes/run and 512 KiB per envelope. On overflow, the **next scan is rejected before any state/RNG/ledger commit**. Nothing is silently dropped.
- The host must call `readTelemetry`, durably store the complete batch using **its existing** authenticated TimescaleDB/MongoDB service or gateway, and only then `ackTelemetry` through the last contiguous sequence. Idempotency keys must cover tenant, vCPPS, run and sequence, and the host must deduplicate retries. Publishing is **at least once**, not exactly once.
- `integration/publish-telemetry-batch.js` is a real reusable transport-neutral bridge accepting a trusted `engine` and async `writeBatch`; it intentionally has no direct SQL/driver credentials. `durablyCommitted:true` and `count:records.length` are required before acknowledgement. If writer fails, no ack occurs and the queue remains.
- Beware: CP04 telemetry outbox is **in memory until a checkpoint**. The host must configure persistence and appropriate publish/checkpoint cadence before considering crash recovery reliable. The final integration is responsible for sizing, monitoring and backpressure alarms.

## 3. Deterministic replay and checkpoint operations

New authorized operations: `checkpoint` (save named run), `restore` (load by trusted scope and run ID only), `replay` (verify the entire in-memory journal or prefix via `toScan`).

Replay starts from the run's original pristine scan state (including RNG seed and initialized BP/AMBP, PLC timer/latch and SKU ledger states). It reexecutes the committed input updates with the immutable active config and the same scan periods, comparing a SHA-256 canonical hash of the entire resulting state after each scan. Replay is read-only: the active run and telemetry queue are unchanged. Any divergence yields a blocking `REPLAY_DIVERGENCE` with scan ID; it does **not** assert equality against the physical world or against revised model versions.

The **optional** local recovery adapter `FileCheckpointStore` uses `fs.open` with exclusive temporary file, flush/fsync, and atomic rename in a trusted absolute server directory. The envelope contains the active config hash, kernel versions, period, current state, initial state, scan input/hash journal, and unacknowledged telemetry plus cursors. It is bounded (8 MiB default), scope-keyed by a canonical tuple of tenant/vCPPS/run, and protected with a SHA-256 integrity checksum. This digest detects accidental corruption, **not malicious tampering by a host administrator**; protect the filesystem using host OS controls and backups.

**CP04 Node-RED host setting:** `RED.settings.taaibEngineCheckpointDirectory` may point to an existing approved absolute directory. It is never accepted from a UI Builder request. If absent, `checkpoint`/`restore` return `STORE_UNAVAILABLE`. Even with a directory configured, a disabled custom node creates no directory or run state. The host auth hook must authorize checkpoint/restore/replay independently. Recovery requires reloading and activating the exact original configuration `configHash` first; it fails closed on mismatches. Recovered running/ready/paused runs are restored **PAUSED**, never silently started. Operator must explicitly Resume. Stopped runs remain stopped.

## 4. Explicit bounds and remaining production gaps

- Default in-memory replay journal: 10,000 scans/run. Exceeding bound rejects the next scan (`JOURNAL_BACKPRESSURE`) to avoid silent history loss. This **limits long-running simulations in CP04**. The final integrated release needs a host-backed rotating/segmented durable journal and restoration/replay from a durable base checkpoint for larger operating windows.
- Config mismatch, scoped run mismatch, corrupt checkpoint, inaccessible store, invalid units, over-allocation, and telemetry pressure fail closed. A `step` request with `count>1` commits every completed scan, but a failing later scan leaves earlier successful scans committed (previously documented CP02 behavior).
- This local store is a recovery seed, **not an implementation of TAAIB's production MongoDB or TimescaleDB connectors**. Final adapters, accurate AAS/SKU schema mapping, performance qualification, authentication, and host-specific regression tests require Marek's real baseline.
- No change to existing Node-RED Smart Manufacturing flows, AAS persistence, MQTT, physical I/O Switch or existing UI Builder tabs. CP05 adds the new Execution Engine top-level tab with five functional subviews; CP06 finishes native integration and scale/rollback conformance.

## 5. Execute and verify

```bash
npm run check
# Includes all old CP01, CP02, CP03 tests and smokes, plus CP04 suite/smoke.
```

Fixture: `examples/config/cp04-multi-sku-grain.json`; tests `tests/cp04-sku-recovery.test.js`, `tests/node-red.test.js`; smoke `scripts/smoke-cp04.js`. Reproducible report in `checkpoints/CP04_TEST_REPORT.txt` and cumulative SHA-256 manifest in `checkpoints/CP04_MANIFEST.sha256`.

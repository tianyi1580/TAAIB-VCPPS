# Saved-workflow telemetry evidence

The Intelligence backend exposes a read-semantic `POST /api/telemetry-evidence` for the workbench's Telemetry source. It reads the selected saved workflow's observations without starting compute, changing a simulation or writing telemetry. The standard Intelligence gateway forwards this route to ws-a under `/intelligence/api/`.

## Request and authorization

```json
{
  "context": {
    "tenant_id": "example-tenant",
    "vcpps_id": "example-line",
    "run_id": "example-saved-run",
    "time_window": {
      "start": "2026-10-01T10:00:00Z",
      "end": "2026-10-01T11:00:00Z"
    }
  }
}
```

The endpoint uses the existing host session reader and live tenant/vCPPS directory. The authenticated tenant, membership, saved run's tenant/vCPPS and both saved window bounds must match. Bounds must have timezones; equivalent UTC offsets are accepted. No missing bound is replaced by "now" or an automatic lookback. An unavailable identity/membership dependency fails closed. Unknown runs and unresolved scope return explicit errors.

This boundary shares `/api/session`'s ingress assumptions: ws-a must be reachable only through trusted services or the authenticated gateway, which owns forwarded identity headers. It is not an independent JWT-verification system. Do not expose ws-a directly to untrusted traffic.

The workbench forwards the original request's allowlisted identity privately, rechecks membership and invokes this endpoint. Identity values are not source configuration, evidence, traces or replay data. Body-supplied actors and planner parameters cannot replace those credentials or override the selected telemetry scope. The frontend now includes the saved `run_id` in its shared context.

## Read and response semantics

The helper uses the existing Timescale schema resolver and connection configuration. SQL explicitly filters `tenant_id`, `vcpps_id` and the exact saved inclusive window. Saved machine IDs, process-area IDs, composite area/machine keys and selected SKUs narrow the query. They come from the saved record, not arbitrary source-call parameters. An unresolved saved SKU mode or malformed composite key blocks the read.

Each series returns count, minimum, maximum, mean, first/latest observation timestamps and provenance. Sensor and actuator series remain separate. Zero is retained as data. No forecast is substituted for an observation, and no engineering unit is inferred; units are currently unknown. These are stored telemetry observations, which can include simulation data, not an independent assertion of physical measurement.

The connection starts a read-only transaction with a five-second SQL statement timeout. The packet includes at most **50 series**, deterministically ordered; statistics use all matching observations within each returned series. When additional series exist, `truncated=true`, the trace/source is partial and the answer evidence explicitly says coverage is limited. No full-plant coverage claim follows from this packet.

`TELEMETRY_EVIDENCE_MAX_AGE_SECONDS` sets the observation-age warning limit (default **300 seconds**, an implementation default rather than a plant-approved SLA). The response carries actual observation times and retrieval time. Old selected windows stay old: their evidence is cached/stale and surfaces a partial-evidence warning rather than being relabelled live. Source policy can impose a stricter maximum age and reject evidence from answer contribution. Missing units are an evidence gap. Empty queries return `items=[]`/`status=no_data`; errors and backend outages never become successful empty evidence.

The mounted platform adapter supports `get_current_state` and `query_time_window`, both against the saved window. Health is explicitly configuration-only; a green configuration probe does not prove database access. Legacy Influx is currently an explicit unavailable state for this helper, rather than an invented translation of the Timescale query.

## Architecture and integration boundary

The assistant's existing `POST /agentic/explain` accepts an optional `telemetry_run_id` together with tenant, plant and exact saved UTC bounds. In this mode the existing Agentic Helpers registry invokes `get_saved_telemetry_window` against ws-a, forwarding only request-scoped authenticated identity. Browser summaries, machine selections, roles and model/asset payloads are excluded. The source endpoint authorizes scope before an Agentic job or model call is created. Requests without the new field retain their legacy behavior.

Verified observations enter the existing AgenticService flow: Buckets retains the packet and saved-run/source handles, Booster preserves actual aggregates and unknown spread/trend/units, Enforcement checks source citations and observation-only output, and StoryGame formats accepted answers. The correlation ID is the existing Bucket job ID. Empty, stale or truncated evidence stops before model invocation; model outages and Enforcement failures release no answer. Observations and gaps remain visible in the assistant even when no answer is released. This is telemetry-only evidence: asset/model context and causal diagnoses are unsupported in this mode.

No new database, collection, container or public port is introduced. Buckets remains its existing in-memory implementation: correlation is not durable replay. Approved persistence placement and deployed service bindings require operational verification.

Citation checks establish valid source references and reject declared causal diagnoses; they do not prove every free-text model claim. Representative regression review and human assessment remain necessary before client acceptance.

The mounted Workbench retains the telemetry source adapter and source diagnostics. Its production factory no longer installs a competing ws-d Director or development execution/answer ports. The query routes now delegate to the existing Agentic lifecycle on ws-c, including authorized saved telemetry; see [Workbench execution](WORKBENCH_EXECUTION.md) for identity, release and temporary replay semantics. Missing legacy/test bindings still fail explicitly rather than generating a development answer. Test fixtures may install development ports for isolated source/replay tests; these are not production composition. Existing ws-d retrieval, document RAG and requests without a saved-run field are preserved. Full five-source orchestration and end-to-end deployment acceptance remain separate integration work.

## Local verification

From the repository root, with the backend and workbench test dependencies installed:

```sh
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=.:services/five-source-workbench/src \
  python -m pytest backend/tests/test_telemetry_evidence.py \
  backend/tests/test_saved_telemetry_agentic.py \
  services/ws-b-knowledge-rag/tests/test_telemetry_binding.py \
  services/ws-b-knowledge-rag/tests/test_platform_mount.py \
  services/five-source-workbench/tests
```

Tests use synthetic identities/runs/readings and no client credentials. They cover authorization before reads/jobs/model calls, concurrent identity isolation, saved scope/window binding, zero/no-data/stale/truncated states, failure gaps, read-only SQL construction, actual service routes, Booster provenance, Enforcement refusals, existing answer formatting, credential exclusion and replay isolation. Run `npm run test:workbench` and `npm run build` in the frontend for request/state tests and compilation. Live host authentication, actual Timescale schema/data and final answer-path acceptance still require environment-specific verification.

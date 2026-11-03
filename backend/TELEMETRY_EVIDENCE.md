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

Director continues choosing sources by intent. The telemetry adapter/helper reads observations; normalization preserves scope, timestamps and gaps. Existing Buckets, Booster, Enforcement and interaction/answer interfaces receive standard evidence envelopes and correlation IDs. Replay returns stored evidence without a fresh telemetry read and rechecks current tenant/vCPPS access.

This source binding does not replace the broader workbench execution/answer integration. The platform factory still contains development Buckets/Booster/Enforcement/answer ports. The separate legacy assistant's telemetry-summary transport and empty `GetTelemetryWindow` tool are unchanged. Mounted source/evidence tests establish this helper's behavior, not completion of that separate assistant path or client deployment acceptance.

## Local verification

From the repository root, with the backend and workbench test dependencies installed:

```sh
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=.:services/five-source-workbench/src \
  python -m pytest backend/tests/test_telemetry_evidence.py \
  services/ws-b-knowledge-rag/tests/test_telemetry_binding.py \
  services/ws-b-knowledge-rag/tests/test_platform_mount.py \
  services/five-source-workbench/tests
```

Tests use synthetic identities/runs/readings and no client credentials. They cover authorization before reads, saved scope/window binding, zero/no-data/stale/truncated states, failure gaps, read-only SQL construction, actual mounted host composition, source planning, credential exclusion and replay isolation. Live host authentication, actual Timescale schema/data and final answer-path acceptance still require environment-specific verification.

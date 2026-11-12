# Saved-window telemetry evidence

The platform telemetry adapter reads the selected saved workflow through ws-a
`POST /api/telemetry-evidence`. The existing ws-c Agentic service owns Workbench
execution. The saved-telemetry Explain helper uses the same host endpoint.
Neither path starts model computation or widens the saved window.

The host verifies the authenticated tenant, current vCPPS membership, saved run
and exact time window before reading telemetry. Machine, process-area and SKU
filters come from the stored workflow, rather than planner or browser overrides.
The Timescale query runs in a read-only transaction with a statement timeout.

Both consumers reject malformed telemetry before answer generation: inconsistent
min/mean/max, non-finite values, invalid counts, duplicate series or record IDs,
timestamps outside the saved window, invalid coverage flags and malformed scope.
Engineering units have no approved mapping, so they remain unknown; a supplied
unit is rejected rather than treated as established. Verified machine labels
supplement stable machine IDs.

Empty windows, stale observations and capped series coverage remain explicit
gaps and cannot establish current plant state. Unknown units are disclosed but
do not prevent an observation-only answer. Freshness is controlled by the host's
`TELEMETRY_EVIDENCE_MAX_AGE_SECONDS` (default 300); this default is not a confirmed
business freshness SLA. Model citation checks do not prove every sentence's
semantic correctness.

Workbench replay retains the original evidence, window and answer without
re-reading telemetry or calling the model. It rechecks current tenant/vCPPS
access. Canonical replay currently lasts only for the existing in-memory Bucket
job; optional Mongo evidence handles do not make the full replay durable.

## Local verification

Use an isolated Python environment with the backend requirements and the
Workbench test dependencies installed. From the repository root:

```sh
export PYTHONDONTWRITEBYTECODE=1
export PYTHON_DOTENV_DISABLED=1
export PYTHONPATH=.:services/five-source-workbench/src:services/ws-b-knowledge-rag
python -m pytest --asyncio-mode=auto --import-mode=importlib \
  backend/tests/test_telemetry_evidence.py \
  backend/tests/test_saved_telemetry_agentic.py \
  backend/tests/test_workbench_agentic_flow.py \
  services/ws-b-knowledge-rag/tests/test_telemetry_binding.py
python scripts/track1-review/run_five_source_e2e_check.py
python scripts/track1-review/run_full_matrix_execute.py
python scripts/track1-regression/run.py
```

The HTTP tools use synthetic identity, source data, stores and model responses.
The full synthetic matrix explicitly requires Q006 to answer with AAS and
telemetry evidence; generic safe-refusal assertions alone are insufficient.
These checks do not establish deployed source access or client acceptance.
Final acceptance requires an authorized saved run, comparison against its actual
telemetry/window, UI/API evidence, release identification and reviewed freshness
policy. Never substitute a simulator for live-source proof.

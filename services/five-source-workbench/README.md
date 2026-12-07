# Five-source evidence workbench

Python integration package for scoped evidence retrieval and orchestration. It
provides source availability, plans, execution traces, evidence envelopes,
policy checks and replay storage around the existing Intelligence Layer.

## Host identity and context access

The [host security bindings](docs/CP05_SECURITY_AND_PRODUCTION_BOUNDARIES.md) resolve identity from ws-a's session
endpoint and require the selected vCPPS to belong to the session tenant. They
reject unverified membership and replace browser-supplied actors before source
calls. The composition hook enforces both checks when installed.

```python
from taaib_workbench.services.factory import build_seed_services
from taaib_workbench.integration.ws_a_security import bind_ws_a_security

services = build_seed_services()
bind_ws_a_security(services)
```

The package is mounted in ws-b at `/rag/workbench`. Source adapters, the existing Director,
answer composition and audit storage are configured to serve application requests.
The development application and deterministic stubs are for isolated tests and offline showcase mode.

## Local verification

From the repository root:

```bash
python3 -m venv /tmp/taaib-workbench-venv
/tmp/taaib-workbench-venv/bin/pip install -e 'services/five-source-workbench[test]'
/tmp/taaib-workbench-venv/bin/python -m pytest services/five-source-workbench/tests -q
/tmp/taaib-workbench-venv/bin/python services/five-source-workbench/scripts/run_integration_smoke.py
```

The [synthetic PDF corpus](../rag-ingest/fixtures/synthetic/README.md) provides
local document and scope-isolation test data for the ingestion pipeline.

No authentication provider, global router or tenant store is created by this
package. Integrations reuse the authenticated host boundary and preserve
existing application flows.

## Documentation & guides

Detailed reference documentation and integration guides are available in the [`docs/`](docs/) directory:

- `docs/API_CONTRACTS.md` — API contracts and envelope structures
- `docs/ARCHITECTURE.md` — Five-source workbench architecture and data flows
- `docs/BASELINE_AUDIT_CHECKLIST.md` — Deployed component inventory
- `docs/CP02_BACKEND_INTEGRATION_GUIDE.md` — Source adapter and backend integration
- `docs/CP03_UI_COMPONENT_MAP.md` & `CP03_UI_UX_INTEGRATION_GUIDE.md` — Vue components and layout
- `docs/CP04_MATRIX_REGRESSION_GUIDE.md` — Q001–Q100 question matrix regression
- `docs/CP05_SECURITY_AND_PRODUCTION_BOUNDARIES.md` — Security, identity, and tenancy boundaries
- `docs/FINAL_STUDENT_HANDOFF_GUIDE.md` — Student handoff and maintenance guide

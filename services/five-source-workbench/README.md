# Five-source evidence workbench

Python integration package for scoped evidence retrieval and orchestration. It
provides source availability, plans, execution traces, evidence envelopes,
policy checks and replay storage around the existing Intelligence Layer.

## Host identity and context access

The [host security bindings](SECURITY.md) resolve identity from ws-a's session
endpoint and require the selected vCPPS to belong to the session tenant. They
reject unverified membership and replace browser-supplied actors before source
calls. The composition hook enforces both checks when installed.

```python
from taaib_workbench.services.factory import build_seed_services
from taaib_workbench.integration.ws_a_security import bind_ws_a_security

services = build_seed_services()
bind_ws_a_security(services)
```

The package is not yet mounted in ws-b. Source adapters, the existing Director,
answer composition and audit storage still need host configuration before the
workbench can serve application requests. The development application and
deterministic stubs are for isolated tests only. Legacy routes do not acquire
these checks merely by installing the package.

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
package. Integrations must reuse the authenticated host boundary and preserve
existing application flows.

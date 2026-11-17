# Offline regression baseline for the legacy RAG and Agentic routes

This harness records the existing ws-b `/rag/query` and ws-c `/agentic/explain`, `/agentic/recommend`, `/agentic/draft-logic` route responses on synthetic fixed contexts. ws-b invokes the actual ws-d app through an in-process TestClient; ws-c uses the actual AgenticService. Request bodies and headers are in `requests.json`; reviewed outputs are in `golden.json`.

This is an offline baseline, not a deployment, isolation or retrieval-quality acceptance report. The inherited MockMongoRepository remains in use. The manual question currently returns no evidence. Missing-evidence explain/recommend/draft and broad HITL examples can fail existing Enforcement checks; those responses are preserved, not blessed as correct. The evidence-bearing explain exercises the actual deterministic fallback when the private LLM is unavailable. Both wrappers run with trusted-header enforcement enabled; synthetic missing-identity and mismatch cases return 401/403. No gateway/OIDC service is involved. Legacy RAG requests additionally exercise the actual shared session/membership validator with a synthetic ws-a HTTP transport and a fixed authorized vCPPS list; the harness adds a synthetic forwarded identity to its fixed requests. Golden responses remain unchanged.

## Run

Use Python 3.12 and an isolated environment:

```sh
python3.12 -m venv /tmp/track1-regression
/tmp/track1-regression/bin/pip install -r scripts/track1-regression/requirements.txt
/tmp/track1-regression/bin/python scripts/track1-regression/run.py
```

Run from any directory. Golden matching is exact, with fixed clock/UUID generation. The script disables dotenv loading and bytecode writes, prohibits runtime outbound socket connections, resets stores per case, and replaces only the LLM call and ws-b-to-ws-d HTTP transport. It does not load client credentials or connect to production. A skipped optional Seed mount is expected: these are legacy-route tests, not Workbench acceptance.

`--record` deliberately replaces the golden file. Use it only after reviewing an intentional legacy-contract change; routine verification must omit it. Do not regenerate a failing baseline merely to make it pass.

## Remaining deployed baseline

The baseline still needs fixed-context captures from an agreed test environment: a recorded Guided Workflow Steps 2-7 run, real telemetry and Descriptive AI + GRASP provenance, and the private LLM. Do not replace synthetic fixtures with customer data in source control. Redact credentials and protected payloads, keep approved evidence outside the repository, and record the release, the environment and any reviewed deviations.

## Local HTTP checks

The offline harness deliberately omits the optional Seed mount. The [local review runbook](../sprint1-closeout/README.md) runs the same requests against isolated local ws-b, ws-c and ws-d containers and separately checks the mounted workbench authorization boundary. Neither is client deployment acceptance.

# CP04 — CI and Deployed Validation Pattern

## Recommended sequence

Use the matrix in progressively more integrated stages rather than jumping directly to a live deployment.

1. **Dataset validation** — validate Q001–Q100 completeness and expected profile distribution.
2. **Fixture plan suite** — prove all 100 source-plan contracts without external dependencies.
3. **Fixture execution suite** — prove representative source invocation, evidence, trace, policy and replay contracts.
4. **Failure permutation suite** — prove unavailable/no-data/error/stale/blocked/redaction behavior.
5. **Existing-code binding tests** — bind actual Director/Buckets/Booster/Enforcement and rerun plan tests.
6. **Deployed plan-only suite** — call the real mounted API in a controlled tenant/vCPPS context.
7. **Deployed representative execute suite** — only after read-oriented source bindings are verified.
8. **Production demo acceptance** — retain correlation IDs and replay artifacts for the five representative paths.

## Generic CI shell

```bash
set -euo pipefail
cd backend
python -m pip install -e '.[test]'
pytest -q
python scripts/run_question_matrix.py --out-dir build/regression/matrix
python scripts/run_question_matrix.py --execute \
  --case Q001 --case Q006 --case Q093 --case Q010 --case Q099 \
  --out-dir build/regression/demo
python scripts/run_failure_permutations.py --out-dir build/regression/failures
```

Archive `build/regression/` as a CI artifact. JUnit files can be ingested by most CI systems.

## Deployment safeguards

The remote runner is deliberately separate from normal application startup. Do not:

- run it automatically against production plant-control write endpoints;
- embed test tokens in the repository;
- bypass the existing tenant/identity model;
- change startup/migration/packaging/authentication solely to make the harness run;
- treat a skipped source as a failure when the Director has a valid reason code;
- treat an unavailable required source as a successful answer.

The harness should adapt to the deployed environment, not force the deployed environment to adapt to the harness.

# Local verification record

Source baseline `aa671a7` (`georgia-tech/production`); review branch `feature/tianyi-nov12-checkin`, local and unpushed. All data in the integration checks is synthetic. No provisioning, client ingestion, external messages, push or deployment occurred.

| Check | Local result | Boundary |
|---|---|---|
| Core Python suites combined | 456 passed (`255` backend + `199` workbench/ws-b + `2` review scanner) | Backend, Seed, ws-b/ws-c and scanner tests in isolated Python environment; dotenv disabled; external platform services not exercised. |
| ws-d pytest | 30 passed, 12 subtests | Separate pinned environment; run from repository root with importlib mode/confcutdir to avoid the hyphenated service-directory package import issue. |
| Ingestion tests | 61 passed, 8 skipped, 6 subtests | Pinned ingestion environment and real local parser; live backing-store E2E remains skipped. |
| Embeddings API tests | 4 passed | Fake encoder; no claim about deployed model weights. |
| Frontend tests | 26 passed (`tests/workbench.test.mjs` + `tests/saved-telemetry.test.mjs`) | Host workflow run propagation, document register, citation links, and isolation tests included; ESM loader corrected for CI compatibility. |
| Frontend typecheck/build | Passed (`vue-tsc -b && vite build`) | Output directed to temporary directory, no tracked distribution replacement. |
| Legacy response goldens | 12 matched | No golden regeneration. Mock documents and offline LLM failure. |
| Actual ws-c Director | 100/100 expected source sets | Actual module rules; availability synthetic. Separate from fixture simulation. |
| Five-source E2E check | 6/6 (`Q001`, `Q006`, `Q008`, `Q093`, `Q010`, `Q099`) | Exercises `A + R + T + D + E` through `ExistingAgenticExecution` and `AgenticService.execute_workbench`; `D` carries `provenance_mode` (`validated_model_artifact` vs `runtime_trained_baseline`); `Q010` and `Q099` withhold answer with `0` LLM calls. |
| Offline `D` trainer smoke test | Passed (`scripts/train_descriptive_models.py --smoke-test`) | Synthetic telemetry training + validation metrics + `validated_model_artifact` bundle round-trip for anomaly, PdM, and forecasting. |
| Fixture matrix/failures | 100/100 and 7/7 | Seed simulator checks only. |
| HTTP integration | Five out-of-scope cases: 5/5 gaps, 0 LLM calls; 6/6 isolation refusals | Separate temporary ws-b/ws-c/ws-d processes, real router/adapters/repository/modules, stand-in stores/embeddings/LLM. |
| HTTP positive/replay | R selected 20/20; 17 answered with expected-page citation; replay 200 / cross-tenant 403; question retained | Three conservative refusals remain. No real retrieval-quality or deployed acceptance claim. |
| Mongo bootstrap dry-run | Five validators, twelve indexes, two 90-day TTL definitions | Executed against a JavaScript recording stub; no database connection or write. |
| CI syntax/boundaries | YAML, job shell syntax, main-only deployment and no published proposal ports pass | Hosted CI Lint/jobs not verified. |
| Seed hygiene | PASS | Limited static hygiene, not repository release/security clearance. |
| Repository secret scan | FAIL, 52 redacted rule matches | Existing compose credentials remain release blockers by user choice. |
| Python dependency audit | Shared local test environment clean after upgrading isolated pip tooling | Not an audit of every production image. |
| ws-d dependency audit | FAIL, 34 advisory records / 6 affected packages | Runtime/tool remediation pending; duplicate advisory records possible. |
| npm audit | FAIL, 1 high / 4 moderate | No dependency waiver or forced upgrade. |

Reproduction commands are in README.md. Sanitized check summaries, dependency/secret findings and the labelled full replay are retained in `evidence/`. Raw local reports remain under `/tmp/track1-reports` and `/tmp/track1-http-review`; nothing was uploaded. The final source manifest records changed-file SHA256 values so these results can be tied to the reviewed content without inventing a release commit.

The combined Python run contains 456 passing core tests, plus 95 passing tests in the separate service checks (`30` ws-d + `61` rag-ingest + `4` embeddings). Eight optional/live-store ingestion checks remain skipped. All 26 frontend tests and production build pass.

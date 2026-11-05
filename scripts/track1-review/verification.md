# Local verification record

Source baseline `2e996d7`; feature branch `ws-c-workbench-bindings`, uncommitted and unmerged. All data in the integration checks is synthetic. No provisioning, client ingestion, external messages, push or deployment occurred.

| Check | Local result | Boundary |
|---|---|---|
| Core Python suites combined | 316 passed | Backend, Seed, ws-b/ws-c and scanner tests in isolated Python 3.12.13; dotenv disabled; external platform services not exercised. |
| ws-d pytest | 21 passed, 12 subtests | Separate pinned environment; run from repository root with importlib mode/confcutdir to avoid the hyphenated service-directory package import issue. |
| Ingestion tests | 68 passed, 1 skipped, 19 subtests | Pinned ingestion environment and real local parser; live backing-store E2E remains skipped. |
| Embeddings API tests | 4 passed | Fake encoder; no claim about deployed model weights. |
| Frontend tests | 16 passed after clean `npm ci`, Node 20.20.2 | Host workflow run propagation and isolation tests included; ESM loader corrected for CI compatibility. |
| Frontend typecheck/build | Passed, Node 20.20.2 | Output directed to temporary directory, no tracked distribution replacement. |
| Legacy response goldens | 12 matched | No golden regeneration. Mock documents and offline LLM failure. |
| Actual ws-c Director | 100/100 expected source sets | Actual module rules; availability synthetic. Separate from fixture simulation. |
| Fixture matrix/failures | 100/100 and 7/7 | Seed simulator checks only. |
| HTTP integration | Five out-of-scope cases: 5/5 gaps, 0 LLM calls; 6/6 isolation refusals | Separate temporary ws-b/ws-c/ws-d processes, real router/adapters/repository/modules, stand-in stores/embeddings/LLM. |
| HTTP positive/replay | R selected 20/20; 17 answered with expected-page citation; replay 200 / cross-tenant 403; question retained | Three conservative refusals remain. No real retrieval-quality or deployed acceptance claim. |
| Mongo bootstrap dry-run | Five validators, twelve indexes, two 90-day TTL definitions | Executed against a JavaScript recording stub; no database connection or write. |
| CI syntax/boundaries | YAML, job shell syntax, main-only deployment and no published proposal ports pass | Hosted CI Lint/jobs not verified. |
| Seed hygiene | PASS, 137 files at check time | Limited static hygiene, not repository release/security clearance. |
| Repository secret scan | FAIL, 52 redacted rule matches | Existing compose credentials remain release blockers by user choice. |
| Python dependency audit | Shared local test environment clean after upgrading isolated pip tooling | Not an audit of every production image. |
| ws-d dependency audit | FAIL, 34 advisory records / 6 affected packages | Runtime/tool remediation pending; duplicate advisory records possible. |
| npm audit | FAIL, 1 high / 4 moderate | No dependency waiver or forced upgrade. |

Reproduction commands are in README.md. Sanitized check summaries, dependency/secret findings and the labelled full replay are retained in `evidence/`. Raw local reports remain under `/tmp/track1-reports` and `/tmp/track1-http-review`; nothing was uploaded. The final source manifest records changed-file SHA256 values so these results can be tied to the reviewed content without inventing a release commit.

The combined Python run contains 316 passing core tests, plus 93 passing tests in the separate service checks. One real-store ingestion check remains skipped. The Node 20 clean install, all 16 frontend tests and production build pass.

# Local verification record

Source baseline `9ebb3f2` (`georgia-tech/production`); Sprint 3 hardening and QA gates committed on `feature/tianyi-sprint3-hardening-qa` and merged onto `georgia-tech/production`. All data in the integration checks is synthetic. No provisioning, client ingestion, external messages, or live deployment occurred.

| Check | Local result | Boundary |
|---|---|---|
| Core Python suites combined | 467 passed (`256` backend + `207` workbench/ws-b + `4` review scanner/license) | Backend, Seed, ws-b/ws-c, secret scanner, and license inventory tests in isolated Python environment; dotenv disabled; external platform services not exercised. |
| ws-d pytest | 30 passed, 12 subtests | Separate pinned environment; run from repository root with importlib mode/confcutdir to avoid the hyphenated service-directory package import issue. |
| Ingestion tests | 61 passed, 8 skipped, 6 subtests | Pinned ingestion environment and real local parser; live backing-store E2E remains skipped. |
| Embeddings API tests | 4 passed | Fake encoder; no claim about deployed model weights. |
| Frontend tests | 26 passed (`tests/workbench.test.mjs` + `tests/saved-telemetry.test.mjs`) | Host workflow run propagation, document register, citation links, and isolation tests included. |
| Frontend typecheck/build | Passed (`vue-tsc -b && vite build`) | Output directed to temporary directory, no tracked distribution replacement. |
| Legacy response goldens | 12 matched (`W-05`) | No golden regeneration. Mock documents and offline LLM failure. |
| Actual ws-c Director | 100/100 expected source sets | Actual module rules; availability synthetic. Separate from fixture simulation. |
| Five-source E2E check | 6/6 (`Q001`, `Q006`, `Q008`, `Q093`, `Q010`, `Q099`) | Exercises `A + R + T + D + E` through `ExistingAgenticExecution` and `AgenticService.execute_workbench`; `D` carries `provenance_mode` (`validated_model_artifact` vs `runtime_trained_baseline`) and `freshness_status`; `Q010` and `Q099` withhold answer with `0` LLM calls. |
| Full 100-row HTTP plan + execute (`QA-3` / `S2`) | 100/100 plan, 100/100 execute assertions (`17` cited answers, `83` truthful `0`-LLM refusals), `200`/`403` canonical replay | Real `ws-b -> ws-c -> ws-d` HTTP subprocesses + synthetic `ws-a`/LLM stand-in (`scripts/track1-review/run_full_matrix_execute.py`); optional `--include-seed-erp-sim` exercises all `74` `E`-selected rows in-process (`Q010` answered across `A,D,E,T`) explicitly stamped `realityClass=SIMULATED` (`fixture=True`) with zero runtime service changes. |
| Offline `D` trainer + `MIG-15/16` contracts | Passed (`15/15` contract checks + 3 model bundles) | `scripts/train_descriptive_models.py --smoke-test --verify-contracts` verifies empty, missing-timestamp, single-bucket, sparse-coverage, and multi-tenant/vCPPS/stream/run scope-rejection guards across anomaly, PdM, and forecasting. |
| Tianyi Sprint 3 & Kickoff p.80 gates (`#1, #3, #4, #8`) | 4/4 gates passed | `scripts/track1-review/verify_tianyi_sprint3_gates.py`: `/health` release parity + `CP05 §9` startup fail-fast (`DEP-01`), `/api/plant-hierarchy/v2` + `U-04` friendly catalog names, `vcpps_sku` `skuProduction` KPI + GRASP/DG-03 contracts, `12/12` `W-05` goldens + `44` declared licenses (`0` `UNKNOWN`). |
| Fixture matrix/failures | 100/100 and 7/7 | Seed simulator checks only. |
| HTTP integration (`workbench-answer-check`) | Five out-of-scope cases: 5/5 gaps, 0 LLM calls; 6/6 isolation refusals | Separate temporary ws-b/ws-c/ws-d processes, real router/adapters/repository/modules, stand-in stores/embeddings/LLM. |
| HTTP positive/replay | R selected 20/20; 17 answered with expected-page citation; replay 200 / cross-tenant 403; question retained | Three conservative refusals remain. No real retrieval-quality or deployed acceptance claim. |
| Open-source license inventory (`W-01`) | 44 declared components, `0` `UNKNOWN` | Deterministic verification across all Python requirement files and `frontend/package.json` (`scripts/track1-review/inventory_licenses.py`). |
| CI syntax/boundaries | YAML valid, `ws-b`/`track1-review`/`W-05`/Director/`DG-03`/five-source E2E gates added | Hosted CI Lint/jobs not verified locally; main-only deploy boundary preserved. |
| Seed hygiene | PASS (`files_scanned=138`) | Limited static hygiene, not repository release/security clearance. |
| Application secret scan | PASS (`Scanned 422 files`); `--include-compose` FAIL (`52` matches) | Application code clean (`0` findings); pre-existing compose credentials remain tracked release blockers by user choice (`release-blockers.md`). |
| Frontend dependency audit | `npm audit --omit=dev`: `0` vulnerabilities; full lockfile: `1` high / `4` moderate (dev-only `vite`/`vue-tsc`) | Zero production runtime advisories; dev-only advisories require breaking major upgrades (`vite@8`, `vue-tsc@3`) and are not force-bumped. |
| Python service dependency audit | Shared local test environment clean; `ws-d` pinned requirements still carry upstream advisory records | `services/ws-d-knowledge-rag/` left untouched per ownership boundary. |

Reproduction commands are in `README.md`. Sanitized check summaries, dependency/secret findings and the labelled full replay are retained in `evidence/`. Raw local reports remain under `/tmp/track1-*`; nothing was uploaded.

The combined Python run contains **467** passing core tests, plus **95** passing tests in the separate service checks (`30` ws-d + `61` rag-ingest + `4` embeddings) = **562** passing Python tests. Eight optional/live-store ingestion checks remain skipped. All **26** frontend tests and the production build pass with **0** production runtime `npm` vulnerabilities.

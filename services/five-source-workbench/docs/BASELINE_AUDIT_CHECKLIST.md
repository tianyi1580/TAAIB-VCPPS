# Baseline audit checklist

Source and confirmed topology mapping are recorded in [the canonical audit](../../../docu/baseline-audit.md) (reconciled with the 31 October code trace in `docs/rag-track1/sprint2/baseline-audit-reconciliation.md`). Checked means verified in source and local tests, not deployed production acceptance.

- [x] Entrypoints (`ws-a`, `ws-a` worker, `ws-b`, `ws-c`, `ws-d`, `embeddings`) and deployed-versus-planned topology distinguished.
- [x] Separate seven-module boundaries documented (`ws-c` `Agentic*` vs `ws-d` legacy `/rag/retrieve` & `/rag/plan`; GenAI Assistant calls `ws-c` `/agentic/*`).
- [x] Director: `ws-c` `AgenticDirector.plan_sources` (`100/100` matrix agreement); existing legacy workflow unchanged (`12/12` `W-05` goldens).
- [x] Buckets: `ws-c` service-owned store; legacy in-memory jobs and scoped Workbench handles (`retain_workbench`) distinguished.
- [x] Booster: `ws-c` `PromptPackageBuilder.build_workbench_packet`, compact multi-source packet with single-pass `/tokenize` (`16384` tokens) + `65536`-byte UTF-8 fallback budget aligned with `32k` LLM context.
- [x] Helpers & Helpers_Utils: `HelpersRegistry` + `AgenticHelpersUtils` dispatch scoped `A`/`T`/`D`/`R`/`E` adapters once and validate scope.
- [x] Enforcement: `AgenticEnforcement` pre-answer scope/freshness/coverage gate and post-answer citation + ERP evidence-use gate.
- [x] StoryGame: `AgenticStoryGame.compose_grounded_answer` (`grounded-answer-v1`, complete per-sentence cited replies aligned with `spark-api` `4096`-token reply cap, extractive fallback).
- [x] Mongo registry/card/job/replay/bucket schemas, `vcpps` DB separation guards, and `bootstrap-knowledge.js` documented; 16 Nov `Q-03` Tenant Admin + ERP approval authority recorded.
- [x] Qdrant collection (`rag_chunks__bge_small_en_v1_5__384`), `BAAI/bge-small-en-v1.5` 384-d embeddings, and mandatory scope/approval filters documented.
- [x] Source bindings verified in code: `A` (`ws-a` + catalog names), `T` (`WsATelemetryAdapter` saved window), `D` (`SavedRunDescriptiveAdapter` + `DG-02`/`DG-03`), `R` (`ws-d` `QdrantMongoRepository` + optional `rag-ocr` `55810a7` + platform approval sync `91a4ef6`), and `E` (`ErpSource5Adapter` contract 1.1, disabled until `Q-07`).
- [x] Vue SPA state ownership (`App.vue`, no `vue-router`, `dashboard.ts`, `useGenAi.ts`, read-only `hostContext.ts`) documented.
- [x] `WsASecurity` factory binding, legacy `POST /rag/query` host-context authorization (`L-01`, `56fda20`/`b28203f`), `CP05 §9` production startup fail-fast switches, `QA-1` scoped isolation (`8aa0e6a`), `QA-2` source-failure verification (`5e6b709`), and stored-scope replay isolation (`200`/`403`) verified.
- [x] Hosted GitLab CI `test` stage passing on instance runners (`c82bd9e`, `9ebb3f2`, `db8d9df`), `ws-d` `pip-audit` clean (`0` CVEs), and `49/49` component licenses verified (`0` `UNKNOWN`).
- [ ] Tiemac `Q-16` review and approved Database VM scoped credentials before persistent MongoDB / Qdrant activation.
- [ ] Tiemac `Q-07` live ERP runtime `X-API-Key` / `deploymentCode` proof and Marek `Q-18` WebServerVM `/app/models/live/` check.
- [ ] `V-03` client review sign-off, deployed `?strict=true` listing (`Q-20`), real client-document ingestion, and live `main` deployment (`DEP-01`).
- [ ] Platform-wide compose credential rotation (`39` legacy compose matches after `main` `31b861b`/`72aff16`).
- [ ] Final deployed UI smoke captures (login, AAS, subscription, hierarchy, throughput) for `QA-4`.

`qdrant`, `embeddings`, and `rag-ingest` remain absent from root `docker-compose.yml` until `Q-16` closes (`L-01` code gate is closed on `ws-b`).

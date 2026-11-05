# Baseline audit checklist

Source/confirmed topology mapping is recorded in [the canonical audit](../../../docu/baseline-audit.md). Checked means identified in source, not deployed acceptance.

- [x] Entrypoints and deployed-versus-planned topology distinguished.
- [x] Director: ws-c `AgenticDirector.plan_sources`; existing legacy workflow unchanged.
- [x] Buckets: ws-c service-owned store; legacy memory and planned persistent workbench records distinguished.
- [x] Booster: ws-c `PromptPackageBuilder`, bounded workbench packet.
- [x] Helpers: `HelpersRegistry`; existing Helpers dispatches Seed source adapters once and validates normalization/scope.
- [x] Helpers_Utils: `AgenticHelpersUtils`; scope validation.
- [x] Enforcement: `AgenticEnforcement`, pre-answer gate and separate post-answer citation check.
- [x] StoryGame: existing `AgenticStoryGame`/private LLM answer path, B-03 compatible compose route.
- [x] Mongo registry/card/job/replay/bucket schemas and bootstrap indexes documented.
- [x] Qdrant actual collection/model/dimension and mandatory governance filters documented.
- [x] A/T/D/R/E interfaces and gaps identified.
- [x] Vue context ownership, read-only workflow binding and selected run identified.
- [x] Actual `WsASecurity` factory binding and stored-scope replay tests identified.
- [x] License inventory artifact and unresolved license review status identified.
- [ ] Tiemac Q-16 review and approved Database VM credentials.
- [ ] Real service provisioning and scoped client-document ingestion.
- [ ] Hosted CI, unresolved security/dependency findings and credential rotation evidence.
- [ ] V-03 real-binding review, deployed ingress/isolation and regression captures.
- [ ] Authoritative AAS hierarchy and throughput acceptance ownership confirmed.

Qdrant/embeddings/rag-ingest were absent from confirmed deployment. Do not check these items off from source code or local fixture reports.

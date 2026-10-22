# Known Limitations and Finishing Work

This repository is intentionally a **high-quality integration seed**, not a claim of plug-and-play compatibility with the current deployed source tree. The remaining work should be explicit rather than hidden.

## 1. Actual deployed Python names are unknown to the seed

The students must bind real Director, Buckets, Booster, Helpers/Helpers_Utils, Enforcement and StoryGame/answer functions after auditing the deployed repository. The seed's port names are conceptual contracts.

## 2. Source endpoint/function bindings are intentionally empty by default

No production AAS, telemetry, DAI/GRASP, RAG or ERP endpoint name is guessed. Students must populate capability bindings using audited routes or use in-process callable adapters.

## 3. Host authentication and tenancy are not implemented here

The final seed adds `IdentityPort` and `ContextAuthorizerPort`, but the actual Entra/session/tenant implementation remains owned by the deployed Intelligence Layer.

For production, bind those ports and enable the two strict settings documented in `CP05_SECURITY_AND_PRODUCTION_BOUNDARIES.md`.

## 4. MongoDB schema/index compatibility must be reconciled

`MongoAuditStore` demonstrates a replay persistence contract. Students must confirm:

- database/collection naming;
- tenant/vCPPS indexes;
- retention policy;
- document size limits;
- encryption/access controls;
- whether an existing audit/event collection should be reused instead.

Do not create a duplicate system of record if the deployed platform already provides one.

## 5. RAG implementation details require baseline audit

Verify the actual:

- MongoDB knowledge-card schema;
- Qdrant collection name/vector dimension/payload fields;
- embedding model and runtime;
- search/filter helper;
- card fetch helper;
- Booster packet builder;
- citation metadata.

The seed does not rewrite those components.

## 6. UI theme integration will require local adjustments

The Vue module is fully implemented as a standalone embeddable feature module, but final integration may need:

- current component library wrappers;
- current typography/color tokens;
- existing route/menu registration;
- host context selector/store bindings;
- host notification/error service;
- accessibility validation against the actual application shell.

Do not recreate the global shell shown conceptually in the mockup.

## 7. Full `vue-tsc` was not runnable in the isolated generation environment

The seed's static Vue validation and extracted strict TypeScript validation pass. The final host repository must still run its normal:

```bash
npm install   # or the repository's approved package install procedure
npm run typecheck
npm test      # if present
npm run build # if present
```

No network dependency installation was attempted as part of the final release package.

## 8. Deterministic matrix fixtures are not production routing logic

`MatrixFixtureDirector` exists only for regression isolation. The 100-question matrix is a training/acceptance baseline. Production source selection remains the current Director's responsibility.

## 9. Evidence sufficiency in the seed is intentionally mechanical

The provided sufficiency service helps expose missing/blocked evidence. It is not a substitute for domain-specific safety, process, quality or approval logic enforced by the existing Agentic layer and plant governance.

## 10. No agency/action plane is included

This package intentionally does not execute recommendations or write to plant/ERP systems. If future work introduces autonomous actions, it should be designed as a separate governed plane with explicit authorization, simulation, execution evidence, verification and rollback.

## 11. Production observability integration is not vendor-specific

The seed provides structured traces and correlation IDs but does not assume a particular log/APM stack. Students should integrate with the existing platform's logging/telemetry conventions.

## 12. Load/performance limits require real-system validation

The seed supports bounded parallel source calls and per-source timeouts, but real targets must be tested for:

- expected concurrency;
- source latency;
- Qdrant/Mongo performance;
- telemetry query windows;
- ERP rate limits;
- UI trace volume;
- replay retention.

## 13. Deployment packaging remains the host application's responsibility

The seed contains an independently buildable Python package for validation, but the intended production path is to graft/mount it into the existing deployment without changing startup, migration, authentication, tenancy or deployment method solely for this feature.

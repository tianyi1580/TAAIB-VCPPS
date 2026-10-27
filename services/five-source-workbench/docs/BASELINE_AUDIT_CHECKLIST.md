# Team 6347 baseline audit checklist

Inspected against base `476f027` and the local validation feature, 27 October 2026. A checked item means mapped with evidence/limits, not deployed acceptance. See [current audit](baseline-audit.md) and [full implementation map](../../../docu/intelligence-baseline.md).

- [x] Python entry points, router composition, startup and deployment mode — map §1.
- [x] Director: distinct ws-c AgenticDirector and ws-d Director callables — map §2–7.
- [x] Buckets/evidence session persistence and limits — map §2–7.
- [x] Booster packet builder signatures — map §2–7.
- [x] Helpers and HelpersUtils actual functions — map §2–7.
- [x] Enforcement/gatekeeper actual methods — map §2–7.
- [x] StoryGame and current answer path — map §2–7; final integration authority open.
- [x] Mongo document/card/job collections, indexes and separate replay configuration — map §8; production existence/TTL unverified.
- [x] Qdrant actual configured collection/dimensions/payload; mock retrieval distinguished — map §9.
- [x] Pinned local embeddings and Java/parser dependencies — map §10.
- [x] AAS/session/tenant/vCPPS access and actual strict host binding — map §11; live gateway validation open.
- [x] Telemetry adapter/window access — map §12; Workbench binding/live authorization open.
- [x] Descriptive AI/GRASP run-output access — map §13; authoritative Workbench output references open.
- [x] ERP generic contract boundary and unavailable deployment/handshake/policy/mapping — map §14; no invented access.
- [x] Vue route tree/shell/session and selected-workflow state owners — map §15.
- [x] Open-source licence inventory: installed Python and frontend lock metadata, preserved inherited notices, missing metadata/model review recorded — map licence section.

# Team 6347 baseline audit checklist

## Python / orchestration
- [ ] Locate current app entry point and deployment startup command.
- [ ] Locate Director source/tool-selection code.
- [ ] Locate Buckets/session evidence storage.
- [ ] Locate Booster evidence-packet builder.
- [ ] Locate Helpers and Helpers_Utils.
- [ ] Locate Enforcement/gatekeeper logic.
- [ ] Locate StoryGame/UI interaction contracts.

## RAG Documents
- [ ] MongoDB database/collection names.
- [ ] Required governance fields: tenant, vCPPS/AAS scope, approval, version, retirement, source refs.
- [ ] Qdrant collection name/vector size/filter payload.
- [ ] Local embedding model/route/vector dimension.
- [ ] Search/card-fetch/packet helper signatures.

## Other sources
- [ ] AAS API/client and ID mapping.
- [ ] Telemetry API/client, measurement naming and time-window handling.
- [ ] Descriptive AI + GRASP callable/API result contracts.
- [ ] ERP Source 5 handshake, resource catalog, policies and freshness model.

## Vue
- [ ] Existing routing/layout convention.
- [ ] Existing tenant/plant/vCPPS selector state.
- [ ] Existing API client/auth interceptor.
- [ ] Existing theme/tokens/components to reuse.

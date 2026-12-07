# CP03 UI Component Map

| Mockup / enterprise requirement | Implementation | Notes |
|---|---|---|
| TAAIB / Intelligence Layer header | `FiveSourceWorkbench.vue` | Module header only; global shell remains parent-owned. |
| Operator / Developer / Admin modes | `ModeTabs.vue` | Adds Evidence Export mode from the development guide. |
| Tenant/Site/Plant/vCPPS/AAS/Time Window | `ContextHeader.vue` | Tenant + vCPPS required; other context optional. |
| Five persistent source tiles | `SourceStatusGrid.vue`, `SourceTile.vue` | A/T/D/R/E always represented even when skipped. |
| AAS / Telemetry / DAI-GRASP / RAG / ERP visual identity | `SourceGlyph.vue`, `sourcePresentation.ts` | No external icon dependency. |
| Question + intent input | `QueryComposer.vue` | Plan preview + execute flow. |
| Director → Helpers → Gatekeeper → Answer | `OrchestrationFlow.vue` | Visualizes existing authority flow; does not implement a second Director. |
| Why these sources? | `WhySourcesPanel.vue` | Structured rationale/reason codes only. |
| Execution Trace | `ExecutionTraceTimeline.vue` | Latency, freshness, source/action, capability, status. |
| Evidence Inspector | `EvidenceInspector.vue` | Common evidence envelope, citations, normalized structured data. |
| Source Selection Decision Record | `SourceDecisionTable.vue` | Machine-readable decision object rendered as audit table. |
| Policy + Gaps | `GapPolicyPanel.vue` | Required gaps and mechanical policy events. |
| Answer + Evidence | `AnswerEvidencePanel.vue` | Sufficiency, uncertainty, next step, citations. |
| Replay / Audit | `ReplayAuditPanel.vue` | Correlation replay + JSON exports. |
| Source readiness | `SourceReadinessPanel.vue` | Controlled read-only source/capability tests. |
| Admin source policy | `PolicyAdminPanel.vue` | Read-only by default; mutation requires existing backend admin authorizer. |
| Plant + Business reality side rail | `ContextRealityRail.vue` | Optional, does not replace global navigation. |
| Local visual development | `DemoWorkbenchApi.ts`, `WorkbenchDemoHost.vue` | Deterministic development fixture only. |
| Existing app registration | `integration/module.ts` | Framework-neutral descriptor; no new router dependency. |
| Enterprise API facade | `services/api.ts` | Relative/configurable base URL and inherited headers. |
| UI state | `composables/useWorkbench.ts` | Status, health, plan, execute, replay, policy and source tests. |

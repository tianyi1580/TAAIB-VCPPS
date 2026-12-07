# Checkpoint 03 — Vue UI/UX Integration Guide

## Purpose

Checkpoint 03 converts the approved Five-Source Adapter Workbench concept into a real Vue 3 module that can be mounted inside the currently deployed TAAIB Intelligence Layer. It is intentionally **not** a replacement SPA, router, login shell, tenancy shell, navigation system, or deployment package.

The UI implements the enterprise workbench mindset from Version 2:

- preserve the inherited Python/Vue application;
- preserve the existing seven-module Agentic Intelligence authority model;
- expose the Director's source plan rather than creating a second source-selection brain;
- display A/T/D/R/E source lifecycle, evidence, policy outcomes, gaps and replay;
- keep selected-vCPPS context visible;
- make partial evidence and skipped sources explicit;
- keep read/evidence operations separated from plant-control action authority.

The design-reference image is included at:

`docs/assets/five-source-adapter-workbench-ui-mockup.png`

## Primary module

`frontend/src/modules/five-source-workbench/FiveSourceWorkbench.vue`

This is the embeddable root component. It owns only the workbench surface. It does not own authentication, global navigation, shell routing, identity, or tenant provisioning.

### Props

- `api?: WorkbenchApiLike`
  - Default: `new WorkbenchApi()` using relative `/api/intelligence` routes.
  - In the deployed app, inject an API instance if the existing service is mounted at a different path or needs inherited request headers.
- `initialContext?: ContextSpine`
  - Feed the parent application's currently selected tenant/site/plant/vCPPS/AAS context.
- `actor?: ActorContext`
  - Feed the current user and existing platform roles. Do not build a separate identity store for the workbench.
- `config?: WorkbenchUiConfig`
  - Titles, context options, reality summary metrics, default question, admin mutation flag and UI options.

### Events

- `executed(correlationId)`
- `context-change(context)`
- `error(message)`

These are designed so the parent Intelligence Layer can integrate telemetry, route state or toast handling without the workbench becoming globally opinionated.

## Integration pattern

### 1. Use the current global shell

The mockup contains a left navigation rail for visual context. The seed deliberately does **not** recreate the application's global navigation. The production module should be inserted under the existing Intelligence Layer navigation and inherit:

- current login/authentication;
- tenant selection;
- existing route guards;
- global header and navigation;
- established design-system primitives where available.

The optional `ContextRealityRail` reproduces only the Plant Operating Reality / Business Operating Reality summary concept from the mockup. It can be disabled with `config.showContextRail = false` if the existing application already provides equivalent context.

### 2. Bind the API to the existing Python service

Default:

```ts
const api = new WorkbenchApi({ baseUrl: '/api/intelligence' })
```

If the parent app injects authorization headers rather than relying on cookies/session middleware:

```ts
const api = new WorkbenchApi({
  baseUrl: existingConfig.intelligenceApiBase,
  headers: () => ({
    // Obtain this from the EXISTING client auth/session abstraction.
    // Do not create a second token store in the workbench.
    ...existingAuthHeaders()
  })
})
```

Do not paste bearer tokens into source code or local storage for this module.

### 3. Feed selected-vCPPS context from the existing application

```vue
<FiveSourceWorkbench
  :api="workbenchApi"
  :initial-context="selectedVcppsContext"
  :actor="currentActor"
  :config="workbenchConfig"
/>
```

Required minimum context is `tenant_id` + `vcpps_id`. The UI also supports site, plant, AAS shell/path, module/submodule and time window.

### 4. Translate into the existing route/menu registry

`integration/module.ts` exports `createFiveSourceWorkbenchModule()` as a framework-neutral descriptor. The current app can translate it into its existing route/menu model. This avoids introducing a second `vue-router` version into the seed.

## Workbench modes

### Operator Transparency

Primary questions:

- What sources were selected?
- Why were they selected?
- What was skipped?
- What answer was released?
- What required evidence is missing?

Components emphasized:

- `WhySourcesPanel`
- `AnswerEvidencePanel`
- `GapPolicyPanel`
- `EvidenceInspector`
- compact `ExecutionTraceTimeline`

### Developer Trace

Primary questions:

- What helper/capability was invoked?
- What latency/freshness was observed?
- What evidence was normalized?
- What source decision record was generated?
- Can the transaction be replayed?

Components emphasized:

- `ExecutionTraceTimeline`
- `EvidenceInspector`
- `SourceDecisionTable`
- `ReplayAuditPanel`

### Admin Governance

Primary questions:

- Are A/T/D/R/E configured and healthy?
- Which capabilities are advertised?
- Can a controlled read-only test run under selected-vCPPS scope?
- What source policy is currently configured?

Components emphasized:

- `SourceReadinessPanel`
- `PolicyAdminPanel`
- `GapPolicyPanel`
- `ReplayAuditPanel`

Policy mutation is **off by default**. Set `config.allowAdminPolicyMutation = true` only after the backend is bound to the existing platform admin authorizer. The backend seed intentionally returns `501` when no admin authorizer is bound.

### Evidence Export

Primary questions:

- Can reviewers reproduce the transaction?
- Can trace/evidence/decision records be exported independently?

Components emphasized:

- `EvidenceInspector`
- `SourceDecisionTable`
- `ReplayAuditPanel`
- `AnswerEvidencePanel`

## Source lifecycle representation

The visual source tile state is derived from backend contracts, not guessed by CSS. The precedence is:

- blocked
- unavailable
- partial
- no_data
- used
- returned
- invoked
- selected
- skipped
- ready
- unknown

This allows a source to be healthy but skipped, selected but unavailable, or returned but rejected before contribution.

## Evidence Inspector

The Evidence Inspector displays the common `EvidenceEnvelope` instead of raw provider payloads. It exposes:

- source + capability;
- policy result;
- source reference;
- freshness/data age;
- approval state;
- confidence when provided;
- citations;
- evidence gaps;
- normalized structured data;
- contribution state.

Raw credentials and connection details are not part of this contract.

## Development preview without production dependencies

`development/DemoWorkbenchApi.ts` implements the same `WorkbenchApiLike` contract with deterministic local fixtures. It exists only so students can develop the UI before every live source is bound.

`development/WorkbenchDemoHost.vue` renders the complete workbench against this fixture.

Do not import the demo API into the production route bundle unless the current build process tree-shakes the development path and the team explicitly verifies that no demo data is reachable in production.

## Styling strategy

The UI uses only Vue 3 + CSS; no external UI framework or icon library is introduced. This reduces integration conflict risk.

- `styles/tokens.css` — module-level design tokens.
- `styles/workbench.css` — root layout and responsive behavior.
- component styles are scoped.

When integrating into the deployed UI, students may remap tokens to the existing design system instead of rewriting components.

## Responsive behavior

- Five source tiles collapse from 5 → 3 → 1 columns.
- Context header collapses to 3 → 2 columns.
- Orchestration flow becomes horizontally scrollable before labels become unreadable.
- Main two-column evidence/admin grids collapse to one column.
- Context reality rail disappears at narrower widths because it is supplemental.

## Accessibility / operator usability

The seed includes:

- native buttons, inputs, selects and textareas;
- visible focus states;
- source state communicated in text as well as color;
- status labels rather than color-only meaning;
- keyboard query execution (`Ctrl/⌘ + Enter`);
- no hidden chain-of-thought display;
- structured rationale instead of internal LLM reasoning.

The existing application's accessibility test suite should still be applied after integration.

## What students must audit before merging

1. Current Vue version and build system.
2. Current route/menu registration mechanism.
3. Existing design-system components/tokens.
4. Current selected-vCPPS state store.
5. Current user/role state store.
6. Current API client/authentication behavior.
7. Current error/toast conventions.
8. CSP rules that could affect JSON download/copy behavior.
9. Existing correlation/replay UI if one already exists.
10. Whether global navigation already surfaces Plant/Business reality summaries.

The seed should be adapted around those facts rather than forcing the target app around the seed.

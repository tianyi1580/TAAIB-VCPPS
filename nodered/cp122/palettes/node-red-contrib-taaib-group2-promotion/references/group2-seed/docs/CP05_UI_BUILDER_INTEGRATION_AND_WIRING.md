# Checkpoint 05 — wired Execution Engine interaction plane (Marek handoff)

**Source of architecture:** TAAIB–vCPPS Smart Manufacturing Group 2 v1.1, 67-slide deck, UI Builder slides 44–53. Five wireframe designs supplied by user. **These checkpoints are not separate deployments.** CP05 is cumulative with CP01–CP04, but its site-specific integration has not been validated against the live Smart Manufacturing repository (not supplied).

## 1. Exact placement: one new tab in existing Node-RED UI Builder

Keep the existing Smart Manufacturing header, tenant selector, Dashboard, SKU, Process Areas, Rules, Behavior Profile, AMBP Analytics, Protocol, and Review & Edit tabs **unchanged**. Add one sibling tab named **Execution Engine** after Review & Edit, using the current tab registry and the current UIBUILDER instance; create its content mount container. Do **not** replace the existing UIBUILDER instance, create a new product shell, or install the preview HTML in the production folder.

The additive component is `ui-builder/taaib-engine/workspace.mjs`; it is a native browser custom element with a Shadow DOM, so its CSS does not overwrite existing tabs. No frontend build process or Vue migration is required. The component implements these five subviews:

| Subview | Working connections / controls |
|---|---|
| Overview | Scoped version/configuration, execution pipeline, run state, plant counts, recent events, controls, links back to authoritative existing tabs |
| Semantic Validation | Trusted host current-config resolution, `load`+compile/diagnostics, paginated rule binding graph, error details, activation guard, report export |
| Live Execution | Machine states, PLC rule firings, SKU ledger, throughput/latency/event trends, controlled run lifecycle, manual Step Cycle |
| Trace & Diagnostics | Bounded engine event timeline, filters, inspectable source provenance and effect, structured diagnostic export |
| Replay & Performance | Verified deterministic replay over committed journal, same-scope run comparison, latency/event/throughput trends, optional host-local checkpoint |

Do not interpret the UI wireframe examples (CCPP names, example users, timestamps, capacity metrics, equipment counts) as host runtime data. The UI shows only returned engine data or the explicit local fixture preview.

## 2. Low-effort frontend installation without disturbing other tabs

From the cumulative CP05 ZIP:

1. Copy **only** `ui-builder/taaib-engine/` into a new directory inside the current existing UIBUILDER instance's `src/` folder (e.g. `<uibRoot>/<current-instance-url>/src/taaib-engine/`). Keep that host's current `index.html`, `index.js`, CSS, and other tabs intact. Do not choose a UIBUILDER template in an existing instance: template replacement may overwrite current app files.
2. In Marek's **existing tab registration code**, add a new peer tab with label `Execution Engine` and a new content container. Connect its mount/unmount hooks using the standalone adapter `host-tab-example.mjs`; replace only the host callback names and actual current tab ID used for Review & Edit.
3. Pass the **existing and already running** `uibuilder` client object (with `send`, `onChange('msg',...)`, `cancelChange`) into `mountEngineWorkspace`. Do not call `uibuilder.start` a second time if the existing app initializes it.
4. Pass the current tenant/vCPPS selection obtained from the **existing** host bootstrap and the current existing navigation callback. The backend independently checks tenant membership: browser-provided context is for selection only, not authorization.
5. Show/hide the new tab as the existing host tab controller does. Call `instance.destroy()` on unmount. Old tabs' route/mount/event code stays untouched.

Integration call contract (described as an example, not a substitute for host code):

- `registerAdditiveExecutionEngineTab({registerExistingTab, uibuilder, getTrustedScope, openExistingTab})`
- `registerExistingTab` accepts `{id,label,after,mount(container),unmount(instance)}`; map this to the host's current registration API.
- `getTrustedScope` returns the current `{tenantId,vcppsId}` from the host's initialized tenant selector.
- `openExistingTab(name)` routes to the current Rules/BP/AMBP/SKU/Process Areas tab; no duplicate editor is created.

## 3. Node-RED wiring: existing uibuilder instance, existing auth, one custom engine node

The CP05 additive import sample is `integration/flows/CP05-additive-engine-links.json`. It is disabled as a complete tab and the node itself is disabled; import to a **disposable/test** Node-RED instance. The diagram represents the desired path:

`Existing Smart Manufacturing UIBUILDER OUTPUT → ENGINE UI IN (link in) → taaib-vcpps-execution-engine → ENGINE UI REPLY (link out) → Existing Smart Manufacturing UIBUILDER INPUT`

The second custom-node output carries ordered engine events for an **authorized host telemetry/evidence sink**, **not** for an indiscriminate broadcast to UI clients. Connect reply output 1 to the existing UIBUILDER input only **after** installing trusted routing and identity hooks; prevent unaddressed replies from broadcasting. Use the host's current link/wiring idioms for the actual ports.

**Expected client request topic:** `taaib.engine.ui.request`, message `{topic,correlationId,payload:{operation,tenantId,vcppsId,runId?,query?...}}`.

**Expected reply topic:** `taaib.engine.reply`, correlation preserved, `{payload:{ok:true,operation,result},_uib:{clientId:<server-verified-client-ID>}}`. `_uib.clientId` is derived from the trusted host hook only. A missing/denied host route emits **no UI reply** (never an unaddressed message to all clients). Exceptions never forward request headers/credentials.

### Required host Node-RED `settings.js` integrations (not bundled credentials)

- `taaibEngineAuthorize({msg,nodeId,operation,context})`: mandatory **existing identity/tenant/RBAC** resolver. Verify the authenticated server-side principal, tenant/vCPPS membership and specific operation permission; reject forged browser role, claimed tenant IDs, or untrusted raw UIBUILDER metadata. Returning literal `true` is allowed **only after** trusted authentication, not as a default.
- `taaibEngineUiRoute({msg,nodeId,operation})`: mandatory **verified session-to-client mapping** for messages on `taaib.engine.ui.request`; must return `{clientId}` from a trusted server-side session registry. The custom node refuses to process UI requests without it. Do not simply copy `msg._uib.clientId` unless the host has independently verified that it belongs to the authenticated session/scope.
- `taaibEngineResolveConfiguration({msg,nodeId,tenantId,vcppsId})`: mandatory for the `Validate & Compile` button. Fetch the current authoritative saved Rule/BP/AMBP/SKU/Process-Area configuration using existing host/AAS/Mongo boundaries, normalize into the canonical schema, and return the object. **Do not use an arbitrary browser-supplied model** or bypass existing validation.
- `taaibEngineCheckpointDirectory` (optional, trusted host absolute path): required for local recovery operations, not a substitute for the platform's durable storage.

The custom node is still **disabled by default**, cannot reach physical PLCs, and requires trusted host authorization even for health. Never expose a public unauthenticated HTTP endpoint that directly invokes the engine.

## 4. API behavior and implemented limitations

New operations interpreted by the CP05 Node-RED adapter (the stable CP04 Engine itself is unchanged):

- `uiQuery`, `query=overview|validation|live|trace|replay|runs`: read-only tenant-scoped projections, bounded responses and pagination. These operate on the engine instance in the custom node, not on a parallel configuration store.
- `uiValidateCurrent`: resolve current configuration from trusted host source, then execute `load`/compiler; returns validation status/errors and draft `configHash`.
- Everything else (createRun/start/pause/resume/stop/step/activate/replay/checkpoint) goes to the CP04 engine unchanged after per-operation authorization.

UI controls are **real** but intentionally not all self-enabling. Start/Step requires an activated configuration and a created run. Activate is blocked when the current draft is invalid or when active runs conflict. The **browser polling timer is read-only**; Marek must connect the existing simulation-clock/scheduler to issue deterministic `step` commands. A separate automatic scheduler is not created by this seed so there can be no duplicate cycle execution.

Replay runs the actual CP04 deterministic verifier, not a visual approximation. Run comparison shows observations for two runs in the same tenant/vCPPS; it does not infer causality or permit cross-tenant comparisons. The per-run trace buffer is bounded to 1,500 events; trend points are bounded to 240; no persistent historical dashboard/archive is claimed until the CP06 host storage bridge is wired. The projector is intentionally memory-only and is not a new authoritative persistence system.

## 5. Standalone engineering preview (NOT a second production frontend)

After extraction, from package root:

- `npm run preview` — binds a **local-only** HTTP server to `127.0.0.1:38917`.
- Open `http://127.0.0.1:38917/` on a development machine. A mock *host navigation shell* frames the real Engine workspace and a **real CP04 engine instance** seeded from the grain packaging sample config. The preview navigation itself is explicitly fake; the component and run controls are real.
- `npm run smoke:cp05` — automated loopback HTTP smoke across the actual engine, five view read models, replay and JS assets.

Never publish the preview server as production middleware; it intentionally bypasses host SSO for its isolated fixture. It is not used in the actual Smart Manufacturing tab.

## 6. Test evidence and remaining go-live blockers

Test from package root: `npm run check` (all inherited CP01–CP04 tests and smokes, plus CP05 engine/UI/transport tests and loopback HTTP smoke). The automated browser component tests use a minimal deterministic DOM stub because the test environment blocks Chromium navigation, including `localhost`, `file://` and `data:`. Therefore **pixel-level visual browser validation has not been completed**. Marek must perform real visual/responsive testing in his existing UI Builder app.

Before final use, CP06 must verify exact current UIBUILDER/Node-RED versions, UI tab registry, auth/session routing, actual Rule/BP/AMBP/SKU/AAS adapter mappings, physical I/O write suppression, existing flow regression, Timescale/Mongo persistence, multi-run load, and replay/trace recovery against host data. A passing standalone seed test is **not** proof of host non-regression.

### Safety acceptance conditions

- Existing Dashboard/SKU/Process Areas/Rules/BP/AMBP/Protocol/Review & Edit UI unchanged after copy and mount.
- New tab is inert without authenticated host permission; no UI request leaks to another tenant or browser client.
- Invalid rules fail semantic validation and cannot activate; no silent discarding of unsupported semantics.
- Simulated actuator commands never write physical PLCs by this seed.
- One runner owns the simulation clock; replay does not mutate the live run.
- Evidence is explicitly distinguished between transient UI buffer and durable stored telemetry.

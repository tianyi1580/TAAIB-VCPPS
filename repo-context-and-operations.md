# TAAIB-vCPPS — Working Context (Code + Docs)

## Last updated
- Date: 2026-10-07
- **Trial / subscription expiry side effects:** on expire/suspend → Grafana org revoke + **pause** sims (`running`→`stopped`, no delete) + feature systems suspended. Intelligence gated by nginx `auth_request` → `/api/subscription/internal/edge-access`. See **Trial expiry & edge hosts** below.
- **Node-RED access (Phase 1):** flow editor locked to Keycloak `platform_super_admin`; tenant uibuilder URLs stay on direct nginx → Node-RED paths. See **Node-RED access model** below.
- Date: 2026-04-30
- Session fixes in `vcpps-api`:
  - `docType` Swagger enum added — renders as dropdown with all 9 valid values
  - BOM upload `idShort` bug fixed: was `BOMFile`, now `SourceFile` (matches scaffold in `buildBOMSubmodelForSKU`)
  - All 9 doc types now in Swagger enum matching dashboard `DOC_TYPES` exactly
  - Download endpoint description now includes full submodel/idShort lookup table in Swagger UI
  - All optional upload fields now default to empty string in Swagger (no placeholder "string" text)
  - Upload description notes single-slot overwrite behavior
  - Download endpoint now proxies BaSyx attachment bytes (sets `Content-Disposition` filename) and sniffs `application/json` responses for PDF magic bytes
  - List endpoint `fileName` now prefers `_Meta.OriginalFilename` (clean human filename)
  - Upload endpoints (dashboard + `vcpps-api`) now auto-create missing target submodels in BaSyx when BaSyx returns 404 (self-heals broken/missing scaffolds)
  - Upload now robustly handles BaSyx 404 for missing File elements (`ElementDoesNotExistException-404`) by falling back to `POST` create element (applies to all 9 docTypes)
  - Dashboard UI BOM upload now maps `docType=BOMSourceFile` → BaSyx `idShort=SourceFile` (matches scaffold + `vcpps-api`)
  - Create Simulation now fails fast if any BaSyx shell/submodel upsert fails, and verifies critical document submodels exist (prevents “simulation saved but submodels missing”)
- Dashboard performance updates:
  - Added **server-side pagination** for Dashboard “Recent Simulations” + “Draft Simulations”
  - New endpoints: `POST /getsimulations-paged` and `POST /getsimulationdrafts-paged`
- BaSyx simulation upload robustness:
  - `CreateSimulation.vue` upsert logic now treats `POST 500` as ambiguous and performs a `GET` existence check before attempting `PUT`
    - If `GET` succeeds → proceed with `PUT` update
    - If `GET` fails → surface error with “payload too large” hint (prevents `PUT 404 ElementDoesNotExist` on big payloads)
- BaSyx asset hierarchy update:
  - Sensors/Actuators/Machinary submodels are now built as a **nested hierarchy** `P# → M# → S#/A#` (not a flat `P1M1S1` element)
  - Node-RED BaSyx PATCH path updated accordingly: `P1.M1.S1.SKU1.currentValue` (and actuators `P1.M1.A1...`)
- Previous session (2026-04-21):
  - Georgia Tech document API usability updates in `vcpps-api`
  - BOM `skuId` fallback handling, `target` support, `availableSkuIds`, `bom-{skuId}` download

## Scope
This context reflects:
- Current code behavior in `dashboard`, `server`, `vcpps-api`, and document flows.
- Architecture and rollout guidance from:
  - **BaSyx RBAC & Authorization**
  - **WALKTHROUGH — BaSyx Audit, Version Update & vCPPS AAS Structure**
- New implementation completed in this session for Georgia Tech document APIs on `api.tiemac.com`.

## Platform and Infra
- Repository: `D:\TAAIB-vCPPS`
- Primary branch in use: `main` (repo may also have feature branches in active work)
- Core split:
  - `dashboard/client`: Vue frontend at `client.tiemac.com`
  - `dashboard/server`: app backend proxied by frontend `/api/*`
  - `vcpps-api`: API-key protected external API at `api.tiemac.com`
  - `basyx-*`, registries, databridge, nodered, nginx/grafana/mqtt/spark services in compose stack
- Production URLs:
  - Dashboard: `https://client.tiemac.com`
  - BaSyx UI: `https://aas.tiemac.com`
  - BaSyx Env: `https://basyx.tiemac.com`
  - AAS Registry: `https://aasreg.tiemac.com`
  - SM Registry: `https://smreg.tiemac.com`
  - Keycloak: `https://keycloak.tiemac.com`
  - Node-RED: `https://nodered.tiemac.com`
  - vCPPS API + Swagger: `https://api.tiemac.com/api-docs`

## Node-RED access model (Phase 1, 2026-10-07)

### What tenants use
Tenants open **uibuilder / runtime apps** on the same host, not the flow canvas:

| Path | Purpose |
|------|---------|
| `/preprocessing` | Preprocessing portal (from dashboard / Industry Explorer) |
| `/dashboard` | Node-RED dashboard UI for a vCPPS |
| `/plc-logic` | PLC logic UI |
| `/uibuilder/*` | Static uibuilder assets |
| `/start-simulation`, `/trigger-plc` | HTTP-in flows (simulation triggers) |

These paths are routed in **`nginxapp/nginx.conf`** with `^~` **directly to `nodered:1880`**, bypassing `oauth2-nodered`. That matches how tenants already work today: they never need the editor to run simulations or open dashboards.

### Who can open the flow editor (`/`)
- **Write (Deploy / admin API):** only Keycloak realm role **`platform_super_admin`**, enforced by **`httpAdminMiddleware`** (`nodered/admin-auth-keycloak.js`) reading `X-Forwarded-Access-Token`. **No `adminAuth`** — credentials type always shows Username/Password and does not SSO from oauth2-proxy (seen 2026-10-07).
- **Bypass runtime paths in middleware:** because `httpAdminRoot`/`httpNodeRoot` both `/`, NR applies admin middleware to HTTP In too. Allowlist `/start-simulation`, `/trigger-plc`, `/preprocessing`, `/dashboard`, `/plc-logic`, `/uibuilder` so every tenant can create sims (401 regression 2026-10-07).
- **nginx:** `location /` → `oauth2-nodered` (`oidc`). Non–super-admin who passes Keycloak gets **403** from middleware on editor routes.
- **Do not use `keycloak-oidc` + `ALLOWED_ROLE`** unless client `taaib-vcpps` has an Audience mapper (`aud` includes client id); otherwise oauth2-proxy v7.6 **500 on `/oauth2/callback`**.

### Why we do **not** offer read-only editor access (L3+ / `level3`) in Phase 1
1. **Single shared canvas** — one Node-RED instance for the platform; read-only still exposes all flows, credentials references, and integration URLs to every viewer. That is a higher blast radius than per-tenant Grafana.
2. **Low product value** — tenants consume **apps on fixed paths** (`/preprocessing`, `/dashboard`, `/plc-logic`); they do not need to browse the wiring editor to operate vCPPS.
3. **Complexity** — Node-RED read vs write is not a single nginx switch: it needs oauth2 role matrix **plus** `adminAuth` token mapping (`read` vs `*`), Deploy button behaviour, and support when someone with read accidentally uses an API that mutates context. We deferred until there is a clear stakeholder ask.
4. **Dashboard UX** — “Wiring Workflows” link on Visualizations is shown only when `isFullPlatformAdmin()` (same Super Admin gate), so tenants are not sent to a forbidden editor URL.

### Deploy / ops notes
- After changes to `nodered/Dockerfile` or `admin-auth-keycloak.js`, CI **`deploy-application`** runs `docker compose … build nodered` then recreates `nodered`, `oauth2-nodered`, `nginxapp`.
- Keycloak: client **`taaib-vcpps`** (or the client used by oauth2-nodered) must include **realm roles in the access token** so `platform_super_admin` is visible to oauth2-proxy `--allowed-role` and to `admin-auth-keycloak.js`.
- If Super Admin gets 403 at `/` but apps work: check oauth2-nodered logs and role claim. If editor loads but Deploy fails with 401: check `X-Forwarded-Access-Token` and Node-RED `adminAuth.tokens`.

### Phase 2 (not implemented)
Optional read-only for `level3`+ would require product sign-off, separate nginx/oauth2 policy, and `adminAuth` `permissions: 'read'` — only if we split flows or accept shared read visibility.

## Trial expiry & edge hosts (2026-10-07)

### Product rule
Trial/term expire or suspend = **pause**, not delete. Same starter `simulationSMID` stays in Mongo/AAS; after upgrade, Run baseline can set `running` again.

### What auto-runs on expire / suspend
`tenantAccessRevocationService.revokeTenantRuntimeAccess` (from lifecycle cron, `expireTenant`, `suspendTenant`):
1. `suspendTenantGrafanaAccess` — remove users from tenant Grafana org
2. Pause sims — `payload.status` / history `running` → `stopped` (Node-RED cyclic stops picking them up)
3. Feature-system provisioning rows → `suspended`

### Why Grafana / Intelligence still worked before
OIDC hosts only checked **Keycloak login**, not Mongo trial status. Dashboard UI locked execution; direct URLs did not.

### Intelligence gate
- oauth2-intelligence still does Keycloak
- Then `intelligence` gateway nginx `auth_request` → `GET https://client.tiemac.com/api/subscription/internal/edge-access` with `X-Forwarded-Email` + `EDGE_ACCESS_API_KEY` (defaults to `GRAFANA_INTERNAL_API_KEY`)
- Expired / suspended / cancelled / inactive trial → browser gets plain **`Forbidden`**
- Platform admin roles always allowed
- Ops: `GRAFANA_INTERNAL_API_KEY` (or `EDGE_ACCESS_API_KEY`) must be set on **Web** (dashboard server) and **Application** (intelligence container)

### Follow-up (not yet)
Same `auth_request` pattern for `streamsheets.tiemac.com`, `llm-ui.tiemac.com`, `spark-master.tiemac.com` if product wants parity. Grafana is covered by org revoke, not edge-access.

## Data Model and IDs
- MongoDB (`vcpps` DB) is shared between dashboard backend and `vcpps-api`.
- Key collections:
  - `SimulationHistory`: primary simulation records from dashboard creation flow.
  - `Vcpps`: runtime/legacy vCPPS docs (`payload.*`) used heavily by Node-RED + APIs.
  - `Users`, `Companies`, `CurrentPlan`, `Logos`.
- Deterministic ID scheme in current system:
  - AAS IDs and Submodel IDs derive from `{companyId}_{simName}` where `simName = sanitizeString(processName)`.
  - Important submodels:
    - `HandoverDocumentation_{companyId}_{simName}`
    - `HandoverDocumentationPA_{companyId}_{simName}`
    - `Maintenance_{companyId}_{simName}`
    - `BOM_{skuId}_{companyId}_{simName}`
- Runtime derivation pattern:
  - Decode base64url `machinarySMID` to extract `Machinery_{companyId}_{simName}` suffix.
  - Fallback can use decoded `simulationSMID` (`SimulationAAS/{companyId}_{simName}`).

## Legacy vs current ID schemes (important)
- Legacy (pre-fix): `CreateSimulation.vue` used `generateRandomIdentifier()` producing IDs like `2847_5931_1024_7392`.
  - Consequence: duplicate shells/submodels on every re-submit; external services (Marek/Intelligence) could not compute IDs.
- Current (deterministic): IDs follow `https://tiemaccorporation.com/ids/{Type}/{companyId}_{simName}` (and user/company variants).
  - Inputs:
    - `companyId` from `localStorage.companyID` (fallback `unknown`)
    - `simName` from `sanitizeString(processName)`
    - `userId` from Keycloak subject
  - Consequence: re-submitting updates existing BaSyx records; IDs are computable externally.

## Document Hub (Existing in Dashboard)
- Upload API (existing):
  - Frontend calls `POST https://client.tiemac.com/api/uploaddocument`.
  - Route lands in `dashboard/server/index.js` → `uploaddocument` in `dashboard/server/users/users.js`.
  - Uses `multer` memory upload, then proxies to BaSyx:
    1) PUT File element
    2) PUT `/attachment`
    3) POST/PUT `{idShort}_Meta` collection
- View/download API behavior (existing):
  - `DocumentViewerModal.vue` reads BaSyx submodel-elements directly per submodel.
  - Filters `modelType === 'File'` and enriches from sibling `_Meta` collection.
  - Download link points directly to BaSyx attachment URL.
- Upload UI routing (existing):
  - `UploadDocumentModal.vue` routes doc types to machinery/process area/maintenance/BOM submodels.
  - BOM requires selected SKU on frontend (`BOM_{skuId}_{companyId}_{simName}`).

## Simulation + Status Behavior
- `dashboard/server/users/users.js` `getsimulations` merges live status from `Vcpps.payload.status` into `SimulationHistory` rows so UI reflects runtime state.
- Legacy simulations are detected and separated in dashboard for compatibility.

### Dashboard pagination (current)
- The Dashboard previously fetched unbounded simulation lists and became slow for accounts with many simulations/drafts.
- New paged endpoints exist on `dashboard/server`:
  - `POST /getsimulations-paged` → `{ page, pageSize, total, simulations }`
  - `POST /getsimulationdrafts-paged` → `{ page, pageSize, total, drafts }`
- `dashboard/client/src/views/Dashboard.vue` uses these endpoints and renders pagination controls.

## vcpps-api Baseline (Before This Session)
- API key middleware (`X-API-Key`) protects all endpoints.
- Swagger is generated in `vcpps-api/server.js` and served at `/api-docs`.
- Existing endpoints include:
  - User/company discovery (`/users`, `/companies`, `/user-context`)
  - vCPPS list/status (`/vcpps-list`, `/vcpps-status/:vcppsId`)
  - PLC rules and BP/AMBP catalog/read/patch routes.

## New Georgia Tech Document APIs (Implemented)
### What was added
Implemented in `vcpps-api/server.js`:
1. `POST /vcpps/:vcppsId/documents/upload`
2. `GET /vcpps/:vcppsId/documents`
3. `GET /vcpps/:vcppsId/documents/:submodel/:idShort/download`

### Key behavior implemented
- Uses API key only (no Keycloak token required), consistent with existing `vcpps-api`.
- Accepts multipart upload via `multer` and proxies binary + metadata to BaSyx.
- Derives submodel ID suffix from vcpps record by decoding:
  - `payload.machinarySMID` (preferred), fallback
  - `payload.simulationSMID`.
- Builds document target submodels from derived suffix.
- BOM handling:
  - If `skuId` is provided, behavior remains unchanged.
  - If `skuId` is omitted and exactly one SKU exists in payload, server auto-selects that SKU.
  - If `skuId` is omitted and multiple SKUs exist, returns `400` with `availableSkuIds`.
  - BOM target resolves to `BOM_{skuId}_{companyId}_{simName}`.
  - BOM file element idShort is `SourceFile` (matches scaffold — NOT `BOMFile`).
- Upload targeting:
  - Non-BOM uploads support optional `target` = `machinery` | `process-area`.
  - Default remains `machinery` for backward compatibility.
- List endpoint aggregates docs across:
  - Machinery HandoverDocumentation
  - ProcessArea HandoverDocumentationPA
  - Maintenance
  - All BOM submodels for discovered SKU list
  - Response now includes top-level `availableSkuIds`.
- Download endpoint supports:
  - `submodel` = `machinery` | `process-area` | `maintenance` | `bom` | `bom-{skuId}`
  - Legacy `bom` with `skuId` query is still supported.
  - Auth note: 401 from download = missing `X-API-Key` header, not a code bug. BaSyx attachment endpoint has no auth of its own.
  - Response behavior:
    - Proxies BaSyx `/attachment` bytes with `Content-Disposition: attachment; filename="..."` (better Swagger “Download” UX).
    - If BaSyx returns `content-type: application/json` for an attachment, server sniffs the payload:
      - If it starts with `%PDF` magic bytes → serves as `application/pdf`
      - Otherwise serves as `application/octet-stream`
  - Upload error recovery:
    - If BaSyx returns 404 because the target submodel does not exist, API attempts to create the missing submodel (`PUT /submodels/{b64(submodelId)}`) and then retries the file upsert + attachment upload.

### Document type routing (upload)
Valid `docType` values and their BaSyx destination:

| docType value | Routes to | idShort in BaSyx |
|---|---|---|
| `OperatingManual` | HandoverDocumentation (machinery or process-area) | `OperatingManual` |
| `SafetyDataSheet` | HandoverDocumentation | `SafetyDataSheet` |
| `Certifications` | HandoverDocumentation | `Certifications` |
| `Drawings` | HandoverDocumentation | `Drawings` |
| `SOP` | HandoverDocumentation | `SOP` |
| `VendorManual` | HandoverDocumentation | `VendorManual` |
| `Other` | HandoverDocumentation | `Other` |
| `MaintenanceDoc` | Maintenance submodel | `MaintenanceDoc` |
| `BOMSourceFile` | BOM submodel for selected SKU | `SourceFile` |

- Each idShort is a **single fixed slot** — uploading a second file of the same type **overwrites** the previous one (hard replace, not versioned). This is intentional: one active document per type = always the latest revision.
- The `_Meta` companion (`{idShort}_Meta`) is also overwritten on each upload.
- Download `idShort` param must match exactly the values in the table above.

### Dashboard vs vcpps-api upload field mapping (important)
- Dashboard upload (`dashboard/client` → `POST /api/uploaddocument`) sends:
  - `submodelId` (full BaSyx submodel ID string)
  - `idShort` (BaSyx element idShort)
  - `contentType` (optional override)
  - `file` + metadata fields (`docTitle`, `docVersion`, `effectiveDate`, `vendor`, `description`, `tags`, `uploadedBy`)
- `vcpps-api` upload (`POST /vcpps/{vcppsId}/documents/upload`) sends:
  - `docType` (enum) + optional `target` and `skuId`
  - Server derives `submodelId` + BaSyx `idShort` internally and then uploads file + metadata to BaSyx.
- BOM naming note:
  - External `docType` is `BOMSourceFile` but BaSyx element idShort is `SourceFile`.
  - Dashboard UI now maps `BOMSourceFile` → `SourceFile` when posting to `/api/uploaddocument`.

### Download parameter guide
| Document uploaded as | `submodel` param | `idShort` param |
|---|---|---|
| OperatingManual to machinery | `machinery` | `OperatingManual` |
| Any handover doc to process-area | `process-area` | same idShort |
| MaintenanceDoc | `maintenance` | `MaintenanceDoc` |
| BOMSourceFile for SKU1 | `bom-SKU1` | `SourceFile` |

`skuId` query param is optional when using `bom-{skuId}` path format (auto-extracted).

### Supporting updates
- Added dependencies in `vcpps-api`:
  - `multer`
  - `axios`
  - `form-data`
- Swagger docs were added for all three new endpoints in `vcpps-api/server.js`.
- `vcpps-api` tests pass after changes (`11/11`).

## Documentation Insights to Keep in Mind
From **BaSyx RBAC & Authorization**:
- Current stack has Keycloak + oauth2-proxy but BaSyx API-level RBAC is not fully enforced yet.
- Proposed role model: `basyx-reader`, `basyx-writer`, `basyx-creator`, `basyx-admin`.
- Machine clients (Node-RED, intelligence service, Marek module) should use client-credentials flow.
- Safe rollout sequence is critical to avoid breaking UI/Node-RED writes.

From **WALKTHROUGH — Audit/Version/vCPPS Structure**:
- BaSyx component inventory is fundamentally complete.
- Version modernization recommendation to milestone-08 family.
- Deterministic AAS IDs and hierarchy model are core for external integrators.
- vCPPS placeholder submodels and Node-RED runtime patching are intended architecture.
- Plant hierarchy traversal via references is the expected DotAAS-style pattern.

## Operational Notes
- Dashboard upload path currently lives at `client.tiemac.com` and is Keycloak-context dependent.
- New externalized document APIs now exist in `vcpps-api` (API key model) specifically to unblock Georgia Tech integration at `api.tiemac.com`.
- BOM upload through external API supports server-side fallback when `skuId` is omitted (single-SKU auto-selection).
- When BOM `skuId` is ambiguous (multiple SKUs), API returns `availableSkuIds` to guide client retry.

## Module Coverage (Explicit)
### `basyx-aas-web-ui` (`basyx-aas-web-ui/aas-web-ui`)
- Frontend app for BaSyx shell/submodel browsing and UI interactions.
- Stack: Vue 3 + Vite + TypeScript + Vuetify + Pinia + BaSyx TS SDK.
- Build/runtime in compose:
  - Built from `./basyx-aas-web-ui/aas-web-ui/Dockerfile`
  - Service name `aas-web-ui`, container `aas-ui`, exposed on `3000`
  - Uses environment paths for registry/repository endpoints (`AAS_REGISTRY_PATH`, `SUBMODEL_REGISTRY_PATH`, `AAS_REPO_PATH`, `SUBMODEL_REPO_PATH`).
- Test/tooling profile includes lint/type-check/unit/integration scripts in `package.json`.

### `dashboard` (`dashboard/client` + `dashboard/server`)
- `dashboard/client`:
  - Vue 3 + Vite TypeScript frontend with Keycloak client integration.
  - Calls backend through `/api/*` routing.
  - Includes simulation creation/listing and document upload/view modals.
- `dashboard/server`:
  - Express + Mongoose backend.
  - Key routes include simulation CRUD/history and `POST /uploaddocument`.
  - `uploaddocument` uses `multer` memory upload and proxies file + metadata to BaSyx.
- Dashboard remains the user-facing authenticated context where document upload originally lived.

### `vcpps-api` (`vcpps-api`)
- External integration API for partner/system-to-system use at `api.tiemac.com`.
- Auth model: API key via `X-API-Key`.
- Stack: Express + Mongoose + Swagger (`swagger-jsdoc`, `swagger-ui-express`).
- Uses same MongoDB (`vcpps`) and vcpps record identity (`payload.vcppsId`) as dashboard ecosystem.
- New document APIs are implemented in this module and included in Swagger.

### `docker-compose` (`docker-compose.yml`)
- Defines full multi-service platform topology:
  - Data: `mongo`, `influxdb`, `telegraf`
  - Core app: `dashboard`, `server`, `vcpps-api`, `intelligence`
  - BaSyx: `aas-env`, `aas-registry`, `sm-registry`, `aas-web-ui`, `databridge`
  - Security/Gateway: multiple `oauth2-*` proxy services + `keycloak`
  - Automation/monitoring: `nodered`, `grafana`, `mosquitto`
  - AI/Spark lane: `spark-api`, `spark-master`, `spark-worker`, `mistral`
- Important wiring:
  - `vcpps-api` gets `MONGO_URI`, `API_KEY`, `PORT=5000`
  - `dashboard/server` points to same MongoDB backend
  - `oauth2-vcpps` fronts `vcpps-api` upstream in deployment.

## Deep Operational Map (for low-token future sessions)
This section is intentionally detailed so future AI can avoid broad repo reads.

### 1) `dashboard` deep map
#### `dashboard/client` (Vue app)
- Boot file: `dashboard/client/src/main.ts`
  - Initializes Keycloak with `login-required`.
  - Calls `POST https://client.tiemac.com/api/verifyuser` after auth.
  - Stores `companyID`, `companyName`, and role-derived `user_role` in `localStorage`.
  - Injects keycloak globally (`$keycloak`).
- Router: `dashboard/client/src/router/index.ts`
  - Main routes: `/`, `/dashboard`, `/create-simulation`, `/view-simulation`, `/processes`, `/main-modules`, `/simulations`, `/visualizations`, `/advanced-simulations`, `/assets-administration-shell`.
- Document UI:
  - Upload modal: `dashboard/client/src/components/UploadDocumentModal.vue`
  - Viewer modal: `dashboard/client/src/components/DocumentViewerModal.vue`
  - Launch points: `dashboard/client/src/views/Dashboard.vue` and `dashboard/client/src/components/SimulationDocPanel.vue`.
- Important behavior:
  - Resolves document submodels using decoded `machinarySMID` suffix.
  - BOM requires SKU selection and routes to `BOM_{skuId}_{companyId}_{simName}`.
  - Viewer fetches BaSyx submodel-elements directly and reads `_Meta` SMC siblings for metadata.

#### `dashboard/server` (Express API)
- Entry point: `dashboard/server/index.js`.
- Middleware:
  - `express.json` / `urlencoded` with large body limits.
  - `multer.memoryStorage` for `uploaddocument`.
- Registered endpoints:
  - `POST /verifyuser`
  - `POST /decode`
  - `POST /saveuser`
  - `POST /savesimulation`
  - `POST /getsimulations`
  - `POST /getsimulation`
  - `POST /getsimulationsbycompany` (registered twice in file; same handler)
  - `POST /savesimulationdraft`
  - `POST /getsimulationdrafts`
  - `POST /getsimulationdraft`
  - `POST /deletesimulationdraft`
  - `POST /uploaddocument` (multipart)
- Core handler file: `dashboard/server/users/users.js`
  - `getsimulations` merges live status from `Vcpps.payload.status` into `SimulationHistory`.
  - `uploaddocument` proxies file + metadata to BaSyx and upserts `{idShort}_Meta`.
- Key Mongoose schemas:
  - `dashboard/server/models/SimulationHistory.js`
    - Contains `simulationSMID`, `machinarySMID`, `processAreaSMID`, `plcSMID`, `sensorSMID`, `actuatorSMID`,
      optional `vcppsPASMID`, `vcppsMachinarySMID`, draft fields, `simulationData`, `status`.
  - `dashboard/server/models/Vcpps.js`
    - `topic`, `payload`, `_socketId`, `_msgid`.

### 2) `vcpps-api` deep map
#### Runtime and auth
- Entry point: `vcpps-api/server.js`.
- Global middleware:
  - `requireApiKey` validates `X-API-Key` for all endpoints.
- Swagger:
  - Served at `/api-docs`
  - OpenAPI source is inline JSDoc annotations in `server.js`.

#### Data models in `server.js`
- `Users`, `Companies`, `Logos`, `Vcpps` with flexible schemas (`strict: false`) to match existing DB shape.

#### Endpoint inventory
- User/company discovery:
  - `GET /users`
  - `GET /user-context` (+ aliases `/tenant-context`, `/users-context`)
  - `GET /companies`
- vCPPS inventory/state:
  - `GET /vcpps-list`
  - `GET /vcpps-status/:vcppsId`
  - `PATCH /vcpps/:vcppsId` (status + aiControl)
- PLC rule APIs:
  - `GET /vcpps/:vcppsId/plc-rules/catalog`
  - `GET /vcpps/:vcppsId/plc-rules`
  - `PATCH /vcpps/:vcppsId/plc-rules/:ruleId`
- BP / AMBP APIs:
  - `GET /vcpps/:vcppsId/bp/catalog`
  - `GET /vcpps/:vcppsId/ambp/catalog`
  - `GET /vcpps/:vcppsId/bp`
  - `GET /vcpps/:vcppsId/ambp`
  - `PATCH /vcpps/:vcppsId/bp/:sku/:processAreaId/:machineId`
  - `PATCH /vcpps/:vcppsId/ambp/:sku/:processAreaId/:machineId`
- Georgia Tech document APIs (implemented):
  - `POST /vcpps/:vcppsId/documents/upload`
  - `GET /vcpps/:vcppsId/documents`
  - `GET /vcpps/:vcppsId/documents/:submodel/:idShort/download`

#### Document API implementation notes
- Base URL for BaSyx defaults to `https://basyx.tiemac.com` (override with `BASYX_BASE_URL` env var).
- Derivation logic:
  - Decode `payload.machinarySMID` first; fallback to decoded `payload.simulationSMID`.
  - Extract suffix `{companyId}_{simName}` and construct:
    - `HandoverDocumentation_{suffix}`
    - `HandoverDocumentationPA_{suffix}`
    - `Maintenance_{suffix}`
    - `BOM_{skuId}_{suffix}`
- BOM rule:
  - Upload: `skuId` optional only when exactly one SKU exists; otherwise API returns `400` + `availableSkuIds`.
  - Download: supports both `submodel=bom&skuId=...` and `submodel=bom-{skuId}`.
- External routing rule:
  - Non-BOM uploads can target machinery (default) or process-area via `target`.
- Metadata behavior:
  - Upload writes File element + attachment + `_Meta` collection with title/version/effectiveDate/uploader/vendor/description/tags/contentType.
- `resolveDocTypeRoute()` in `server.js`:
  - `maintenance`/`maintenancedoc` → `{ route: 'maintenance', idShort: 'MaintenanceDoc' }`
  - `bom`/`bomsourcefile`/`bomfile` → `{ route: 'bom', idShort: 'SourceFile' }` (requires skuId)
  - anything else → `{ route: 'machinery', idShort: sanitizeIdShort(docType) }` (free-text, becomes the BaSyx element idShort)
- Swagger `docType` enum (renders as dropdown in Swagger UI): `[OperatingManual, SafetyDataSheet, Certifications, Drawings, SOP, VendorManual, Other, MaintenanceDoc, BOMSourceFile]`

#### `vcpps-api` dependencies that matter
- `express`, `mongoose`, `swagger-jsdoc`, `swagger-ui-express`
- `multer`, `axios`, `form-data` (required for new document APIs)

### 3) `basyx-aas-web-ui` deep map
#### App bootstrap
- Entry point: `basyx-aas-web-ui/aas-web-ui/src/main.ts`
  - Creates Vue app + Pinia + Vuetify.
  - Loads plugin components dynamically from:
    - `components/Plugins/Submodels/**/*.vue`
    - `components/Plugins/SubmodelElements/**/*.vue`
    - `UserPlugins/**/*.vue`
  - Registers plugins by `semanticId`.

#### Router and navigation behavior
- Router file: `basyx-aas-web-ui/aas-web-ui/src/router.ts`
- Static routes include:
  - `/aasviewer`, `/aaseditor`, `/aassmviewer`, `/smviewer`, `/smeditor`,
  - `/aaslist`, `/submodellist`, `/visu`, `/componentvisualization`, `/about`.
- Dynamic module routes are auto-generated from `src/pages/modules`.
- Route guards handle:
  - Start-page resolution via environment store.
  - Mobile/desktop route gating.
  - Single-AAS mode behavior.
  - Query persistence (`aas`, `path`, `ignorePreConfAuth`).
  - Fetch/validate selected AAS and SME from URL query.
  - OAuth2 callback handling and token exchange per infrastructure.

#### Why this matters for changes
- Most behavior changes in this app are routed through:
  - `router.ts` for navigation/query/auth flow
  - stores (`NavigationStore`, `EnvironmentStore`, `InfrastructureStore`, `AASDataStore`)
  - composables under `src/composables` for repository interactions and auth.

### 4) `docker-compose.yml` deep map
#### Core app services
- `dashboard` (frontend)
- `server` (dashboard backend, port 4000)
- `vcpps-api` (port 5000 internal, exposed through proxy)
- `intelligence` (talks to `vcpps-api` via `VCPPS_API_URL`)

#### BaSyx lane
- `aas-env` (`eclipsebasyx/aas-environment:2.0.0-milestone-08`)
- `aas-registry` (`aas-registry-log-mongodb:2.0.0-milestone-08`)
- `sm-registry` (`submodel-registry-log-mongodb:2.0.0-milestone-08`)
- `aas-web-ui` built from local `basyx-aas-web-ui/aas-web-ui`
- `databridge` (`1.0.0-milestone-05`)

#### Auth/access proxies
- `oauth2-*` services front multiple upstreams:
  - `mongo`, `influxdb`, `streamsheets`, `nodered`, `aas`, `intelligence`, `vcpps`, `llm`, `spark-master`.
- `keycloak` service is present (`26.5.3`) for OIDC.

#### Data and telemetry
- `mongo`, `influxdb`, `telegraf`, `grafana`, `mosquitto`.

#### Spark/AI lane
- `spark-api`, `spark-master`, `spark-worker`, `mistral`, with `sparknet` external network.

#### High-value env wiring for API work
- `server`:
  - `PORT=4000`
  - `MONGO_URI=.../vcpps`
- `vcpps-api`:
  - `MONGO_URI=.../vcpps`
  - `API_KEY=...`
  - `PORT=5000`
- `intelligence`:
  - `VCPPS_API_URL=http://vcpps-api:5000`
  - `API_KEY=...`

## Fast edit guide (where to change what)
- New external partner API endpoint: `vcpps-api/server.js`
- Dashboard internal API endpoint: `dashboard/server/index.js` + `dashboard/server/users/users.js`
- Dashboard UI workflow/button/modal: `dashboard/client/src/views/Dashboard.vue` + `dashboard/client/src/components/*Modal.vue`
- AAS UI routing/nav/auth flow: `basyx-aas-web-ui/aas-web-ui/src/router.ts`
- Service URL/env/container wiring: `docker-compose.yml`

---

## Recent Code Fixes (not in Walkthrough PDF)

### 1. `resolveSubmodelIds()` — Dashboard.vue
Critical function used by both `openUploadModal` and `openViewModal`. Decodes `machinarySMID` stored in SimulationHistory to derive all submodel IDs without relying on `companyID` (which could be null in older records).
```js
function resolveSubmodelIds(sim) {
  const MACHINERY_PREFIX = 'https://tiemaccorporation.com/ids/Submodel/Machinery_';
  const BASE_URL = 'https://tiemaccorporation.com/ids/Submodel/';
  if (sim.machinarySMID) {
    const b64 = sim.machinarySMID.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = atob(b64 + '='.repeat((4 - b64.length % 4) % 4));
    if (decoded.startsWith(MACHINERY_PREFIX)) {
      const suffix = decoded.slice(MACHINERY_PREFIX.length); // '{companyId}_{simName}'
      return {
        machinerySmId:   BASE_URL + 'HandoverDocumentation_' + suffix,
        processAreaSmId: BASE_URL + 'HandoverDocumentationPA_' + suffix,
        maintenanceSmId: BASE_URL + 'Maintenance_' + suffix,
        companyId: suffix.slice(0, suffix.indexOf('_')),
        simName:   suffix.slice(suffix.indexOf('_') + 1),
      };
    }
  }
  // Fallback: use companyID + simulationName directly
  const companyId = sim.companyID || '';
  const simName = sanitizeString(sim.simulationName);
  const base = (s) => companyId && simName ? BASE_URL + s + '_' + companyId + '_' + simName : null;
  return { machinerySmId: base('HandoverDocumentation'), processAreaSmId: base('HandoverDocumentationPA'), maintenanceSmId: base('Maintenance'), companyId, simName };
}
```

### 2. Live status merge — `dashboard/server/users/users.js` `getsimulations`
NodeRED updates `status` in the `Vcpps` collection. `SimulationHistory` defaults `status` to `'created'`. Fix merges Vcpps live status into SimulationHistory rows:
```js
const vcppsStatusMap = {};
for (const r of legacyRaw) {
  if (r.payload?.simulationSMID && r.payload?.status)
    vcppsStatusMap[r.payload.simulationSMID] = r.payload.status;
}
const currentWithStatus = current.map(r => {
  const obj = r.toObject();
  return { ...obj, status: vcppsStatusMap[r.simulationSMID] || obj.status };
});
res.status(200).json([...currentWithStatus, ...legacy]);
```

### 3. `SimulationDocPanel.vue` — reusable simulation document panel
`dashboard/client/src/components/SimulationDocPanel.vue`
- Fetches user's simulations via `getsimulations`, filters legacy ones
- Shows table with Upload Doc + View Docs buttons per simulation
- Embeds both `UploadDocumentModal` and `DocumentViewerModal`
- Used in: `Processes.vue`, `MainModules.vue`, `AIModelling.vue`

### 4. BaSyx Web UI Upload button fix
`basyx-aas-web-ui/aas-web-ui/src/components/AppNavigation/AASListDetails.vue`
- Changed `v-if="singleAas && !isMobile"` → `v-if="!isMobile"`
- `singleAas` (`envStore.getSingleAas`) is `false` in normal multi-shell browser mode, which was hiding the Upload Doc button entirely

### 5. `DocumentViewerModal.vue` first-click fix
- Changed `watch(() => props.show, handler)` → `watch(() => props.show, handler, { immediate: true })`
- Without `immediate`, the modal (mounted with `show=true` via `v-if`) never triggered `loadDocuments()` on first open

### 6. `CreateSimulation.vue` companyID consistency fix (line 4588)
- Changed `"companyID": localStorage.getItem("companyID")` → `"companyID": _companyId`
- `_companyId` is the same variable (with `|| 'unknown'` fallback) used to build all BaSyx AAS IDs, ensuring MongoDB always stores a value that matches BaSyx

---

## Full AAS Shell ID Scheme (from Walkthrough Part 3)

All shells and submodels use `_companyId = localStorage.getItem("companyID") || 'unknown'` and `_simName = sanitizeString(processName)` (alphanumeric only).

| Shell | ID |
|---|---|
| FrontEndSimulationConfig AAS | `https://tiemaccorporation.com/ids/SimulationAAS/{companyId}_{simName}` |
| ProcessAreaAAS | `https://tiemaccorporation.com/ids/ProcessAreaAAS/{companyId}_{simName}` |
| MachineryAAS | `https://tiemaccorporation.com/ids/MachineryAAS/{companyId}_{simName}` |
| CompanyAAS | `https://tiemaccorporation.com/ids/CompanyAAS/{companyId}` |
| UsersAAS | `https://tiemaccorporation.com/ids/UsersAAS/{userId}` |

| Submodel | ID |
|---|---|
| ProcessAreas | `https://tiemaccorporation.com/ids/Submodel/PA_{companyId}_{simName}` |
| Sensors | `https://tiemaccorporation.com/ids/Submodel/Sensors_{companyId}_{simName}` |
| Actuators | `https://tiemaccorporation.com/ids/Submodel/Actuators_{companyId}_{simName}` |
| Machinery | `https://tiemaccorporation.com/ids/Submodel/Machinery_{companyId}_{simName}` |
| SimConfig | `https://tiemaccorporation.com/ids/Submodel/SimConfig_{companyId}_{simName}` |
| PLC | `https://tiemaccorporation.com/ids/Submodel/PLC_{companyId}_{simName}` |
| CompanyProfile | `https://tiemaccorporation.com/ids/Submodel/CompanyProfile_{companyId}` |
| Users | `https://tiemaccorporation.com/ids/Submodel/Users_{userId}` |
| PlantHierarchy | `https://tiemaccorporation.com/ids/Submodel/PlantHierarchy_{companyId}` |
| Nameplate | `https://tiemaccorporation.com/ids/Submodel/Nameplate_{companyId}_{simName}` |
| TechnicalData | `https://tiemaccorporation.com/ids/Submodel/TechnicalData_{companyId}_{simName}` |
| ContactInformation | `https://tiemaccorporation.com/ids/Submodel/ContactInformation_{companyId}_{simName}` |
| HandoverDocumentation | `https://tiemaccorporation.com/ids/Submodel/HandoverDocumentation_{companyId}_{simName}` |
| HandoverDocumentationPA | `https://tiemaccorporation.com/ids/Submodel/HandoverDocumentationPA_{companyId}_{simName}` |
| Maintenance | `https://tiemaccorporation.com/ids/Submodel/Maintenance_{companyId}_{simName}` |
| SKUs | `https://tiemaccorporation.com/ids/Submodel/SKUs_{companyId}_{simName}` |
| vCPPS ProcessArea | `https://tiemaccorporation.com/ids/Submodel/vCPPS_PA_{companyId}_{simName}` |
| vCPPS Machinery | `https://tiemaccorporation.com/ids/Submodel/vCPPS_M_{companyId}_{simName}` |
| BOM per SKU | `https://tiemaccorporation.com/ids/Submodel/BOM_{skuId}_{companyId}_{simName}` |

**`SimulationHistory` stores these as base64url-encoded fields:** `machinarySMID`, `simulationSMID`, `sensorSMID`, `actuatorSMID`, `processAreaSMID`, `plcSMID`, `vcppsPASMID`, `vcppsMachinarySMID`.

---

## MachineryAAS Scaffold Submodels (from Walkthrough Part 6)

Six submodels built by `buildAASPackage()` in `CreateSimulation.vue` and attached to MachineryAAS:

| Submodel | idShort | Key fields |
|---|---|---|
| Nameplate | `Nameplate` | ManufacturerName, ManufacturerProductDesignation, SerialNumber, YearOfConstruction, HardwareVersion, SoftwareVersion |
| TechnicalData | `TechnicalData` | MaxOperatingTemperature, NominalVoltage, RatedPower, Weight (xs:double) |
| ContactInformation | `ContactInformation` | SupplierName, SupplierEmail, SupplierPhone |
| HandoverDocumentation | `HandoverDocumentation` | File elements for docs — upload target for non-maintenance, non-BOM docs |
| Maintenance | `Maintenance` | LastServiceDate, NextServiceDate, ServiceIntervalDays, MaintenanceHistory (SMC) |
| SKUs | `SKUs` | One SMC per SKU with name, volume, cycleTime — top-level on MachineryAAS |

vCPPS submodels on MachineryAAS (`vCPPS_M`): `BPProfiles`, `AMBP`, `OperatingEnvelope`, `SafetyEnvelope`, `HealthMonitoring`, `ModelCard` — all start empty, filled by Marek's module.

vCPPS submodels on ProcessAreaAAS (`vCPPS_PA`): `WIPBin`, `FinishedWorkBin`, `AreaOperatingEnvelope`, `AreaSafetyEnvelope` — all start empty, `WIPBin`/`FinishedWorkBin` updated at runtime by Node-RED.

---

## PlantHierarchy and Intelligence Layer Traversal (from Walkthrough Part 5 + Part 10)

PlantHierarchy submodel on CompanyAAS contains ReferenceElements:
- `FrontEndSimulationConfig` → SimulationAAS shell ID
- `ProcessAreas` → collection of ReferenceElements to ProcessAreaAAS shell IDs
- `Machines` → collection of ReferenceElements to MachineryAAS shell IDs

**Two-pass traversal pattern for Intelligence Layer:**
1. `GET https://aasreg.tiemac.com/shell-descriptors` → find CompanyAAS by `id` containing `CompanyAAS/{companyId}`
2. `GET https://basyx.tiemac.com/shells/{b64(CompanyAAS_ID)}/submodel-refs` → find PlantHierarchy ref
3. `GET https://basyx.tiemac.com/submodels/{b64(PlantHierarchy_SM_ID)}` → read ProcessAreas + Machines refs
4. For each MachineryAAS: fetch Sensors, Actuators, PLC, Nameplate, TechnicalData, Maintenance, SKUs, `vCPPS_M`
5. For each ProcessAreaAAS: fetch ProcessAreas, `vCPPS_PA`

---

## Node-RED vCPPS Runtime PATCH (from Walkthrough Part 9)

Node-RED "Prepare vCPPS BaSyx PATCHes" function node reads `vcppsMachinarySMID` and `vcppsPASMID` from global context and fires individual PATCHes to BaSyx `/$value` endpoints:

- `vCPPS_M` → `HealthMonitoring.HealthScore`, `HealthMonitoring.AnomalyScore`, `HealthMonitoring.MaintenanceAlert`
- `vCPPS_PA` → `WIPBin.WIP_{skuId}.quantity`, `FinishedWorkBin.FW_{skuId}.quantity`

Node naming convention matters: WIPBin entries must be named `WIP_{sanitized_sku_id}` and FinishedWorkBin entries `FW_{sanitized_sku_id}` so Node-RED PATCH paths resolve correctly.

---

## Sensors / Actuators / Machinary hierarchy in BaSyx (current)

The AAS Submodel IDs are unchanged (still deterministic per `{companyId}_{simName}`), but the **internal SubmodelElementCollection tree** for Sensors/Actuators/Machinary is now nested:

```
Sensors (Submodel)
└── P1
    └── M1
        └── S1
            └── SKU1
                └── currentValue, from, to, ...

Actuators (Submodel)
└── P1
    └── M1
        └── A1
            └── SKU1
                └── currentValue, from, to, ...

Machinary (Submodel)
└── P1
    └── M1
        └── SKU1
            └── capacity, name, ...
```

### Why this exists
- Fixes duplicate asset ids across locations: `S1` can exist under multiple PAs/machines without collisions because each path is unique.
- Matches how Marek expects to browse assets in the BaSyx UI: click `P1 → M1 → S1`.

### What changes in MongoDB (`SimulationHistory`)
- The **document shape is unchanged** (`skuTypes → productionAreas → sensors/actuators/machinaries`).
- The **`.id` values** stored for process areas, machines, sensors, and actuators are **hierarchical and globally unique**:
  - Process area ids: `P1`, `P2`, ...
  - Machine ids: `P1M1`, `P1M2`, `P2M1`, ...
  - Sensor ids: `P1M1S1`, `P1M1S2`, `P1M2S1`, ... (per-machine counter resets)
  - Actuator ids: `P1M1A1`, `P1M1A2`, `P1M2A1`, ...
  - SKU ids: `SKU1`, `SKU2`, ... (via `getNextNumericId`)
  - PLC ids: `PLC1`, `PLC2`, ... (via `getNextNumericId`)
- **BaSyx UI** still shows nested local idShorts (`P1 → M1 → S1`) — builders extract the local part (`M1`, `S1`) from the full stored id when emitting SMCs.
- **ID assignment runs on every process-area save, draft save, simulation submit, and draft load** via `assignHierarchicalIdsToProductionArea()` / `normalizeAllSkuTypeHierarchicalIds()` in `CreateSimulation.vue`. Legacy drafts with bad ids (e.g. `P1S1`, flat `S1`) are re-numbered automatically.
- **Frontend scaffolding** displays the full hierarchical id to the user after save (e.g. `P1M1S1 — Temperature Sensor`). Before save, the modal shows a preview of the id that will be assigned.
- **Node-RED** `format-outputs` derives BaSyx PATCH paths as `P1.M1.S1.SKU1.currentValue` using `localMachineId` / `localSensorId` helpers on the full stored ids.

## Marek API Reference Summary (from Walkthrough Part 10)

BaSyx base: `https://basyx.tiemac.com` (no API key currently required).
All IDs in URL paths must be base64url-encoded: `btoa(id).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')`.
Nested idShort paths use dot separator: e.g. `BPProfiles.BP_001.triggerCondition`.

**Step 1 — Discover vCPPS submodel IDs:**
Compute deterministically: `vCPPS_M_{companyId}_{simName}` and `vCPPS_PA_{companyId}_{simName}`.
Or read from `GET /vcpps-list` response fields `vcppsMachinarySMID` / `vcppsPASMID`.

**Step 2 — Read scaffold before creating BP entries:**
- `GET /submodels/{b64(Sensors_SM_ID)}` — sensor elements at S1, S2, etc.
- `GET /submodels/{b64(Actuators_SM_ID)}` — actuator elements at A1, A2, etc.
- `GET /submodels/{b64(PLC_SM_ID)}` — PLC submodel
- `GET /submodels/{b64(SKUs_SM_ID)}` — SKU collections

**Step 3 — Create BP entry:**
`POST /submodels/{b64(vCPPS_M_SM_ID)}/submodel-elements/BPProfiles`
Body: SMC with idShort `BP_001` containing:
- `sensorRef` (ReferenceElement → Sensors submodel, nested path `P1.M1.S1`)
- `actuatorRef` (ReferenceElement → Actuators submodel, nested path `P1.M1.A1`)
- `plcRef` (ReferenceElement → PLC submodel)
- String properties: `triggerCondition`, `expectedResponse`, `failureInterpretation`, `associatedMachineMode`, `associatedSKUCondition`
- Double properties: `delayDebounce`, `acceptableRangeMin`, `acceptableRangeMax`

Update single property: `PATCH .../BPProfiles.BP_001.triggerCondition/$value` body: `"P1.M1.S1.SKU1.currentValue > 85"`

### IMPORTANT (current Sensors/Actuators runtime PATCH path)
Node-RED publishes sensor/actuator current value updates using the nested hierarchy:
- Sensor path: `P1.M1.S1.SKU1.currentValue`
- Actuator path: `P1.M1.A1.SKU1.currentValue`

**Step 4 — Create AMBP entry:**
`POST /submodels/{b64(vCPPS_M_SM_ID)}/submodel-elements/AMBP`
Body: SMC `AMBP_001` with `bpRef_1` (ReferenceElement → BPProfiles.BP_001) + string properties: `machineMode`, `behaviorSignature`, `anomalyState`, `optimizationRule`, `crossVariableRelationship`, `skuRecipeContext`.
Rule: AMBP references BP entries, never sensors directly.

**Step 5 — OperatingEnvelope:**
`PUT .../submodel-elements/OperatingEnvelope` — full SMC with double properties: SpeedMin/Max/Nominal, ThroughputMin/Max, CycleTimeMin/Max, TemperatureMin/Max, PressureMin/Max, FlowMin/Max, VibrationLimit, QualityWindowMin/Max + `SKUSpecificRanges` (empty SMC).
Or patch individual: `PATCH .../OperatingEnvelope.SpeedMax/$value` body: `150.0`

**Step 6 — SafetyEnvelope:**
`POST .../submodel-elements/SafetyEnvelope.Interlocks` — SMC `IL_001` with string: `condition`, `action`; int: `priority`.
Same pattern for `EStopConditions`, `ShutdownThresholds`, `OperatorOverrides`, `LockoutStates`, `UnsafeCombinations`.
Set tags: `PATCH .../SafetyEnvelope.ComplianceTags/$value` body: `"ISO 13849, EN 62061"`

**Step 7 — HealthMonitoring initial values:**
`PUT .../submodel-elements/HealthMonitoring` — full SMC with: `HealthScore` (double, 100), `AnomalyScore` (double, 0), `WearIndicator` (string, "normal"), `MaintenanceAlert` (boolean, false), `PredictedFailureState`, `Criticality`, `LastServiceTimestamp` (dateTime), `FaultCodeHistory` (empty SMC), `SensorDriftIndicators` (empty SMC).
Node-RED owns HealthScore/AnomalyScore/MaintenanceAlert at runtime. Marek owns the rest.

**Step 8 — ModelCard:**
`PUT .../submodel-elements/ModelCard` — SMC with string properties: `ModelName`, `Version`, `Purpose`, `TrainingDataSource`, `TrainingWindow`, `Assumptions`, `Limitations`, `InputFeatures`, `OutputMeaning`, `ValidationStatus`, `ApprovalStatus`, `Owner`; dateTime: `DeploymentTimestamp`.

**Step 9 — WIPBin / FinishedWorkBin entries:**
`POST /submodels/{b64(vCPPS_PA_SM_ID)}/submodel-elements/WIPBin`
Body: SMC `WIP_SKU1` with `skuRef` (ReferenceElement → SKUs.SKU1) + properties: `lotBatchId`, `quantity` (double, 0), `unitOfMeasure`, `bufferLocation`, `queueOrder` (int), `residenceTime`, `holdReleaseStatus` (default "release"), `qualityState`.
Use `WIP_{sanitized_sku_id}` — must match Node-RED PATCH path `WIPBin.WIP_{skuId}.quantity`.

Same pattern for `FinishedWorkBin`: SMC `FW_{sanitized_sku_id}` with `skuRef`, `completedLotBatch`, `productionTimestamp`, `quantity`, `unitOfMeasure`, `dispositionStatus`, `transferDestination`, `qualityReleaseState`.
Node-RED runtime PATCHes: `PATCH .../WIPBin.WIP_SKU1.quantity/$value` body: `47.0` — Marek should NOT duplicate this.

---

## Post-MVP Items (deliberately not implemented)
- **One-time migration script** for existing random-ID simulations to gain vCPPS submodels — operational risk, not in client scope
- **CORS hardening** — replace wildcard `*` in aas-env.properties, aas-registry.yml, sm-registry.yml with explicit origins once all consuming services are known
- **BaSyx RBAC/Authorization** — `aas.authorization` commented out in aas-env.properties; requires Keycloak client registration + role policy decisions; enabling incorrectly locks out all current access


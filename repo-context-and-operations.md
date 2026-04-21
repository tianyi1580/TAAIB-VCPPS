# TAAIB-vCPPS — Working Context (Code + Docs)

## Last updated
- Date: 2026-04-21
- Includes Georgia Tech document API usability updates in `vcpps-api`:
  - BOM `skuId` fallback handling
  - `target` support for non-BOM uploads
  - `availableSkuIds` in list response
  - `bom-{skuId}` download path support
  - Swagger and integration test updates (`11/11` passing)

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
- Upload targeting:
  - Non-BOM uploads support optional `target` = `machinery` | `process-area`.
  - Default remains `machinery` for backward compatibility.
- List endpoint aggregates docs across:
  - Machinery HandoverDocumentation
  - ProcessArea HandoverDocumentationPA
  - Maintenance
  - All BOM submodels for discovered SKU list
  - Response now includes top-level `availableSkuIds`.
- Download endpoint redirects to BaSyx attachment URL and supports:
  - `submodel` = `machinery` | `process-area` | `maintenance` | `bom` | `bom-{skuId}`
  - Legacy `bom` with `skuId` query is still supported.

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


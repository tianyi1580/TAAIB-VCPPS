# TAAIB-vCPPS — Claude Session Context
> Paste this file content at the start of a new Claude Code session to restore full context.

---

## Project Overview
Manufacturing digital twin platform for **Tiemac / Dr. Michael Treasure**.
- Platform name: TAAIB-vCPPS
- Git repo: `d:\TAAIB-vCPPS`, branch: `feature/basyx-update`
- Main branch for CI/CD: `main`
- GitLab CI pipeline triggers on `main`, deploys to 3 servers via runner tags

**Team:**
- Zayn — developer working with Claude
- Marek Halaczek — senior dev (joined recently), owns `vcpps-api` module

---

## Infrastructure — 3 Servers

| Server | GitLab tag | Key services |
|---|---|---|
| web-server | web-server | keycloak, aas-env, aas-registry, sm-registry, aas-web-ui, databridge, dashboard, server, oauth2-*, intelligence |
| application-server | application-server | nginxapp, mosquitto, grafana, nodered, streamsheets, spark-master, spark-api |
| database-server | database-server | mongodb, influxdb, telegraf |

**Production deploy command:**
```bash
docker compose -f docker-compose.yml -f overrides/webserver/docker-compose.override.yml up -d --build dashboard server aas-env aas-registry sm-registry aas-web-ui
```

**Local dev command:**
```bash
cd d:/TAAIB-vCPPS
docker compose -f docker-compose.yml -f overrides/local/docker-compose.override.yml up -d --build dashboard server aas-env aas-registry sm-registry aas-web-ui
```
Local override file: `overrides/local/docker-compose.override.yml` — only difference is `server` MONGO_URI points to local mongo container instead of `45.17.104.83`.

---

## Public URLs (production)
| Service | URL | Port |
|---|---|---|
| Dashboard | https://client.tiemac.com | 443 |
| BaSyx AAS UI | https://aas.tiemac.com | 3000→443 |
| BaSyx AAS Env | https://basyx.tiemac.com | 8081→443 |
| AAS Registry | https://aasreg.tiemac.com | |
| SM Registry | https://smreg.tiemac.com | |
| Keycloak | https://keycloak.tiemac.com | 8080 |
| Node-RED | https://nodered.tiemac.com | |
| vcpps-api | https://api.tiemac.com | 5000 |

---

## Tech Stack

- **Frontend:** Vue 3 + Pinia + Vite + TypeScript + Tailwind
- **Backend:** Node.js/Express (`dashboard/server/`)
- **Database:** MongoDB (collections: `vcpps`, `simulationhistories`, `companies`, `users`)
- **BaSyx:** Eclipse BaSyx V2 milestone-08 (AAS Environment, AAS Registry, Submodel Registry)
- **AAS Standard:** DotAAS V3, BaSyx V2 API
- **Auth:** Keycloak 26.5.3, realm=`TAAIBRealm`
- **BaSyx AAS Web UI:** Cloned open-source Vue 3 app at `basyx-aas-web-ui/` (no longer has its own .git — tracked in main repo)
- **Simulation runtime:** Node-RED (flows.json baked into Docker image)

---

## Keycloak
- Realm: `TAAIBRealm`
- Confidential client: `taaib-vcpps` (secret: `28ClHN4XBXvfDKN1S9d0lTrHwA8TLHLZ`)
- Public client: `taaib-vcpps-public`
- Internal URL: `http://keycloak:8080`
- Public URL: `https://keycloak.tiemac.com`
- Frontend config: `dashboard/client/src/auth/keycloak.ts`

---

## BaSyx AAS ID Conventions (deterministic)

All IDs follow pattern: `https://tiemaccorporation.com/ids/{Type}/{companyId}_{simName}`

| Shell/Submodel | ID pattern |
|---|---|
| SimulationAAS | `.../SimulationAAS/{companyId}_{simName}` |
| ProcessAreaAAS | `.../ProcessAreaAAS/{companyId}_{simName}` |
| MachineryAAS | `.../MachineryAAS/{companyId}_{simName}` |
| CompanyAAS | `.../CompanyAAS/{companyId}` |
| UsersAAS | `.../UsersAAS/{userId}` |
| CompanyProfile SM | `.../Submodel/CompanyProfile_{companyId}` |
| Sensors SM | `.../Submodel/Sensors_{companyId}_{simName}` |
| (etc.) | |

**Legacy shells** (created before deterministic IDs): have random IDs with no underscore suffix — e.g. `.../SimulationAAS/69b0024381090138e37b8376` (just companyId, no simName).

**base64url encoding** for BaSyx URL path segments:
```js
btoa(id).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
```

---

## Key Files & Their Purpose

### docker-compose.yml
- All services defined here
- `aas-web-ui` now uses `build: ./basyx-aas-web-ui/aas-web-ui` (custom image `tiemac/aas-gui:custom`) — NOT the official eclipsebasyx image
- `server` MONGO_URI points to production MongoDB at `45.17.104.83`

### dashboard/client/src/views/CreateSimulation.vue (~4400 lines)
The main simulation creation wizard. Key sections:
- **Step 0** (line ~44): Simulation Name, Description, Production Time, Multiplier, Production Target
- **`formData`** (line ~2354): reactive form state including `simulationDescription`
- **`onMounted`** (line ~1543): if `?smid=` query param present, loads existing simulation from API
- **`handleSubmit`** (line ~3304): validates → duplicate name check → edit warning → BaSyx upsert → Node-RED → savesimulation → navigate to dashboard
- **`buildAASPackage`** (line ~3848): builds full AAS/submodel JSON package
- **BaSyx upsert** (line ~4230): `upsertShell` + `upsertSubmodel` — POST first, if 409 then PUT

**Recent features added:**
1. `simulationDescription` field (textarea, 3000 char max) on Step 0
2. Simulation picker popout (`showSimPicker`) — opens when no `?smid=`, shows all company sims
3. Edit warning banner + confirm dialog (`loadedFromExisting`, `isDirty`)
4. Duplicate name guard (checks `existingSimNames` on submit)
5. Auto-navigate to `/dashboard` after successful save
6. `watch` imported from Vue, watches declared AFTER all refs (line ~2368) to avoid TDZ crash

### dashboard/client/src/views/Dashboard.vue
- **AAS Shell Browser** section: groups simulations into 📦 Simulations / 📁 Legacy / 🏢 Company & Users
- `currentSimulations` computed — filters `!isLegacy`
- `legacySimulations` computed — filters `isLegacy`
- `buildAasLinks(s)` — for current sims: 3 links (SimConfig, ProcessArea, Machinery). For legacy: 1 link (SimConfig only)
- `goToSimulation(smid)` — navigates to `/create-simulation?smid=...`
- `fetchSimulationHistory()` — calls `getsimulations` API

### dashboard/server/users/users.js
Key endpoints:
- `POST /getsimulations` — returns `SimulationHistory` records for user + legacy `Vcpps` records (field-normalised, `_isLegacy: true`)
- `POST /getsimulation` — fetches single sim by smid from `SimulationHistory`
- `POST /savesimulation` — saves new `SimulationHistory` record
- `POST /getsimulationsbycompany` — returns all company sims (name, description, userID, createdAt) for picker popout

### dashboard/server/models/SimulationHistory.js
Fields: `userID`, `companyID`, `simulationName`, `simulationDescription`, `sensorSMID`, `actuatorSMID`, `simulationSMID`, `companySMID`, `plcSMID`, `processAreaSMID`, `machinarySMID`, `vcppsPASMID`, `vcppsMachinarySMID`, `multiplier`, `metadata`, `simulationData`, `productionTime`, `target`, `productionTarget`, `plcs`, `status` (default: `'created'`), `createdAt`/`updatedAt` (via `{ timestamps: true }`)

### basyx-aas-web-ui/aas-web-ui/src/components/AppNavigation/AASList.vue
Shell grouping logic added:
- `SIM_TYPES` = Set of `['SimulationAAS', 'ProcessAreaAAS', 'MachineryAAS']`
- `COMPANY_USER_TYPES` = Set of `['CompanyAAS', 'UsersAAS']`
- `classifyShell(shell)` — parses ID, returns `simulation` / `company-user` / `legacy`
  - If suffix has no underscore → `legacy` (old random-ID shell)
- `buildGroupedList(flatList)` — returns flat array with header sentinels `{ _isHeader: true, _label: '...' }`
- Template: `v-if="item._isHeader"` renders group header div, `v-else-if` renders shell item
- Three sections: `📦 Simulations` → `📁 Legacy Shells` → `🏢 Company & Users`

### basyx/aas-env.properties
BaSyx authorization is currently **disabled** (commented out). RBAC implementation deferred — needs Keycloak resource server client + realm roles + rbac_rules.json. Do not enable without Marek.

### .gitignore additions
```
/basyx-aas-web-ui/aas-web-ui/node_modules/
/basyx-aas-web-ui/aas-web-ui/dist/
```

---

## BaSyx API Behaviour (V2 milestone-08)
- `POST /shells` — create new shell (201 success, 409 if ID exists)
- `PUT /shells/{base64urlId}` — update existing shell (204 success, 404 if not found)
- `POST /submodels` — create submodel
- `PUT /submodels/{base64urlId}` — update submodel
- **Upsert pattern:** POST first → if 409 → PUT (never use PUT alone for new shells)

---

## MongoDB Collections

| Collection | Purpose |
|---|---|
| `simulationhistories` | Permanent record of every simulation (new format) |
| `vcpps` | Live state from Node-RED (old format, field: `payload.userId`) |
| `companies` | Company records |
| `users` | User records |

**Vcpps vs SimulationHistory field names:**
- Vcpps payload uses: `userId`, `companyId` (lowercase i/d)
- SimulationHistory uses: `userID`, `companyID` (uppercase ID)
- Backend normalises Vcpps records when returning from `getsimulations`

---

## What's Done in feature/basyx-update (uncommitted changes exist)

### Committed:
- docker-compose.yml — aas-web-ui builds from source
- .gitignore — basyx-aas-web-ui node_modules/dist ignored
- basyx-aas-web-ui/ — full source tracked (inner .git removed)
- overrides/local/ — local dev docker override

### Uncommitted (need `git add` + commit before push):
- `dashboard/client/src/views/CreateSimulation.vue`
- `dashboard/client/src/views/Dashboard.vue`
- `dashboard/server/users/users.js`

### Commit message to use:
```
fix: watch TDZ crash, legacy sim fields, simulation picker and description features

- Add watch to Vue imports, move watch() calls after all ref declarations (fixes TDZ crash blanking Create Simulation page)
- Normalise Vcpps payload field names (userId→userID, companyId→companyID) for legacy sim display
- buildAasLinks: show single link for legacy sims, full 3 links for current
- simulationDescription field (textarea 3000 char) on Step 0
- Simulation picker popout on page load (company-wide, sortable, searchable)
- Edit warning banner + confirm dialog when modifying existing simulation
- Duplicate simulation name guard on submit
- Auto-navigate to dashboard after successful simulation save
- POST-first upsert for BaSyx shells/submodels (fixes 404 on new sim creation)
- getsimulationsbycompany backend endpoint
- SimulationHistory: add simulationDescription, status fields, timestamps
```

---

## Pending / Not Yet Done

### RBAC (deferred — do with Marek)
- Keycloak: create `basyx-resource-server` client, 4 realm roles (basyx-reader/writer/creator/admin), service account clients for nodered, intelligence, marek-module
- BaSyx: update `basyx/aas-env.properties` authorization properties, create `rbac_rules.json`
- AAS Web UI: add KEYCLOAK_URL/REALM/CLIENT_ID env vars
- Node-RED: client credentials token management function node
- Safe rollout sequence: Keycloak → AAS Web UI env vars → Node-RED token mgmt → backup MongoDB → enable BaSyx auth → test immediately

### Intelligence Layer
Currently a placeholder (nginx serving static HTML). Needs to become a real Vue/React app that reads BaSyx using a service account token.

### Dashboard features requested but not yet built
- Simulation status updates (currently all default to 'created' — Node-RED should PATCH status)
- Company-level simulation view (all users' simulations, not just current user's)

---

## How to Test Locally
1. Install Docker Desktop, restart PC
2. In terminal: `cd d:/TAAIB-vCPPS`
3. Run:
```bash
docker compose -f docker-compose.yml -f overrides/local/docker-compose.override.yml up -d --build dashboard server aas-env aas-registry sm-registry aas-web-ui
```
4. Open `https://localhost` (accept self-signed cert warning)
5. BaSyx UI at `https://localhost:3000`

---

## How to Deploy to Production
1. Commit all changes on `feature/basyx-update`
2. Merge to `main`
3. GitLab CI pipeline auto-deploys via runner tags
4. Or manually on server: `docker compose -f docker-compose.yml -f overrides/webserver/docker-compose.override.yml up -d --build dashboard server aas-env aas-registry sm-registry aas-web-ui`

> **Note:** `aas-web-ui` now builds from source (`basyx-aas-web-ui/aas-web-ui/`) — first build will be slow (~5 min) as it installs pnpm dependencies.

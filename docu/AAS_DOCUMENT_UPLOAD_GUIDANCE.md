# AAS document upload — guidance for Georgia Tech

**Purpose:** how to locate each document type and the uploaded file for each **plant-level** AAS target (machinery handover, process-area handover, maintenance, BOM/SKU).  
**API:** `https://api.tiemac.com` — send header `X-API-Key`. Interactive docs: `/api-docs`.  
**Branch:** use `georgia-tech/production` only. Do not commit to `main`.  
**Scope:** BaSyx Document Hub via `vcpps-api`. This is **not** Intelligence Layer and **not** RAG.

---

## Glossary (read first)

Dashboard labels (“Machinery AAS” / “Process Area AAS”) and API `target` values name **two plant-level submodels for the whole simulation**. They do **not** mean one file per equipment id.

| Word in this doc / API | Means | Does not mean |
|---|---|---|
| `target=machinery` | `HandoverDocumentation_{suffix}` for the **whole simulation** | machine id `P10M1` (or any other equipment id) |
| `target=process-area` | `HandoverDocumentationPA_{suffix}` for the **whole simulation** | process area id `P1` (or any other area id) |
| `maintenance` | one `Maintenance_{suffix}` / `MaintenanceDoc` | per-machine work order |
| `bom` + `skuId` | one BOM submodel **per SKU** | per machine |

There is **no** `machineId` or `processAreaId` field on list/upload/download. The code has no such parameter. Per-equipment files would be a **new feature**, not a documentation typo.

---

## Overview

Each simulation (`vcppsId`) stores documents in BaSyx AAS submodels. There is **one file slot per document type** on each plant-level target. Upload writes the file into that slot; list and download find it by **section** + **idShort**.

| Client | Use | Entry |
|---|---|---|
| Dashboard | Manual upload / visual check | **Upload Doc** / **View Docs** on a simulation |
| `vcpps-api` | Automation (Georgia Tech) | `/vcpps/{vcppsId}/documents…` |

For integration work, use the API. Use the Dashboard to confirm what landed.

`vcppsId` is the simulation id from the platform (same value as in Dashboard / `GET /vcpps-list`).

**Limits and gaps (current API):**

- Max upload size: **50 MB** (`multer` limit in `vcpps-api`).
- **Overwrite** only: uploading the same type again replaces the previous file. There is **no delete** endpoint.
- No version history.

---

## Where files land

The API derives a **suffix** from the vCPPS payload:

1. Prefer decoded `payload.machinarySMID` after prefix `…/Submodel/Machinery_`
2. Else decoded `payload.simulationSMID` after prefix `…/SimulationAAS/`

If neither yields a suffix, list/upload return `400` (`Unable to derive submodel IDs…`).

Full BaSyx IDs (prefix `https://tiemaccorporation.com/ids/Submodel/`):

| Section (list `section`) | BaSyx submodel ID | Meaning |
|---|---|---|
| `machinery` | `HandoverDocumentation_{suffix}` | Plant-level **machinery handover** docs (whole simulation) |
| `processArea` | `HandoverDocumentationPA_{suffix}` | Plant-level **process-area handover** docs (whole simulation) |
| `maintenance` | `Maintenance_{suffix}` | Single maintenance document for the simulation |
| `bom` | `BOM_{skuId}_{suffix}` | BOM source file for that **SKU** |

**Naming note (Swagger / Dashboard):** Swagger describes BOM as `BOM_{skuId}_{companyId}_{simName}`. On normal simulations, derived `suffix` matches `{companyId}_{simName}` (same pattern used when the twin is created). API list/upload always use the derived `suffix`, not a separate company/sim pair.

---

## Document type map

| UI label | `docType` (API) | BaSyx **idShort** | Target | Notes |
|---|---|---|---|---|
| Operating Manual | `OperatingManual` | `OperatingManual` | machinery or process-area handover | Plant-level handover |
| Safety Data Sheet | `SafetyDataSheet` | `SafetyDataSheet` | machinery or process-area handover | Plant-level handover |
| Certification | `Certifications` | `Certifications` | machinery or process-area handover | Plant-level handover |
| Drawing / CAD | `Drawings` | `Drawings` | machinery or process-area handover | Plant-level handover |
| SOP | `SOP` | `SOP` | machinery or process-area handover | Plant-level handover |
| Vendor Manual | `VendorManual` | `VendorManual` | machinery or process-area handover | Plant-level handover |
| Other | `Other` | `Other` | machinery or process-area handover | Plant-level handover |
| Maintenance | `MaintenanceDoc` | `MaintenanceDoc` | **maintenance** | Always maintenance submodel |
| BOM | `BOMSourceFile` | **`SourceFile`** | **BOM for a SKU** | API `docType` ≠ BaSyx idShort |

**API `docType` aliases** (same routing): `Maintenance` → `MaintenanceDoc`; `BOM` / `BOMFile` → `SourceFile` on the BOM submodel.

**Overwrite:** uploading the same type again **replaces** the previous file and its `{idShort}_Meta`. There is no version history and no delete route.

**Handover vs other routes:**

- Handover types honor optional `target` (`machinery` default, or `process-area` / `processArea`).
- `MaintenanceDoc` always uses the maintenance submodel (ignores `target`).
- BOM always uses `BOM_{skuId}_{suffix}` (ignores `target`).

Implementation references:

- `dashboard/client/src/components/UploadDocumentModal.vue` (`DOC_TYPES`)
- `vcpps-api/server.js` (`resolveDocTypeRoute`, `deriveDocumentSubmodels`, document routes)

---

## List documents for one simulation

```http
GET /vcpps/{vcppsId}/documents
X-API-Key: <key>
```

Scans: machinery handover, process-area handover, maintenance, and one BOM submodel per discovered SKU.

Useful fields in the response:

| Field | Use |
|---|---|
| `documents[]` | Flat list: `section`, `idShort`, `title`, `skuId` (BOM), `fileName`, `downloadUrl`, meta fields |
| `grouped` | Same files keyed by full BaSyx submodel ID |
| `availableSkuIds` | SKU IDs discovered from `skuProduction` and process-area SKU names — use when uploading BOM |
| `submodels` | Which BaSyx IDs were scanned (`section`, `submodelId`, optional `skuId`) |
| `count` | Total file elements found |

Identify the AAS piece from `section`:

- `machinery` → **machine handover** (plant-level `HandoverDocumentation_{suffix}`)  
- `processArea` → process-area handover (list uses camelCase; download path uses `process-area`)  
- `maintenance` → maintenance  
- `bom` → that SKU’s BOM (`skuId` on the row)

Empty sections still appear under `submodels`; they simply contribute no rows to `documents`.

```bash
curl -sS -H "X-API-Key: $API_KEY" \
  "https://api.tiemac.com/vcpps/${VCPPS_ID}/documents"
```

---

## Download one document

```http
GET /vcpps/{vcppsId}/documents/{submodel}/{idShort}/download
X-API-Key: <key>
```

| Document | `submodel` path value | `idShort` |
|---|---|---|
| Operating manual on **machine handover** | `machinery` | `OperatingManual` |
| Same type on process-area handover | `process-area` | `OperatingManual` |
| Maintenance | `maintenance` | `MaintenanceDoc` |
| BOM for SKU1 | `bom-SKU1` (recommended) | `SourceFile` |

Also accepted: `submodel=processarea` (no hyphen).  
Legacy BOM: `submodel=bom` with query `?skuId=SKU1`.

Allowed `submodel` values: `machinery`, `process-area` / `processarea`, `maintenance`, `bom`, `bom-{skuId}`.

A `401` usually means the **API key** header is missing (BaSyx attachment itself is not separately keyed through this proxy).

```bash
curl -sS -H "X-API-Key: $API_KEY" \
  -o OperatingManual.pdf \
  "https://api.tiemac.com/vcpps/${VCPPS_ID}/documents/machinery/OperatingManual/download"
```

---

## Upload (API)

```http
POST /vcpps/{vcppsId}/documents/upload
X-API-Key: <key>
Content-Type: multipart/form-data
```

| Field | Required | Meaning |
|---|---|---|
| `file` | yes | Binary file (max **50 MB**) |
| `docType` | yes | Value from the type map (or alias) above |
| `target` | no | `machinery` (default) or `process-area` — **handover types only**; plant-level, not equipment id |
| `skuId` | for BOM | See BOM rules below |
| `docTitle`, `docVersion`, `effectiveDate`, `vendor`, `description`, `tags`, `uploadedBy` | no | Stored on `{idShort}_Meta` |

**BOM `skuId` rules:**

- If `skuId` is sent → use it.
- If omitted and exactly **one** SKU is in `availableSkuIds` → server selects that SKU.
- If omitted and zero or multiple SKUs → `400` with `availableSkuIds` in the body.

Examples:

- Machine handover: `docType=OperatingManual` (omit `target`, or `target=machinery`)
- Process-area handover: `docType=OperatingManual` + `target=process-area`
- Maintenance: `docType=MaintenanceDoc`
- BOM: `docType=BOMSourceFile` + `skuId=<from availableSkuIds>` → BaSyx slot `SourceFile`

```bash
# Machinery handover (plant-level)
curl -sS -X POST -H "X-API-Key: $API_KEY" \
  -F "docType=OperatingManual" \
  -F "target=machinery" \
  -F "file=@./OperatingManual.pdf" \
  "https://api.tiemac.com/vcpps/${VCPPS_ID}/documents/upload"

# Process-area handover (plant-level)
curl -sS -X POST -H "X-API-Key: $API_KEY" \
  -F "docType=OperatingManual" \
  -F "target=process-area" \
  -F "file=@./PA_OperatingManual.pdf" \
  "https://api.tiemac.com/vcpps/${VCPPS_ID}/documents/upload"

# Maintenance
curl -sS -X POST -H "X-API-Key: $API_KEY" \
  -F "docType=MaintenanceDoc" \
  -F "file=@./Maintenance.pdf" \
  "https://api.tiemac.com/vcpps/${VCPPS_ID}/documents/upload"

# BOM for one SKU (get skuId from availableSkuIds on list)
curl -sS -X POST -H "X-API-Key: $API_KEY" \
  -F "docType=BOMSourceFile" \
  -F "skuId=SKU1" \
  -F "file=@./BOM_SKU1.pdf" \
  "https://api.tiemac.com/vcpps/${VCPPS_ID}/documents/upload"
```

If the target submodel does not exist yet, the API attempts to create it and retry the upload.

Successful response includes `ok`, `vcppsId`, `submodelId`, `idShort`, `skuId` (BOM only), and `target` (`machinery` | `process-area` | `maintenance` | `bom`).

---

## Dashboard (visual)

1. Open the simulation on the Dashboard.  
2. **View Docs** — loads File elements + `_Meta` from BaSyx for machinery handover, process-area handover, maintenance, and each SKU BOM.  
3. **Upload Doc** — choose type; for handover types pick machinery or process area when both exist; for BOM select a SKU.  
4. Dashboard upload posts to `https://client.tiemac.com/api/uploaddocument` with full `submodelId` + `idShort` (maps `BOMSourceFile` → `SourceFile`).

Dashboard download links go directly to the BaSyx attachment URL (`basyx.tiemac.com`).

---

## Dashboard vs API

| | Dashboard | vcpps-api |
|---|---|---|
| Endpoint | `POST https://client.tiemac.com/api/uploaddocument` | `POST /vcpps/{vcppsId}/documents/upload` |
| Auth | Dashboard session | `X-API-Key` |
| Targeting | Client sends full `submodelId` + `idShort` | Client sends `docType` (+ optional `target` / `skuId`); server resolves IDs |
| BOM idShort | Maps `BOMSourceFile` → `SourceFile` before POST | Maps to `SourceFile` on the server |
| List | Client reads BaSyx per submodel | `GET /vcpps/{vcppsId}/documents` aggregates the same slots |

Both paths write to the same BaSyx store when `suffix` / `companyId_simName` match for that simulation.

---

## Quick verification

On any known `vcppsId`:

1. `GET /vcpps/{vcppsId}/documents` — note `availableSkuIds` and which sections already have files.  
2. Upload a small PDF as `OperatingManual` (machinery handover).  
3. List again — expect `section=machinery`, `idShort=OperatingManual`.  
4. Download: `…/documents/machinery/OperatingManual/download` — file should open.  
5. Upload the same type again — expect overwrite (updated title / `UploadedAt` in meta). There is no delete.  
6. If a process-area submodel exists — upload with `target=process-area`; list `section=processArea`.  
7. If SKUs exist — upload `BOMSourceFile` with `skuId`; list shows `section=bom`; download with `bom-{skuId}` / `SourceFile`.

---

## Code map

| Area | Path |
|---|---|
| Dashboard types and routing | `dashboard/client/src/components/UploadDocumentModal.vue` |
| Dashboard viewer | `dashboard/client/src/components/DocumentViewerModal.vue` |
| Dashboard upload proxy | `dashboard/server/users/users.js` (`uploaddocument`) |
| Dashboard SMID helpers | `dashboard/client/src/views/Dashboard.vue` (handover / maintenance / BOM id build) |
| API upload / list / download | `vcpps-api/server.js` (`/vcpps/:vcppsId/documents…`) |
| Additional ops notes | `repo-context-and-operations.md` (Document Hub + Georgia Tech Document APIs) |

# Phase C — Admin pipeline (backend)

**Branch:** `feature/starter-document-publishing`  
**Status:** Complete for dev/staging API + worker; Office→PDF conversion remains `CONVERTER_UNAVAILABLE` until converter container is wired.

## Delivered

| Area | Location |
|------|----------|
| Upload validation (size, extension, MIME) | `services/starterDocuments/starterDocumentUploadValidation.js` |
| Binary inspection (PDF / OOXML zip) | `services/starterDocuments/starterDocumentInspection.js` |
| ClamAV socket scan (fail-closed; dev bypass) | `services/starterDocuments/starterDocumentClamAv.js` |
| Staged upload + commit uncertainty | `services/starterDocuments/starterDocumentStreamUpload.js` |
| Processing worker (claim → inspect → scan → preview) | `services/starterDocuments/starterDocumentProcessingWorker.js` |
| Admin REST (platform admin auth) | `routes/starterDocumentAdminRoutes.js` mounted at `/api/subscription/admin/starter-use-cases/:templateId/documents` |
| Sanitized admin DTOs | `services/starterDocuments/starterDocumentAdminDto.js` |
| Worker startup | `subscription/index.js` → `startStarterDocumentProcessingWorker()` |

## Admin API (protected)

Base: `/api/subscription/admin/starter-use-cases/:templateId/documents`

| Method | Path | Auth |
|--------|------|------|
| GET | `/` | `requirePlatformAdmin` (router) |
| POST | `/` | `requireWriteAdmin` |
| PATCH | `/:attachmentId` | `requireWriteAdmin` |
| PATCH | `/:attachmentId/publication` | `requireWriteAdmin` |
| POST | `/:attachmentId/revisions` | `requireWriteAdmin` + raw body |
| POST | `/:attachmentId/revisions/:revisionId/activate` | `requireWriteAdmin` |
| GET/HEAD | `/:attachmentId/revisions/:revisionId/preview` | platform admin |

Upload headers (seed-aligned): `X-TAAIB-Original-Filename`, `X-TAAIB-Declared-Bytes`, `X-TAAIB-Declared-Mime`, `Content-Length`.

## Environment

| Variable | Purpose |
|----------|---------|
| `STARTER_DOC_STORAGE_ROOT` | On-disk root for originals/previews (required for upload/preview) |
| `STARTER_DOC_CLAMAV_SOCKET` / `CLAMAV_SOCKET` | clamd UNIX socket |
| `STARTER_DOC_ALLOW_INSPECTION_ONLY` | `true` = skip ClamAV when socket unset (**dev only**) |
| `STARTER_DOC_WORKER_ENABLED` | `false` disables background worker |
| `STARTER_DOC_WORKER_INTERVAL_MS` | Poll interval (default 15000) |
| `STARTER_DOC_JOB_LEASE_MS` | Job lease (default 600000) |

## Tests

```bash
cd dashboard/server
node subscription/tests/starterDocumentTests.js
node subscription/tests/integrationSmokeTests.js
```

Phase C adds upload-validation and admin-DTO tests to `starterDocumentTests.js`.

## Known gaps (Phase D+ / ops)

- **Office conversion:** DOCX/XLSX uploads enqueue jobs that fail with `CONVERTER_UNAVAILABLE` until seed converter is deployed.
- **Admin UI:** Phase D embeds seed Vue into Industry Starters admin tab.
- **Public routes / embed:** Phase E–F; flag `STARTER_PUBLIC_PUBLISHING_ENABLED` not used yet.
- **Prod:** Do not set `STARTER_DOC_ALLOW_INSPECTION_ONLY`; ensure ClamAV + storage volume on web server deploy.

## Deploy note

After merge, rebuild **`server`** container and set `STARTER_DOC_STORAGE_ROOT` (and ClamAV socket) in override env.

# Phase E — Anonymous public read API

**Branch:** `feature/starter-document-publishing`  
**Status:** Implemented behind feature flag (**off by default**).

## Delivered

| Area | Location |
|------|----------|
| Feature flag | `STARTER_PUBLIC_PUBLISHING_ENABLED` (`starterDocumentPublicFlag.js`) |
| Public service | `starterDocumentPublicService.js` |
| Public routes | `routes/starterDocumentPublicRoutes.js` |
| Server mount | `/api/public` + `/public` dual mount in `dashboard/server/index.js` (Phase G; SPA HTML still served by nginx) |
| Use-case publish (admin) | `PATCH /api/subscription/admin/starter-use-cases/:templateId/publication` — **Super Admin only** |
| Document publish | `PATCH …/documents/:attachmentId/publication` — **Super Admin only** (Michael) |

## Public API (anonymous when flag is on)

| Method | Path | Behavior |
|--------|------|----------|
| GET | `/api/public/starter-use-cases` | Catalog of starters with `starterPublication=published` |
| GET | `/api/public/starter-use-cases/:templateId` | Detail + public documents only |
| GET/HEAD | `/api/public/starter-use-cases/:templateId/documents/:documentId/preview` | PDF preview stream |

When `STARTER_PUBLIC_PUBLISHING_ENABLED` is unset/false, all of the above return **404** `PUBLIC_PUBLISHING_DISABLED`.

Public documents must pass domain checks: use case published, document `publication=published`, `visibility=public`, active revision scanned clean with PDF preview ready.

Response DTOs omit storage keys, hashes, and admin metadata. Preview URL shape matches Michael’s SPA path pairing:

`https://client.tiemac.com/public/starter-use-cases/{templateId}` (Phase F pages)  
API: `/api/public/starter-use-cases/{templateId}`

## Environment

| Variable | Default | Purpose |
|----------|---------|---------|
| `STARTER_PUBLIC_PUBLISHING_ENABLED` | off | Set `true` only after UAT + nginx allowlist for anonymous paths |
| `STARTER_DOC_STORAGE_ROOT` | required for preview | Same as Phase C |

## Not in Phase E

- Public Vue pages / embed iframe (Phase F)
- Nginx/oauth2 bypass rules on staging/prod (ops + Phase F/G)
- Office→PDF converter (still Phase C gap)

## Verify

```bash
cd dashboard/server
node subscription/tests/starterDocumentTests.js
node subscription/tests/integrationSmokeTests.js
```

## Safe staging check

1. Leave flag **off** — `GET /api/public/starter-use-cases` → 404.  
2. Super Admin: publish use case + set document visibility `public` + publication `published` + activate ready revision.  
3. Enable flag only on staging; re-hit catalog/detail/preview.  
4. Confirm admin routes still require Keycloak.

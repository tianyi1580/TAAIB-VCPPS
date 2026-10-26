# Phase D — Admin UI (Industry Starters)

**Branch:** `feature/starter-document-publishing`  
**Status:** Admin panel embedded; client build passes.

## Delivered

| Area | Location |
|------|----------|
| Seed admin UI (ported) | `dashboard/client/src/features/starter-documents/` |
| TAAIB API adapter (Bearer + JSON envelope) | `features/starter-documents/taaibAdminApi.ts` |
| PDF preview (authenticated fetch) | `features/starter-documents/preview.ts` |
| Industry Starters embed | `IndustryStartersAdminTab.vue` → **Starter documents** per row |
| List API contract fix | `starterDocumentAdminRoutes.js` — top-level `capabilities`; revisions include `readyForActivation` |

## Operator flow

1. Platform Admin → Industry Starters  
2. **Starter documents** on a catalog row (write admin)  
3. Upload PDF/DOCX/XLSX, edit metadata, activate revision, toggle document publication  
4. **Refresh status** while background worker processes uploads  

## Not in Phase D

- Public library / embed (Phase E–F)  
- Office→PDF on server without converter (same as Phase C)  

## Verify

```bash
cd dashboard/client && npm run build
cd dashboard/server && node subscription/tests/starterDocumentTests.js
```

## Deploy

Rebuild **dashboard** (and **server** if API contract patches are included) on staging; set `STARTER_DOC_STORAGE_ROOT` and worker env on server.

# Phase G — Edge go-live (nginx + env)

**Branch:** `feature/starter-document-publishing`  
**Status:** In-repo edge wiring complete. Public flag stays **off** until UAT (Zayn + Marek; Michael double-check).

## Delivered

| Area | Change |
|------|--------|
| Dashboard nginx | Anonymous SPA locations for `/public/starter-use-cases` and `/embed/starter-use-cases` with `frame-ancestors` CSP |
| Dashboard nginx | Dedicated `^~ /api/public/starter-use-cases` proxy **without** `/api` strip (keeps `/api/public` on Node) |
| CORS | Allow `tiemaccorporation.com` / `www` origins for public API |
| Node dual mount | `app.use('/api/public', …)` **and** `app.use('/public', …)` so general `/api/` strip still works |
| Compose / `.env.example` | `STARTER_DOC_*`, `STARTER_PUBLIC_*`, volume `starter_doc_storage` → `/var/lib/taaib/starter-docs` |

## Paths (anonymous — no oauth2 / auth_request)

| Surface | Path |
|---------|------|
| Catalog SPA | `https://client.tiemac.com/public/starter-use-cases` |
| Detail SPA | `https://client.tiemac.com/public/starter-use-cases/{templateId}` |
| Embed SPA | `https://client.tiemac.com/embed/starter-use-cases/{templateId}` |
| Public API | `https://client.tiemac.com/api/public/starter-use-cases…` |

**Do not** open `/api/subscription/admin/*` at the edge.

## UAT before flipping the flag

1. Rebuild **dashboard** (nginx) and **server** containers.  
2. Confirm storage volume + `STARTER_DOC_STORAGE_ROOT=/var/lib/taaib/starter-docs`.  
3. Leave `STARTER_PUBLIC_PUBLISHING_ENABLED=false` — public API returns `PUBLIC_PUBLISHING_DISABLED`.  
4. Super Admin: upload PDF (or ready revision), publish use case + document (`visibility=public`).  
5. Set `STARTER_PUBLIC_PUBLISHING_ENABLED=true` on staging only; verify catalog → detail → PDF preview → embed from marketing origin.  
6. Confirm admin document routes still require Keycloak.  
7. Michael double-check; then prod.

## Still ops / out of Phase G code

- ClamAV socket mounted into `server` (`STARTER_DOC_CLAMAV_SOCKET`) — do not use `STARTER_DOC_ALLOW_INSPECTION_ONLY` in prod.  
- Office→PDF converter (DOCX/XLSX still `CONVERTER_UNAVAILABLE` until converter is deployed).  
- Turning the public flag on in prod (UAT gate above).

## Verify

```bash
cd dashboard/server
node subscription/tests/starterDocumentTests.js
node subscription/tests/integrationSmokeTests.js
```

After deploy (flag on + published starter):

```bash
curl -sS "https://client.tiemac.com/api/public/starter-use-cases"
# expect JSON catalog (not Keycloak login HTML)
```

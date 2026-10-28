# Phase F — Public web pages and embed

**Branch:** `feature/starter-document-publishing`  
**Status:** SPA routes + embed allowlist wired; public flag still **off** by default (Phase E).

## Delivered

| Area | Location |
|------|----------|
| Public library | `/public/starter-use-cases` → `PublicStarterUseCaseLibrary.vue` |
| Public detail + PDF iframe | `/public/starter-use-cases/:templateId` → `PublicStarterUseCaseDetail.vue` |
| Embed view | `/embed/starter-use-cases/:templateId` → `EmbedStarterUseCase.vue` |
| No Keycloak / no layout | `publicPaths.ts` + `subscriptionGuard` open paths |
| Public API client | `features/starter-documents/publicApi.ts` |
| Embed soft guard | `features/starter-documents/embedGuard.ts` |
| Embed policy API | `GET /api/public/starter-use-cases/embed-policy` |
| Preview CSP | `frame-ancestors` via `starterDocumentEmbedSecurity.js` on PDF responses |

## URLs (Michael)

| Surface | URL |
|---------|-----|
| Public starter | `https://client.tiemac.com/public/starter-use-cases/{templateId}` |
| Catalog | `https://client.tiemac.com/public/starter-use-cases` |
| Embed | `https://client.tiemac.com/embed/starter-use-cases/{templateId}` |
| Marketing parent | `https://tiemaccorporation.com/industry-starters` |

API remains under **`/api/public/...` only** (no bare `/public` API mount) so it does not collide with the SPA.

## Environment

| Variable | Default | Purpose |
|----------|---------|---------|
| `STARTER_PUBLIC_PUBLISHING_ENABLED` | off | Must be on for library/embed data |
| `STARTER_PUBLIC_EMBED_ORIGINS` | `https://tiemaccorporation.com` | Comma-separated origins for `frame-ancestors` |

## Nginx / oauth2 (required before go-live)

Allow anonymous access (no Keycloak) for:

- `/public/starter-use-cases`
- `/embed/starter-use-cases`
- `/api/public/starter-use-cases`

Recommended HTML/embed header on those locations:

```nginx
add_header Content-Security-Policy "frame-ancestors 'self' https://tiemaccorporation.com" always;
```

Do **not** open `/api/subscription/admin/*`.

## Not in Phase F

- Staging/prod nginx + env go-live → **Phase G** (`PHASE-G-RESULTS.md`)
- ClamAV + Office converter (ops; still open after Phase G)
- Turning the public flag on (UAT: Zayn + Marek, Michael double-check)

## Verify (after client build)

```bash
cd dashboard/client && npm run build
cd dashboard/server && node subscription/tests/starterDocumentTests.js
```

With flag off: public pages show “not available”. With flag on + published docs: catalog → detail → PDF preview.

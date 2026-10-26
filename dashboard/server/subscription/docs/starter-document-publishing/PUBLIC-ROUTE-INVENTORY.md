# Public / pre-auth route inventory (Phase A)

Existing anonymous or no-login surfaces to preserve when adding starter **public** document routes in Phase E.

## Client SPA (`dashboard/client/src/config/publicPaths.ts`)

- **No layout:** `/subscription/register`, `/signup`, `/verify-email`, `/accept-invitation`, `/logged-out`
- **No Keycloak on load:** signup, verify-email, accept-invitation only (register still uses layout per product)

## Server public API (`dashboard/server/subscription/routes/publicRoutes.js`)

Examples already live without tenant session:

- `POST /api/subscription/public/account-signup`, `register`, `registration-draft`
- `GET verify-email`, `plans`, platform-content navigation/pages, `landing-home`
- `GET /api/subscription/public/industry-templates` — **related** to starters (dropdown only; no document bytes)
- Invitation accept flows

## New routes (Phase E — implemented, flag off by default)

App mounts (anonymous **only when** `STARTER_PUBLIC_PUBLISHING_ENABLED=true`):

- `GET /api/public/starter-use-cases`
- `GET /api/public/starter-use-cases/:templateId`
- `GET/HEAD /api/public/starter-use-cases/:templateId/documents/:documentId/preview`
SPA pages (Phase F — implemented; Keycloak skipped via `publicPaths.ts`):

- `/public/starter-use-cases`, `/public/starter-use-cases/:templateId`
- `/embed/starter-use-cases/:templateId` (allowlist origin: `https://tiemaccorporation.com`)

## Edge / oauth2 (Phase G)

- `client.tiemac.com` SPA + `/api/` are **not** behind oauth2-proxy (Keycloak is in the Vue app). Starter public pages skip Keycloak via `publicPaths.ts`.
- Phase G nginx (`dashboard/client/nginx.conf`) adds explicit anonymous locations for `/public/starter-use-cases`, `/embed/starter-use-cases`, and `/api/public/starter-use-cases` (no `/api` strip on that API location; CSP `frame-ancestors` for marketing embed).
- Node dual-mounts `/api/public` and `/public` so a stripped `/api` path still works.
- Intelligence and other hosts use separate oauth2 — **out of scope** for starter documents.
- **Do not** widen bypass for `/api/subscription/admin/*`.

## Phase A / E rule

Regression-test that `/api/subscription/admin/*` stays protected after any public path allowlist change.

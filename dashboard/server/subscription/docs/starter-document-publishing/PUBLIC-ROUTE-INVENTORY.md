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

## New routes (Phase E — not implemented yet)

Must be added explicitly; must **not** widen Keycloak bypass:

- `GET/HEAD /api/public/starter-use-cases` (+ detail, preview)
- SPA: `/public/starter-use-cases`, `/embed/starter-use-cases`

## Edge / oauth2

- `client.tiemac.com` dashboard behind existing oauth2-proxy pattern
- Intelligence and other hosts use separate oauth2 — **out of scope** for starter documents

## Phase A rule

Document new paths in nginx/oauth2 only when Phase E mounts; regression-test that `/api/subscription/admin/*` stays protected.

# Host binding ledger (TAAIB-vCPPS) — Phase A

Maps CP06 seed ports to **actual** host paths. Items marked **TBD** await client reply (see 6-point email).

| Seed binding | Host implementation |
|--------------|---------------------|
| **Existing use case** `ExistingUseCasePort` | `dashboard/server/subscription/models/IndustryUseCaseTemplate.js`; `industryTemplateService.js`; public read `GET /api/subscription/public/industry-templates` in `publicRoutes.js` |
| **Public use case ID** | `templateId` (string slug, unique index) — **TBD client confirm** |
| **Admin list/edit starters** | `adminRoutes.js` `/industry-templates`; UI `IndustryStartersAdminTab.vue` (`PlatformAdminSubscription.vue` tab `industry_starters`) |
| **Keycloak + tenancy** | Keycloak in `main.ts`; `subscriptionGuard.ts`; admin `requireWriteAdmin` / `platformAdminPermissions.js` |
| **Persistence (new)** | *Phase B* — add Mongoose models under `dashboard/server/subscription/models/starterDocuments/` (attachments, revisions, jobs); **no duplicate** `industry_use_case_templates` table |
| **Audit** | `auditService.js` `writeAudit` (wire on document mutations in Phase C) |
| **On-prem files** | *Phase B* — env `STARTER_DOC_STORAGE_ROOT`; service module `starterDocumentStorage.js` (wrap seed `LinuxManagedDocumentStorage` logic) — path **TBD DevOps** |
| **Upload HTTP** | *Phase C* — extend `adminRoutes.js` or `starterDocumentRoutes.js` with raw-body POST; same auth stack as `/industry-templates` |
| **Worker jobs** | *Phase C* — Mongo job leases or existing BullMQ if present — **TBD** |
| **ClamAV / converter** | *Phase C* — seed `clamav-scanner.ts`, `converter/` — **TBD staging/prod** |
| **Admin HTTP services** | Port from seed `packages/backend/dist` or JS port in `dashboard/server/subscription/services/starterDocuments/` |
| **Admin Vue** | Embed seed SFCs (compiled in host Vue 3) into `IndustryStartersAdminTab.vue` — *Phase D* |
| **Public REST** | *Phase E* — propose `GET/HEAD /api/public/starter-use-cases...` + register in `publicRoutes.js` + server `index.js` mount; flag `STARTER_PUBLIC_PUBLISHING_ENABLED=false` |
| **Public route classifier** | Seed `public-route-boundary.ts` — wire in Express before auth for exact paths only — *Phase E* |
| **Public Vue** | *Phase F* — routes in `router/index.ts`; extend `publicPaths.ts` for no-layout/no-auth as needed |
| **Embed CSP** | Seed `public-embed-security.ts`; nginx/CSP — origins **TBD client** |

## Proposed API prefix (not mounted until Phase C/E)

- Protected: `/api/subscription/admin/starter-use-cases/:templateId/documents/...` (aligns with existing admin API style) **or** seed-style `/api/starter-use-cases/...` under same auth — **pick one in Phase B kickoff**
- Public: `/api/public/starter-use-cases` (read-only)

## Roles (TBD client)

- Upload/manage: assume `requireWriteAdmin` (same as Industry Starters write)
- Publish document publicly: assume same + explicit publish permission bit in Phase C

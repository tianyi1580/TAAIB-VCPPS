# Azure Backup — Marek / ops handoff (Step 4)

Zayn embedded the CP05 Vue module under Platform Admin → **Azure Backup**  
(` /subscription/admin/azure-backup `). Browser calls **same-origin** only:

` /api/admin/backup/v1/* `

## Dashboard gateway (this repo)

| Env | Purpose |
|-----|---------|
| `AZURE_BACKUP_API_UPSTREAM` | Base URL of Marek’s control plane (no trailing slash), e.g. `http://backup-api:8080`. Empty = fail-closed **503** (no demo data). |
| `AZURE_BACKUP_API_TIMEOUT_MS` | Proxy timeout (default `30000`) |

Gateway:

- Requires **Platform Admin** JWT (existing Keycloak verify).
- Forwards `Authorization`, `X-CSRF-Token`, `X-Idempotency-Key`, `If-Match`.
- Dual-mounted for nginx `/api` strip: `/api/admin/backup/v1` and `/admin/backup/v1`.
- Nginx has a dedicated `^~ /api/admin/backup/` location that **keeps** the `/api` prefix (like public starter).

## What Marek must expose

Contract from CP05 seed OpenAPI / handoff:

- `GET  /api/admin/backup/v1/snapshot`
- `GET  /api/admin/backup/v1/azure/operations`
- `GET  /api/admin/backup/v1/commands` (+ `/{id}`)
- `POST /api/admin/backup/v1/jobs` (and other mutation routes from CP05)
- Pinned Azure: sub `c53ece97-bc2e-4929-93b6-a9a0076e3140`, RG `Tiemac_Off_Prem`, preferred `eastus`
- Bearer Keycloak JWT; independent AuthZ (`backup.view` / operate / approve)
- No public endpoint; no client secrets in responses

## Local check (Zayn)

1. Platform Admin → Azure Backup tab loads.
2. Without upstream: UI shows API failure / 503 (expected).
3. With upstream set + Marek service up: snapshot/ops load through gateway.

## Out of scope here

Real NAS/Blob/workers/restores, Azure credentials in Vue, demo fallback in production.

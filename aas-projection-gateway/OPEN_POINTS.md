# AAS Projection Gateway — open points

Platform-wide open items: [`docu/OPEN_POINTS.md`](../docu/OPEN_POINTS.md).  
Done history (agents): [`docu/CLOSED_POINTS.md`](../docu/CLOSED_POINTS.md).

## 1. Dashboard proxy does not validate Keycloak JWT (security)

**Status:** open  
**Priority:** medium (before public exposure / production hardening)

`dashboard/server/users/gatewayProxy.js` only checks that `Authorization: Bearer …` is **present**. It does **not** verify the token with Keycloak (signature, expiry, audience).

**Impact today:**

- Requests to `/aas-gateway/*` on `server:4000` accept any non-empty Bearer string.
- Real protection relies on: gateway internal network + `X-API-Key`, not on user identity at the proxy.
- Port `4000` is exposed on the web server — a caller who can reach it could bypass Keycloak with a fake Bearer header.

**Fix (when we pick this up):**

- Reuse the same Keycloak validation pattern as `verifyuser` / JWT introspection in `dashboard/server/users/users.js`, or
- Middleware that validates JWT on all `/aas-gateway/*` routes before `gatewayProxy` handlers.

**Effort:** small–medium (half day), mostly wiring existing auth, not new architecture.

---

## 2. Task collection empty while fragments exist

**Status:** fixed in working tree — **not on server until commit + push + redeploy**

Root causes addressed:

1. `Task` model needed explicit `_id: String` (commit `629aded`).
2. Tasks duplicated full `fragmentPayload` (removed — payload stays in `aas_gateway_fragments` only).
3. Persist uses native `Task.collection.insertMany` via `lib/persistPlan.js` with post-insert `countDocuments` verification.
4. `GET /jobs/:id` returns `tasksInDb` / `fragmentsInDb` for UI diagnosis.

After deploy: `aas_gateway_tasks` count must match `totalTasks`; UI shows **In Mongo: N tasks**. If `tasksInDb` is 0 while status is `TASKS_CREATED`, check `docker logs aas-projection-gateway` for `Task native insert failure` or `Task count in Mongo mismatch`.

---

## 3. Save lock held until job reaches terminal state

**Status:** by design (doc) — watch during B1 testing

Active jobs block a second `POST` for the same `tenantId:vcppsId` until `COMPLETED`, `FAILED_*`, or `CANCELLED`.

During B1, jobs stop at `TASKS_CREATED` — lock remains. Use a **new simulation name** for each test, or add cancel/reconcile later.

---

## 4. `aas_gateway_locks` collection vs lock on `aas_gateway_jobs`

**Status:** deferred

Doc lists a separate `aas_gateway_locks` collection. Current implementation uses `lockKey` query on active job statuses only.

---

## 5. `aas_gateway_events` audit trail

**Status:** deferred (optional for v1)

---

## 6. Bearer hardening + operator retry/cancel endpoints

**Status:** deferred to post-B3

Doc endpoints: `POST /jobs/{id}/retry`, `POST /jobs/{id}/cancel` — not implemented yet.

**Cancel job (what it means):** while a job is active (`TASKS_CREATED`, `PROJECTING`, …), gateway blocks a second save for the same simulation name (save lock). **Cancel** would mark the job `CANCELLED`, release the lock, and stop the worker — so you can re-use the same name without inventing `GWT_xxx` each time. Workaround today: use a new `processName` per test (prefill checkbox does this automatically).

---

## 8. B3 — Node-RED + savesimulation after gateway COMPLETED

**Status:** implemented in `CreateSimulation.vue` (gateway checkbox ON, `BASYX_PROJECTION_ENABLED=true`)

After job `COMPLETED`: verify critical BaSyx submodels → `POST nodered/start-simulation` with same `content` body as legacy flow → `POST /api/savesimulation` → open preprocessing tab → redirect dashboard.

---

## 7. Retention / purge completed gateway data (30 days)

**Status:** deferred — document now, implement before production load

Gateway collections (`aas_gateway_jobs`, `aas_gateway_raw_requests`, `aas_gateway_fragments`, `aas_gateway_tasks`) are **not deleted** today. Jobs accumulate indefinitely.

**Target policy:**

- After job reaches a terminal state (`COMPLETED`, `FAILED_*`, `CANCELLED`) and `completedAt` (or `updatedAt`) is older than **30 days**, purge:
  - `aas_gateway_tasks` for that `jobId`
  - `aas_gateway_fragments` for that `jobId`
  - `aas_gateway_raw_requests` for that `jobId`
  - `aas_gateway_jobs` document itself
- Keep `aas_gateway_api_keys` (not job-scoped).
- Implementation options: daily cron inside gateway (`node-cron`) or external ops script / Mongo TTL index on `completedAt` + cascade delete job children.

**Why 30 days:** enough time for debug/replay after a failed save; prevents unbounded growth of large `raw_requests` + `fragments`.

**Not in scope for B2** — add when moving off test-only usage.

# AAS Projection Gateway — open points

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

## 2. Task collection empty while fragments exist (fixed in code — redeploy)

**Status:** fixed — needs redeploy of `aas-projection-gateway`

`Task` model was missing explicit `_id: String` (unlike `Fragment` / `Job`). Task `insertMany` could fail silently in some Mongoose/Mongo combinations while the job still reached `TASKS_CREATED` in an earlier build path.

After fix: verify `aas_gateway_tasks` count matches `totalTasks` on the job.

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

**Status:** deferred to post-B2

Doc endpoints: `POST /jobs/{id}/retry`, `POST /jobs/{id}/cancel` — not implemented yet.

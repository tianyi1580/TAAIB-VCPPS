# Host identity and context authorisation

`integration/ws_a_security.py` implements the workbench's identity and context
authorisation ports through ws-a. Both checks run before planning, source health
or source invocation. Replay authorises the stored context rather than any
replacement context supplied by a caller.

## Identity resolution

Only `Authorization`, `X-Forwarded-Email` and
`X-Forwarded-Preferred-Username` are forwarded to `/api/session`.
Browser-supplied tenant, user and role headers are ignored, as is the request's
actor. An authenticated response must identify a user and tenant, with provenance
`vcpps_api_subscription_tenant`, `vcpps_api_company` or `token_claim`.
Header-only, missing and unknown tenant provenance is denied.

`tenantId` is preferred over `companyId`; the latter is used only when the former
is absent. A frozen server-resolved actor carries that tenant internally without
serializing it as actor metadata or retaining credentials. No admin role is inferred.

## Membership and failure behaviour

The selected context tenant must match the resolved session tenant. Membership
is checked using `/api/vcpps-list?tenantId=<resolved tenant>` and requires both a
matching vCPPS ID and matching item `tenant_id` in a `source=live` response.
No positive membership cache is maintained; revoked access is checked again.

| Condition | HTTP status | Error code |
| --- | --- | --- |
| Missing or unauthenticated identity | 401 | `IDENTITY_UNAUTHORIZED` |
| Wrong tenant, unowned/unknown vCPPS or invalid tenant provenance | 403 | `CONTEXT_UNAUTHORIZED` |
| Membership service denies access | 401 or 403 | `CONTEXT_UNAUTHORIZED` |
| Dependency unavailable, fallback data, malformed response or unexpected redirect/status | 503 | `CONTEXT_CHECK_UNAVAILABLE` |

Responses contain a safe message, correlation ID and blocked/unavailable state.
Upstream response bodies and credentials are not returned. Missing required
context fields are rejected by request-schema validation before host calls.

## Configuration and trust boundary

Use `bind_ws_a_security(services)` in the host composition root before mounting
the workbench. It binds both ports and requires both checks, even if development
environment flags would otherwise disable them.

| Variable | Default |
| --- | --- |
| `WS_A_BASE_URL` | `http://ws-a:8000` |
| `WS_A_AUTH_TIMEOUT_SECONDS` | `5`, positive and finite |

Service URLs are trusted configuration, never request input. URL credentials,
redirects and environment proxy discovery are disallowed; TLS verification stays
enabled. An injected HTTP client is caller-owned; normal requests close their
own clients.

ws-a currently decodes JWT claims without independently checking the signature
in `backend/app/session_proxy.py`. These bindings reuse that contract and are
not a token verifier. Authenticated ingress must validate identity and overwrite
forwarded identity headers; ws-a and ws-b must remain on the internal service
network. Direct untrusted access would invalidate this assumption.

The tests cover two tenants and three vCPPS, forged actors/headers, mismatched
membership, unavailable/fallback responses, malformed data, stored replay scope
and revoked membership. Producer contract tests invoke the actual ws-a session
function with synthetic configuration and patched HTTP calls.

Installing this package does not mount the workbench or harden legacy routes.
Cross-tenant administrator access and AAS-path ownership checks are not provided.

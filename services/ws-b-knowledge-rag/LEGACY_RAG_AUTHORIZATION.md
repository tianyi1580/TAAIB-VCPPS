# Legacy RAG authorization

`POST /rag/query` keeps the existing camelCase request and successful response
format used by the GenAI Assistant. `plantId` is a compatibility name for the
selected vCPPS ID sent by that caller. It is checked as that exact ID in the
host's live tenant/vCPPS membership list; physical plant identifiers are not
translated or guessed.

Before any document retrieval, the route uses the same ws-a session and context
bindings as the Workbench. Tenant and user come from the verified session.
Optional body `tenantId` and `userId` must agree with that session. Missing
`plantId` returns 400 (`CONTEXT_UNRESOLVED`), missing/invalid identity returns
401/403, denied scope returns 403, and unavailable/unbound host verification
returns 503. There are no default users, tenants or vCPPS IDs. Permissive
Workbench flags and `RAG_REPOSITORY=mock` do not bypass these checks. When
`TRUST_GATEWAY_IDENTITY_HEADERS` is enabled, its existing header prerequisites
and tenant-mismatch errors also remain in force.

The gateway must authenticate and overwrite forwarded identity headers, and
ws-a/ws-b must be reachable only over the trusted service network. Browser
`X-TAAIB-*` values alone do not establish a session. The route rechecks access
on each query. This boundary does not replace gateway authentication or harden
other legacy status/session endpoints.

Authorized calls retain the ws-d retrieval contract. Both older raw cards and
packaged ws-d evidence (document title and procedural steps) are mapped to the
existing `mongo_evidence` fields. No LLM call is added to this wrapper. The legacy frontend question handler clears
the previous answer and reports failures without substituting hard-coded cached
causes or evidence, including after authorization denials.

Offline checks:

```sh
PYTHON_DOTENV_DISABLED=1 python -m pytest -q --asyncio-mode=auto services/ws-b-knowledge-rag/tests
python scripts/track1-regression/run.py
```

Use an environment with the Workbench package and backend test dependencies
installed. Host authorization and stores in these tests are synthetic; live
GenAI verification requires a separately authorized application session and
source/model access. Do not regenerate golden responses for routine checks.

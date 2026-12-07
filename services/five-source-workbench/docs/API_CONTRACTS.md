# API Contracts — Five-Source Adapter Workbench

These are seed contracts intended to be mounted under the current Intelligence Layer API boundary. Route names can be adapted if the deployed service already has canonical equivalents; preserve the behavior and payload semantics.

## `GET /status`

Returns integration readiness without secrets: release version, adapter registration, which seven-module ports are bound, and audit-store type.

## `GET /sources/health`

Required query parameters:

- `tenant_id`
- `vcpps_id`

Optional context:

- `site_id`
- `plant_id`
- `aas_shell_id`
- `aas_path`

Returns five `SourceAvailability` records. The health response distinguishes:

- configured vs unconfigured;
- source available vs unavailable;
- role/policy eligible vs ineligible;
- readiness lifecycle;
- advertised capabilities;
- probe latency and safe diagnostic message.

## `POST /query/plan`

Input: `QueryRequest` containing question, `ContextSpine`, actor and requested mode.

Behavior:

1. run source health/readiness;
2. call the **existing Director** through `DirectorPort`;
3. return the Director's source plan before execution.

The source-services layer does not create an independent production source-selection algorithm.

## `POST /query/execute`

Execution lifecycle:

1. source health/readiness;
2. existing Director source plan;
3. mechanical source/capability/role eligibility;
4. selected adapter invocations only;
5. common evidence normalization;
6. configured field redaction/freshness checks;
7. retain evidence handles in existing Buckets when bound;
8. existing Enforcement evaluation when bound;
9. existing Booster evidence packet when bound;
10. existing answer/StoryGame composition path when bound;
11. replay persistence.

The response contains:

- `availability[]`
- `plan`
- `trace[]`
- `evidence[]`
- `policy_decisions[]`
- `gaps[]`
- `sufficiency`
- optional `answer`

If critical existing modules are not bound, explicit integration gaps are returned rather than silently pretending production readiness.

## `GET /evidence/{correlationId}`

Returns the persisted replay record for one transaction, including source plan, source trace, evidence, policy outcomes, gaps and answer when one was released.

## `POST /sources/{source}/test`

Runs a controlled readiness test for source `A`, `T`, `D`, `R` or `E` inside the supplied selected-vCPPS context. It does not execute a write action.

## `GET /admin/policy`

Returns non-secret source policy profiles used by the seed's mechanical adapter boundary.

## `PUT /admin/policy/{source}`

Updates a policy profile only after `AdminAuthorizerPort` is bound and authorizes the actor. The endpoint returns 501 when no current-platform admin authorization has been integrated, preventing accidental unauthenticated policy mutation.

## Common evidence envelope

Every adapter returns the same major groups:

- evidence identity and correlation;
- source/capability/provenance;
- selected-vCPPS context;
- freshness;
- mechanical eligibility/policy/redaction state;
- normalized summary and structured data;
- citations and confidence where present;
- explicit gaps/rejection reason;
- selected/invoked/returned/contributed lifecycle state.

This common envelope allows the existing Booster and Enforcement modules to consume AAS, telemetry, analytics, document and ERP evidence without coupling to transport details.

## Trace privacy

Raw invocation parameters are not stored in `SourceTrace`. A stable SHA-256 parameters hash is recorded instead. Raw source content should be persisted only through approved evidence/audit policies.

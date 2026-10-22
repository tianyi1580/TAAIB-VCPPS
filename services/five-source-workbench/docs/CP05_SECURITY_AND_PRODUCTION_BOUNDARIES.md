# CP05 Security and Production Boundaries

## Scope

This document records the security decisions added or verified during final consolidation. It is a development-seed review, not a substitute for Tiemac/Georgia Tech enterprise security review, source-code scanning, penetration testing or Azure/network controls.

## 1. Host identity remains authoritative

The workbench does not implement login, sessions, OAuth/OIDC, Entra ID or token storage.

`IdentityPort` allows the existing Intelligence Layer to resolve a trusted `ActorContext` from its authenticated request/session. When `TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY=true`, query/health/replay/source-test requests fail closed if no identity binding exists.

When an identity binding exists, browser-supplied `actor` fields are treated only as compatibility payload and are replaced by the host-resolved actor.

## 2. Tenant/vCPPS authorization remains authoritative

`ContextAuthorizerPort` allows the host platform to validate access to `tenant_id`, `site_id`, `plant_id` and `vcpps_id` before plan, execute, source-test, health or replay behavior proceeds.

Set `TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER=true` in production after binding the existing tenancy/authorization service.

Replay authorization is checked against the **context stored with the replay record**, preventing a replay ID alone from becoming sufficient authorization.

## 3. Evidence-plane read boundary

Source adapters permit only `GET`, `HEAD` and `POST` HTTP methods. `POST` is allowed because document search, analytics and query endpoints are frequently read-semantic POST APIs.

`PUT`, `PATCH` and `DELETE` source capability bindings are rejected at adapter construction and also blocked defensively at invocation.

The five-source registry advertises evidence/retrieval/analysis capabilities only. Plant-control and business-system mutation belongs outside this subsystem.

## 4. Workbench Admin Governance mutation

`PUT /admin/policy/{source}` is the only intentional mutation endpoint in the seed. It changes **workbench source policy configuration**, not plant or ERP state.

It requires a bound `AdminAuthorizerPort`. The read/list policy endpoint is also admin-authorized in the final seed so governance configuration is not implicitly public.

The Vue Admin Governance editor keeps mutation disabled by default until explicitly enabled by the host integration.

## 5. Credential handling

Static source headers reject common secret-bearing header names including Authorization, Cookie and API-key forms.

Use a request-scoped credential provider with `DynamicHeaderTransport` or the host application's approved API client/interceptor. Dynamic credentials are added only to the outbound source request and are not represented in source traces or evidence envelopes.

## 6. Evidence and trace minimization

The source trace stores:

- endpoint/tool identifier;
- a stable hash of parameters rather than raw parameters;
- status;
- timing;
- freshness;
- safe error code/message;
- record count.

It does not intentionally store bearer tokens, connection strings or request credentials.

Evidence envelopes should contain normalized, policy-approved content. Source policy can redact configured fields before Booster/answer composition.

## 7. RAG governance

The RAG path is expected to preserve:

- tenant/vCPPS/AAS filters;
- knowledge-card approval status;
- retired-state exclusion;
- confidentiality metadata;
- source reference;
- page/bbox citation where available.

MongoDB remains authoritative for full card text/governance metadata; Qdrant remains an index, not the content system of record.

## 8. UI security posture

The Vue module:

- stores no long-lived credential;
- contains no hard-coded external source URLs;
- expects host API/session behavior;
- renders structured rationale rather than hidden chain-of-thought;
- does not provide plant-control write actions;
- separates Operator, Developer, Admin and Evidence modes.

## 9. Fail-closed production recommendation

After real host bindings are complete, production configuration should use:

```text
TAAIB_WORKBENCH_REQUIRE_HOST_IDENTITY=true
TAAIB_WORKBENCH_REQUIRE_CONTEXT_AUTHORIZER=true
TAAIB_WORKBENCH_VERIFY_TLS=true
```

Do not enable policy mutation until `AdminAuthorizerPort` maps to the existing platform authorization semantics.

## 10. Final CP05 static hygiene scan

`scripts/security_audit.py` checks for:

- private-key signatures;
- common cloud/source token signatures;
- suspicious password/secret assignments;
- hard-coded external URLs in the production Vue workbench module;
- presence of the evidence-plane HTTP method boundary;
- static secret-header rejection;
- host identity/context authorization hooks;
- admin-policy authorization hooks;
- integrity of both packaged copies of the 100-question matrix.

Run the host repository's approved SAST/dependency/secret scanning in addition to this seed-specific scan.

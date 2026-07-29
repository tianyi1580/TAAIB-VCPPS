# Subscription Requirements Recheck (29 Jul 2026)

Source checked:
- PDF slide deck: TAAIB - vCPPS Platform Tenant-User Subscription Access Hierarchy Slide Version
- DOCX: TAAIB_vCPPS_Subscription_Functional_Requirements.docx

Automated verification rerun: partialGapsFlowTests 64/64, subscriptionFlowTests 27/27, subscriptionTests 33/33.

## Verdict

All functional requirements from Part 1 of the DOCX / slides 1-40 are implemented in code.

The DOCX "Part 2 — Not yet implemented (or only partial)" list is outdated. Those former missing/partial items were completed in earlier work and are now present in code + tests.

What remains is manual/staging validation and a few depth/fidelity nuances below — not missing core features.

## Former DOCX Part 2 status (now complete)

### Previously "Missing"
- Tenant user deactivate / reactivate / resend / change role — Done
- Company logo upload + tenant profile edit — Done
- CAPTCHA on registration — Done (Turnstile)
- Invite phone + country code — Done
- Charge disputed / chargeback webhook handling — Done
- Automatic Cancelled / Expired transitions — Done (lifecycle cron)
- Platform Admin tenant-user override — Done
- Tenant User request additional access — Done
- Editable Tenant User profile UI — Done
- Server-side Save Draft registration API — Done
- Tax/VAT field on registration UI — Done
- MFA enforced via Keycloak required actions — Done (CONFIGURE_TOTP)

### Previously "Partial"
- Invite MFA checkbox persist/enforce — Done
- tenant_documents upload/review UI/API — Done
- Runtime I/O connect API enforcement — Done
- Historical upload scope — Done (upload scope)
- Private cloud route middleware — Done
- OIP 3D route enforcement — Done
- Grafana worker / team / folder / suspend — Done
- Failed-payment / trial background cron — Done
- Export control required — Done
- Registration completeness (tax, MFA note, server draft) — Done
- Downgrade checks for sims / OIP / machines / custom setup — Done
- User statuses PendingTenantApproval / Locked / Deactivated assigned — Done
- Fraud auto-suspend — Done
- Admin dashboard actionable failed-payment / renewals / docs — Done

## Remaining nuances (not core feature gaps)

1. Manual/staging verification still required
2. `Submitted` lifecycle constant exists, but submit currently lands on `EmailVerificationPending`
3. BaSyx governance covers required element groups; some slide 30-32 detailed fields are summarized (especially BillingConfigurationReference)
4. OIP / InfluxDB / Runtime I/O provisioning is entitlement + provisioning-state tracking; Grafana and BaSyx have real integrations
5. Terms-violation / security-incident suspension is available via manual admin suspend reason, not separate specialized workflows
6. User `Locked` can be set by admin; automatic lock-from-failed-login remains Keycloak-side

## Definition of remaining work

- Run manual E2E and role sweeps on staging
- Spot-check external systems (Keycloak, Stripe webhooks, BaSyx payloads, Grafana, OIP/Runtime behavior)
- Fix any defects found during testing

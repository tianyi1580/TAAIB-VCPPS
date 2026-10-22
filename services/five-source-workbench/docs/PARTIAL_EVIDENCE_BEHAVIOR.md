# Partial Evidence and Safe Degradation

The workbench must make failure visible rather than synthesizing certainty.

| Condition | Lifecycle state | Seed behavior |
|---|---|---|
| Selected source adapter not bound | unavailable | create gap; required source becomes error |
| Capability not mapped | unavailable/blocked | no fabricated endpoint call |
| Source policy denies role/capability | blocked | policy decision + gap |
| HTTP/helper failure | unavailable | safe error class only; no secret/raw exception returned |
| Successful call returns no records | no_data | explicit scoped no-data gap |
| Evidence older than source freshness limit | returned but rejected | evidence remains auditable but does not contribute |
| Protected configured field | redacted | copy returned with `[REDACTED]`; redaction event recorded |
| Enforcement not bound | integration gap | no production-grade answer should be treated as releasable |

The existing Enforcement module can and should add stricter domain-specific rules such as approval status, retired SOP state, BP/AMBP boundary checks, safety authority, or business-governance conditions.

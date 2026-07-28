# Subscription Remaining Gaps

This document lists the true remaining gaps after the subscription-module work completed so far. It is intended to capture only the items still needed to reach full compliance with the slide deck requirements.

## Current State

The following areas are already implemented and verified through tests and build checks:

- platform admin roles and permission separation
- tenant roles and permission separation
- approval-before-payment flow
- Stripe payment activation policy support
- registration, review, lifecycle, and tenant dashboard flows
- invite MFA persistence and Keycloak required actions
- tenant document upload/review
- Runtime I/O, OIP, private cloud, and historical upload entitlement enforcement
- failed-payment/trial/fraud lifecycle automation
- tenant-user workflows such as deactivate/reactivate/resend/change-role
- tenant profile/logo editing
- tenant-user self-profile editing
- tenant-user additional-access requests
- Cloudflare Turnstile registration CAPTCHA
- charge dispute / chargeback handling

## True Remaining Gaps

### 1. Complete BaSyx sync coverage

The BaSyx `SubscriptionGovernanceSubmodel` exists and syncs on major lifecycle events, but the full event coverage required by the slide deck is not complete yet.

Still needed:

- sync on invitation resend
- sync on tenant-user role change
- sync on tenant-user activate/deactivate/lock/reactivate
- sync on tenant profile updates
- sync on company logo upload
- sync on access-request create/approve/reject
- sync on supporting-document upload/review
- sync on simulation-usage changes
- sync on historical-upload usage changes
- sync on payment dispute / chargeback status changes

### 2. Full downstream provisioning for all feature systems

Core provisioning is implemented for MongoDB business state, Keycloak access, Grafana tenant setup, Stripe billing linkage, and BaSyx governance sync.

Still needed:

- explicit downstream provisioning workflow for OIP
- explicit downstream provisioning workflow for Runtime I/O
- explicit downstream provisioning workflow for InfluxDB visual access where required
- alignment between entitlement activation and any external system setup for those modules

At the moment, some of these features are correctly enforced and tracked, but not fully provisioned as external systems.

### 3. Exhaustive Stripe event parity

Stripe coverage is already strong. The current implementation handles:

- checkout completed
- invoice paid
- invoice failed
- subscription updated
- subscription deleted
- charge disputed / chargeback

Still needed:

- explicit handling for `customer.subscription.created` if strict event parity is required
- confirm whether any additional Stripe events from the requirements should have dedicated audit/lifecycle handling

### 4. Full app-wide enforcement audit

The subscription and simulation flows already enforce the core chain:

- authentication
- tenant isolation
- tenant lifecycle status
- subscription state
- plan entitlement
- role permission
- resource/scope
- usage limits

Still needed:

- broader audit across the rest of the application to verify every relevant route follows the same enforcement chain
- add missing middleware where any non-subscription or legacy route bypasses one of those checks

### 5. Consultation-hours operational workflow

**Done:** `consultationHoursService` tracks included/used/remaining against plan `consultationHoursIncluded` and `TenantSubscription.consultationHoursUsed`. Ledger entries in `subscription_consultation_hour_entries` with audit events `consultation_hours.consumed` / `consultation_hours.adjustment`. Tenant plan page and platform admin tenant detail expose balances, history, and record/credit flows. BaSyx governance submodel publishes `ConsultationHoursUsed` / remaining on active subscription and usage counters.

## Recommended Implementation Order

1. Complete BaSyx sync coverage
2. Add downstream provisioning hooks/workflows for OIP, Runtime I/O, and related feature systems
3. Add explicit `customer.subscription.created` Stripe handling if required
4. Perform full app-wide enforcement audit
5. Operationalize consultation-hours tracking

## Suggested Definition Of Done

The remaining work can be considered complete when:

- every required BaSyx-trigger event updates the governance submodel
- all feature systems listed in the requirements are either provisioned or intentionally documented as entitlement-only
- required Stripe lifecycle events have explicit handling
- all relevant routes are verified to enforce auth, isolation, lifecycle, plan, role, scope, and quota
- consultation-hours usage is visible and manageable in the product

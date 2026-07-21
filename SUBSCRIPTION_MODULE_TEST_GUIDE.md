# TAAIB vCPPS — Subscription Module Manual Test Guide

**Branch:** `feature/subscription-module`  
**Server base URL:** `https://client.tiemac.com` (or `http://localhost:3000` locally)  
**Client base URL:** `https://client.tiemac.com` (or `http://localhost:5173` locally)

### Contents

1. [Setup Checklist](#before-testing--setup-checklist)
2. [FLOW 2 — End-to-end happy path](#flow-2--end-to-end-happy-path-full-manual-test) — **start here** (19 steps + checkboxes)
3. [Manual Test Flow Checklist](#manual-test-flow-checklist) — step-by-step walkthrough table
4. [Automated Test Results](#automated-test-results-run-before-manual-testing)
5. [Phase 0 — Foundations](#phase-0--foundations-test)
6. [Phase 1a — Registration](#phase-1a--tenant-registration--email-verification)
7. [Phase 1b — Platform Admin](#phase-1b--platform-admin-control-plane)
8. [Phase 1c — Stripe](#phase-1c--stripe-integration)
9. [Phase 1d — Activation & Enforcement](#phase-1d--tenant-activation-enforcement--tenant-screens)
10. [Phase 2 — Advanced Governance](#phase-2--advanced-governance)
11. [Phase 3 — Hardening](#phase-3--hardening)
12. [API Reference (cURL)](#api-reference-for-manual-curl-testing)
13. [MongoDB Queries](#mongodb-verification-queries)
14. [End-to-End Happy Path](#end-to-end-test-scenario-full-happy-path)

---

## Before Testing — Setup Checklist

### Environment requirements

| Requirement | Value |
|-------------|-------|
| `MASTER_ENCRYPTION_KEY` on server | Must be set (any long string, min 20 chars) |
| MongoDB | Connected (existing vcpps DB) |
| Server running | `npm start` in `dashboard/server/` |
| Client running/deployed | `npm run dev` or production build |

### First-time seed

After the server starts, seed the subscription plans once:

```
POST https://client.tiemac.com/api/subscription/admin/seed
Authorization: Bearer <admin_jwt_token>
```

Or click **"Seed plans"** inside the Admin Panel → any tab.

### Required Keycloak roles

**Platform admin roles** (any one grants access to `/subscription/admin`; write/billing/access are scoped per endpoint):

| Role | Purpose | Can do |
|------|---------|--------|
| `platform_super_admin` | Full internal control | Everything |
| `platform_subscription_admin` | Tenant & plan management | Approve/reject tenants, edit plans |
| `platform_support_admin` | View-only onboarding assist | View tenants, audit — no pricing/mapping writes |
| `platform_billing_admin` | Stripe & billing | Payment Config, Stripe Mappings, checkout |
| `platform_access_admin` | Keycloak access mappings | Access Mapping tab |
| `platform_admin` | Legacy catch-all | Same as super (backward compat) |

**Tenant roles** (stored in MongoDB `subscription_tenant_users`, not KC realm roles):

| Role | Purpose |
|------|---------|
| `tenant_admin` | Full tenant control — users, plan, invites |
| `tenant_billing_contact` | Billing & payment contact |
| `simulation_admin` | Manage simulations |
| `simulation_user` | Run simulations |
| `smart_manufacturing_user` | Smart manufacturing modules |
| `intelligence_layer_user` | Intelligence layer features |
| `data_upload_user` | Historical data upload |
| `dashboard_viewer` | View dashboards only |
| `read_only_user` | Read-only access |

**Plan tier roles** (Keycloak realm roles — assigned on provisioning):

| Role | Purpose |
|------|---------|
| `level0` … `level5`, `Pilot`, `Full Scale` | Subscription tier entitlements |

---

## Flow Diagrams & Route Map

Diagrams use **phase boxes** (plain text — works in any viewer) plus a **state diagram image** for lifecycle status transitions.

**Start manual testing here:** [FLOW 2 — End-to-end happy path](#flow-2--end-to-end-happy-path-full-manual-test)

---

### FLOW 1 — Tenant lifecycle state diagram

This is the master state machine for `subscription_tenants.lifecycleStatus`. Use it as your primary reference when testing status transitions.

#### Visual diagram (rendered image)

![Tenant subscription lifecycle state diagram](docs/subscription-tenant-lifecycle.png)

> **Source file:** `docs/subscription-tenant-lifecycle.mmd`  
> **Re-render PNG:** `npx @mermaid-js/mermaid-cli -i docs/subscription-tenant-lifecycle.mmd -o docs/subscription-tenant-lifecycle.png`

#### Mermaid source (copy to [mermaid.live](https://mermaid.live) to edit or export)

```mermaid
stateDiagram-v2
    direction TB

    [*] --> Draft: Save draft (localStorage)
    [*] --> EmailVerificationPending: Submit registration\nPOST /public/register

    EmailVerificationPending --> UnderReview: Verify email\nGET /verify-email?token=
    EmailVerificationPending --> EmailVerificationPending: Resend\nPOST /admin/tenants/:id/resend-verification

    UnderReview --> MoreInfoRequired: Admin Request Info
    UnderReview --> Rejected: Admin Reject
    UnderReview --> ApprovedPendingPayment: Admin Approve (paid plan)
    UnderReview --> Provisioning: Admin Approve (free plan e.g. Level 0)

    MoreInfoRequired --> UnderReview: Tenant resubmits info

    ApprovedPendingPayment --> PaymentPending: Start Checkout\nPOST /checkout
    PaymentPending --> PaymentConfirmed: Stripe webhook\ncheckout.session.completed
    PaymentConfirmed --> Provisioning: Auto provision
    Provisioning --> Active: KC role + Users record + usage counters

    Active --> Suspended: Admin suspend / payment failure
    Suspended --> Active: Admin reactivate

    Rejected --> [*]
```

#### Transition reference (manual testing)

| # | From state | Trigger / action | Route / API | To state | Test ID |
|---|------------|------------------|-------------|----------|---------|
| 1 | `[*]` | Save draft | localStorage on `/subscription/register` | `Draft` | — |
| 2 | `[*]` | Submit registration | `POST /api/subscription/public/register` | `EmailVerificationPending` | T-1a-02 |
| 3 | `EmailVerificationPending` | Verify email | `GET /subscription/verify-email?token=` | `UnderReview` | T-1a-06 |
| 4 | `EmailVerificationPending` | Resend verification | `POST /admin/tenants/:id/resend-verification` | `EmailVerificationPending` | T-1b-09 |
| 5 | `UnderReview` | Admin request info | `POST /admin/tenants/:id/review` action=`request_info` | `MoreInfoRequired` | T-1b-08 |
| 6 | `MoreInfoRequired` | Tenant resubmits | Re-submit registration form | `UnderReview` | — |
| 7 | `UnderReview` | Admin reject | action=`reject` | `Rejected` → `[*]` | T-1b-07 |
| 8 | `UnderReview` | Admin approve (paid plan) | action=`approve` + planId | `ApprovedPendingPayment` | T-1b-06 |
| 9 | `UnderReview` | Admin approve (free plan) | action=`approve` + Level 0 | `Provisioning` | T-1b-05 |
| 10 | `ApprovedPendingPayment` | Start checkout | `POST /tenant/checkout` or admin checkout | `PaymentPending` | T-1c-04 |
| 11 | `PaymentPending` | Stripe payment complete | `POST /webhooks/stripe` (`checkout.session.completed`) | `PaymentConfirmed` | T-1c-06 |
| 12 | `PaymentConfirmed` | Auto provision | `provisioningService` | `Provisioning` | T-1c-06 |
| 13 | `Provisioning` | KC role + Users + counters | `provisionTenant()` | `Active` | T-1b-05, T-1d-01 |
| 14 | `Active` | Admin suspend / payment fail | `POST /admin/tenants/:id/suspend` | `Suspended` | T-2-04 |
| 15 | `Suspended` | Admin reactivate | `POST /admin/tenants/:id/reactivate` | `Active` | — |

---

### FLOW 2 — End-to-end happy path (full manual test)

**This is your main testing guide.** Follow each phase top to bottom. Check `[ ]` as you complete each step.

**Legend:** `Route` = browser URL · `API` = backend call · `Pass` = what you must see to continue

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 0 — PLATFORM ADMIN SETUP                                              │
│ Actor: Platform Admin (platform_admin or platform_billing_admin)            │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 1 │ Test: T-1c-01                                                 │
│             │ Route: /subscription/admin → Payment Config tab               │
│             │ API:  POST /api/subscription/config/bulk/stripe               │
│             │       POST /api/subscription/config/bulk/smtp                 │
│             │ Pass: Flash "saved"; keys show masked (***xyz), not plaintext │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 2 │ Test: T-1c-03                                                 │
│             │ Route: /subscription/admin → Stripe Mappings tab              │
│             │ API:  PUT /api/subscription/admin/payment/plan-mappings       │
│             │ Pass: Level 2 mapped to Stripe product ID + price ID          │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 3 │ Test: Setup                                                    │
│             │ Route: /subscription/admin → any tab → click "Seed plans"       │
│             │ API:  POST /api/subscription/admin/seed                       │
│             │ Pass: subscription_plans collection has Level 0–5 + Pilot     │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 1a — TENANT REGISTRATION                                              │
│ Actor: New Keycloak user (not yet in MongoDB Users collection)              │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 4 │ Test: T-1a-01                                                 │
│             │ Route: Login → App.vue detects firstLogin=true                │
│             │       Auto-redirect to /subscription/register (no sidebar)    │
│             │ Pass: 5-step wizard visible: Organization → Contact →         │
│             │       Subscription → Compliance → Confirm                     │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 5 │ Test: T-1a-02                                                 │
│             │ Route: /subscription/register → fill all required fields        │
│             │       Check all 6 compliance boxes → Submit Application         │
│             │ API:  POST /api/subscription/public/register                  │
│             │ Pass: Success message; DB lifecycleStatus = EmailVerificationPending │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 6 │ Test: T-1a-06                                                 │
│             │ Route: /subscription/verify-email?token=<token>               │
│             │       (from email, or verificationLink in API response)       │
│             │ API:  GET /api/subscription/public/verify-email?token=        │
│             │ Pass: Green checkmark; DB lifecycleStatus = UnderReview       │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 1b — ADMIN REVIEW                                                     │
│ Actor: Platform Admin (platform_subscription_admin or platform_admin)       │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 7 │ Test: T-1b-04                                                 │
│             │ Route: /subscription/admin → Tenants tab                      │
│             │       Filter status = UnderReview → click Review              │
│             │ API:  GET /api/subscription/admin/tenants/:id                 │
│             │ Pass: All registration fields visible; fraudFlag shown        │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 8 │ Test: T-1b-05 (free) or T-1b-06 (paid)                        │
│             │ Route: Review panel → select plan → enter notes → Approve       │
│             │ API:  POST /api/subscription/admin/tenants/:id/review           │
│             │       Body: { "action": "approve", "planId": "<id>" }           │
│             │ Pass: Level 0  → status Active (no payment)                     │
│             │       Level 2+ → status ApprovedPendingPayment                  │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 1c — PAYMENT  (skip entire phase if Level 0 free plan)                  │
│ Actor: Tenant Admin                                                           │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 9  │ Test: T-1c-04                                                │
│              │ Route: /subscription/dashboard → confirm status banner        │
│              │        /subscription/plan → click "Complete Payment (Stripe)" │
│              │ API:  POST /api/subscription/tenant/checkout                   │
│              │ Pass: Stripe checkout page opens in new tab                   │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 10 │ Test: T-1c-06                                                │
│              │ Route: Stripe checkout → card 4242 4242 4242 4242, any future  │
│              │ API:  POST /api/subscription/webhooks/stripe (auto from Stripe)│
│              │ Pass: DB lifecycleStatus = Active; paymentStatus = paid       │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 1d — ACTIVE USAGE & ENFORCEMENT                                       │
│ Actor: Tenant Admin + invited Tenant User                                   │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 11 │ Test: T-1d-01                                                │
│              │ Route: /subscription/dashboard (sidebar: My Dashboard)         │
│              │ API:  GET /api/subscription/tenant/context?companyId=         │
│              │ Pass: Status = Active; plan name; sims 0/N; user count shown    │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 12 │ Test: T-1d-05                                                │
│              │ Route: /dashboard  →  /create-simulation  →  /simulations     │
│              │ Pass: All pages load; NO redirect to subscription dashboard   │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 13 │ Test: T-1d-02                                                │
│              │ Route: /create-simulation → create and save                    │
│              │ API:  POST /savesimulation (1st) → 200 OK                     │
│              │       POST /savesimulation (2nd at limit) → 403 quota exceeded │
│              │ Pass: usage_counters.simulationsCreatedThisPeriod incremented │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 14 │ Test: T-1d-07                                                │
│              │ Route: /subscription/users (sidebar: Manage Users)            │
│              │       Fill invite: email, role (9 options), name, job title   │
│              │ API:  POST /api/subscription/tenant/invite                    │
│              │ Pass: Flash "Invitation sent"; tenant_invitations record created│
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 15 │ Test: T-1d-09                                                │
│              │ Route: /subscription/accept-invitation?token=<token>          │
│              │       (logged in as invited user in Keycloak)                 │
│              │ API:  GET  /api/subscription/public/invitation?token=         │
│              │       POST /api/subscription/public/accept-invitation         │
│              │ Pass: "Welcome!" message; user in subscription_tenant_users   │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 16 │ Test: T-1d-11                                                │
│              │ Route: /subscription/access                                     │
│              │ Pass: Enabled/disabled features match plan entitlements in DB   │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 2 — UPGRADE & AUDIT                                                   │
│ Actor: Tenant Admin → Platform Admin                                        │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 17 │ Test: T-2-01                                                │
│              │ Route: /subscription/plan → enter reason → Submit Upgrade     │
│              │ API:  POST /api/subscription/tenant/upgrade-request           │
│              │ Pass: Request appears in admin Upgrade Requests tab           │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 18 │ Test: T-2-01                                                │
│              │ Route: /subscription/admin → Upgrade Requests → Approve       │
│              │ API:  POST /api/subscription/upgrade-requests/:id/approve     │
│              │ Pass: Tenant plan updated; KC role updated                    │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 19 │ Test: T-1b-12                                                │
│              │ Route: /subscription/admin → Audit Log tab                    │
│              │ API:  GET /api/subscription/admin/audit-logs                  │
│              │ Pass: register, approve, payment, invite, upgrade all logged│
└─────────────────────────────────────────────────────────────────────────────┘
```

**Optional negative tests** (run after happy path):

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ NEGATIVE — GUARD & LIMITS                                                   │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] T-1d-04 │ Register tenant, do NOT approve → login → go to /dashboard    │
│              │ Pass: Redirect to /subscription/dashboard?status=UnderReview   │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] T-1d-08 │ Level 0 tenant (1 user max) → /subscription/users → invite 2nd │
│              │ Pass: 403 "User limit reached for your subscription plan"    │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] T-1d-06 │ Login as legacy user (no subscription_tenants record)        │
│              │ Pass: /dashboard loads normally — no subscription redirect   │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] T-1a-04 │ Submit registration 6× from same IP in 15 min                 │
│              │ Pass: 6th attempt returns 429 Too Many Requests                │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

### FLOW 3 — New user onboarding (firstLogin)

**When to use:** Testing only the registration path before admin approval.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ ONBOARDING — firstLogin → registration → email verify → blocked from app    │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 1 │ Actor: New user                                               │
│             │ Action: Log into Keycloak (first time, not in Users collection)│
│             │ Pass: JWT issued; localStorage firstLogin = true              │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 2 │ Actor: App (automatic)                                         │
│             │ API:  POST /verifyuser (verifyusernew) → status: false         │
│             │ Route: App.vue → router.push(/subscription/register)          │
│             │ Pass: Registration page loads WITHOUT sidebar                 │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 3 │ Actor: New user │ Test: T-1a-01                               │
│             │ Route: /subscription/register                                   │
│             │ Pass: Step 1 Organization form; plan list from GET /public/plans│
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 4 │ Actor: New user │ Test: T-1a-02                               │
│             │ Route: Complete Steps 1–5 → Submit                            │
│             │ API:  POST /api/subscription/public/register                  │
│             │ Pass: lifecycleStatus = EmailVerificationPending              │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 5 │ Actor: New user │ Test: T-1a-06                               │
│             │ Route: /subscription/verify-email?token=<token>               │
│             │ API:  GET /api/subscription/public/verify-email                │
│             │ Pass: lifecycleStatus = UnderReview                           │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 6 │ Actor: New user │ Test: T-1d-04                               │
│             │ Route: Try /dashboard before admin approves                   │
│             │ Pass: Redirect → /subscription/dashboard?status=UnderReview   │
│             │       Status banner explains limited access                   │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Step 7 │ Actor: Platform Admin                                         │
│             │ Route: /subscription/admin → Tenants → Approve                │
│             │ Pass: Status progresses toward Active (see FLOW 2 Phase 1b+)  │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

### FLOW 4 — Router guard (inactive tenant blocked)

**When to use:** Verify subscriptionGuard blocks platform pages but allows subscription screens.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ GUARD DECISION — subscriptionGuard (runs on every platform route)           │
├─────────────────────────────────────────────────────────────────────────────┤
│  Tenant navigates to /dashboard, /simulations, /create-simulation, etc.   │
│                              │                                              │
│                              ▼                                              │
│  CHECK 1: User has platform_admin role?          YES → ALLOW (admin bypass) │
│  CHECK 2: No subscription_tenants record?        YES → ALLOW (legacy user)  │
│  CHECK 3: Status = Active/Provisioning/PaymentConfirmed? YES → ALLOW      │
│  CHECK 4: Target is /subscription/* or / ?     YES → ALLOW                 │
│  CHECK 5: Otherwise (UnderReview, Suspended, Pending…)                     │
│                              │                                              │
│                              ▼                                              │
│  REDIRECT → /subscription/dashboard?status=<currentStatus>                  │
│  Tenant sees status banner + payment CTA if ApprovedPendingPayment          │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────┐
│ GUARD TEST MATRIX — run each row as a separate test                         │
├─────────────────────────────────────────────────────────────────────────────┤
│ Status                  │ /dashboard      │ /subscription/dashboard │ /users │
├─────────────────────────┼─────────────────┼─────────────────────────┼────────┤
│ UnderReview             │ BLOCK → redirect│ ALLOW                   │ ALLOW  │
│ ApprovedPendingPayment  │ BLOCK → redirect│ ALLOW (payment CTA)     │ ALLOW  │
│ Active                  │ ALLOW           │ ALLOW                   │ ALLOW  │
│ Suspended               │ BLOCK → redirect│ ALLOW                   │ ALLOW  │
│ No subscription record  │ ALLOW (legacy)  │ ALLOW                   │ —      │
└─────────────────────────────────────────────────────────────────────────────┘
  Tests: T-1d-04 (blocked) · T-1d-05 (active) · T-1d-06 (legacy)
```

---

### FLOW 5 — Platform admin panel (8 tabs)

**When to use:** Testing each admin tab independently after setup.

**Entry:** `/subscription/admin` · **Role:** any platform admin role

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ /subscription/admin — PLATFORM ADMIN PANEL                                  │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Tab 1 │ Dashboard        │ Test: T-1b-03, T-2-03                      │
│            │ API: GET /api/subscription/admin/analytics                      │
│            │ Pass: Active tenants, under review, renewals, plan distribution │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Tab 2 │ Tenants          │ Test: T-1b-04 … T-1b-09                    │
│            │ API: GET  /admin/tenants                                        │
│            │      POST /admin/tenants/:id/review                            │
│            │      POST /admin/tenants/:id/resend-verification               │
│            │      POST /admin/tenants/:id/checkout                          │
│            │ Pass: Queue filters work; review panel shows full registration │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Tab 3 │ Upgrade Requests │ Test: T-2-01                               │
│            │ API: GET  /api/subscription/upgrade-requests                    │
│            │      POST /upgrade-requests/:id/approve|reject                  │
│            │ Pass: Submitted requests listed; approve updates tenant plan    │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Tab 4 │ Plans            │ Test: T-1b-10                              │
│            │ API: GET /admin/plans · PUT /admin/plans/:id                  │
│            │ Pass: Edit max users/sims; paymentCollectionEnabled toggle    │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Tab 5 │ Stripe Mappings  │ Test: T-1c-03                              │
│            │ API: GET/PUT /admin/payment/plan-mappings (billing admin)       │
│            │ Pass: Plan → Stripe product ID + price ID saved                 │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Tab 6 │ Access Mapping   │ Test: T-1b-11                              │
│            │ API: GET/PUT /admin/access-mappings/:key (access admin)         │
│            │ Pass: Feature → KC resource/scope updated; friendly names shown│
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Tab 7 │ Payment Config   │ Test: T-1c-01, T-1c-02, T-P0-01            │
│            │ API: POST /config/bulk/stripe · POST /config/bulk/smtp          │
│            │ Pass: Keys encrypted; webhook status + payment policies visible │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Tab 8 │ Audit Log        │ Test: T-1b-12                              │
│            │ API: GET /admin/audit-logs                                      │
│            │ Pass: Timestamp, actor email, action type, summary per entry    │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

### FLOW 6 — Tenant admin screens (sidebar)

**When to use:** Testing tenant-facing screens after activation (or while pending).

**Entry:** Sidebar links in Layout.vue (visible after login)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ TENANT SIDEBAR SCREENS                                                      │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] My Dashboard │ Route: /subscription/dashboard    │ Test: T-1d-01, T-1d-04│
│                   │ API:   GET /tenant/context?companyId=                    │
│                   │ Shows: lifecycle status, plan, sim quota, user count     │
│                   │ Pass:  Payment CTA visible if ApprovedPendingPayment      │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Manage Users │ Route: /subscription/users        │ Test: T-1d-07, T-1d-08│
│                   │ API:   GET  /tenant/users?companyId=                       │
│                   │        POST /tenant/invite                                 │
│                   │ Shows: user list + invite form (9 tenant roles)            │
│                   │ Pass:  Invite sent; 403 when at plan user limit            │
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] My Plan      │ Route: /subscription/plan         │ Test: T-1c-04, T-2-01 │
│                   │ API:   GET  /tenant/context                                │
│                   │        POST /tenant/checkout                               │
│                   │        POST /tenant/upgrade-request                        │
│                   │ Shows: plan modules, payment button, upgrade form          │
│                   │ Pass:  Stripe checkout opens; upgrade appears in admin queue│
├─────────────────────────────────────────────────────────────────────────────┤
│  [ ] Access Summary│ Route: /subscription/access      │ Test: T-1d-11         │
│                   │ API:   GET /tenant/context                                 │
│                   │ Shows: enabled/disabled features for current plan          │
│                   │ Pass:  Matches plan_entitlements in MongoDB                │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────┐
│ STANDALONE PAGES (no sidebar)                                               │
├─────────────────────────────────────────────────────────────────────────────┤
│  /subscription/register          │ New tenant 5-step form    │ T-1a-01…05  │
│  /subscription/verify-email      │ Email verification result │ T-1a-06     │
│  /subscription/accept-invitation   │ Team invite acceptance    │ T-1d-09, 10 │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────┐
│ PLATFORM PAGES (require Active status — guard enforced)                     │
├─────────────────────────────────────────────────────────────────────────────┤
│  /dashboard            │ Main dashboard           │ T-1d-05               │
│  /create-simulation    │ Create simulation          │ T-1d-02               │
│  /simulations          │ List simulations           │ T-1d-02, T-1d-03      │
│  /processes            │ Digital twins              │ T-1d-05               │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Route Reference

### UI routes (Vue client)

| Route | Screen | Layout | Who can access | Test IDs |
|-------|--------|--------|----------------|----------|
| `/subscription/register` | Public tenant registration (5 steps) | Standalone (no sidebar) | Any logged-in KC user (firstLogin) | T-1a-01 … T-1a-05 |
| `/subscription/verify-email?token=` | Email verification result | Standalone | Public (token in URL) | T-1a-06, T-1a-07 |
| `/subscription/admin` | Platform admin panel (8 tabs) | With sidebar | Platform admin roles | T-1b-01 … T-1b-12, T-1c-01 … T-1c-03 |
| `/subscription/dashboard` | Tenant status, usage, payment CTA | With sidebar | Tenant admin / users | T-1d-01, T-1d-04 |
| `/subscription/users` | User list + invite form (9 roles) | With sidebar | `tenant_admin` | T-1d-07, T-1d-08 |
| `/subscription/plan` | Plan details, checkout, upgrade request | With sidebar | `tenant_admin` | T-1c-04, T-2-01 |
| `/subscription/access` | Feature access summary (read-only) | With sidebar | Any tenant user | T-1d-11 |
| `/subscription/accept-invitation?token=` | Accept team invitation | Standalone | Logged-in KC user | T-1d-09, T-1d-10 |
| `/subscription/tenant` | Legacy combined dashboard (still works) | With sidebar | Tenant admin | — (prefer `/subscription/dashboard`) |
| `/dashboard`, `/simulations`, etc. | Platform features | With sidebar | Active tenants only | T-1d-02 … T-1d-06 |

**Guard behavior:** Inactive tenants hitting platform routes are redirected to `/subscription/dashboard?status=<lifecycleStatus>`.

### API routes (server — base `/api/subscription`)

| Method | Endpoint | Auth | Purpose | Test IDs |
|--------|----------|------|---------|----------|
| `POST` | `/public/register` | None (rate-limited) | Submit registration | T-1a-02, T-1a-04 |
| `GET` | `/public/verify-email?token=` | None | Verify email | T-1a-06 |
| `GET` | `/public/plans` | None | List public plans | T-1a-01 |
| `GET` | `/public/invitation?token=` | None | Preview invitation | T-1d-09 |
| `POST` | `/public/accept-invitation` | JWT | Accept invitation | T-1d-09 |
| `GET` | `/admin/tenants` | Platform admin | List tenants | T-1b-04 |
| `GET` | `/admin/tenants/:id` | Platform admin | Tenant detail | T-1b-04 |
| `POST` | `/admin/tenants/:id/review` | Platform admin | Approve/reject/request info | T-1b-05 … T-1b-08 |
| `POST` | `/admin/tenants/:id/resend-verification` | Platform admin | Resend email | T-1b-09 |
| `POST` | `/admin/tenants/:id/checkout` | Platform admin | Admin-initiated Stripe checkout | T-1c-04 |
| `POST` | `/admin/tenants/:id/suspend` | Platform admin | Suspend tenant | T-2-04 |
| `POST` | `/admin/tenants/:id/reactivate` | Platform admin | Reactivate tenant | — |
| `GET` | `/admin/plans` | Platform admin | List plans | T-1b-10 |
| `PUT` | `/admin/plans/:id` | Write admin | Edit plan | T-1b-10 |
| `PUT` | `/admin/plans/:id/entitlements/:key` | Write admin | Edit entitlement | — |
| `GET` | `/admin/access-mappings` | Platform admin | List KC mappings | T-1b-11 |
| `PUT` | `/admin/access-mappings/:key` | Access admin | Update mapping | T-1b-11 |
| `GET` | `/admin/payment/plan-mappings` | Platform admin | Stripe plan mappings | T-1c-03 |
| `PUT` | `/admin/payment/plan-mappings` | Billing admin | Save Stripe mapping | T-1c-03 |
| `GET` | `/admin/analytics` | Platform admin | Dashboard stats | T-1b-03, T-2-03 |
| `GET` | `/admin/audit-logs` | Platform admin | Audit trail | T-1b-12 |
| `POST` | `/admin/seed` | Platform admin | Seed plans + mappings | Setup |
| `GET` | `/upgrade-requests` | Platform admin | List upgrade requests | T-2-01 |
| `POST` | `/upgrade-requests/:id/approve` | Platform admin | Approve upgrade | T-2-01 |
| `POST` | `/upgrade-requests/:id/reject` | Platform admin | Reject upgrade | T-2-01 |
| `GET` | `/config?configType=` | Platform admin | Get masked config | T-P0-01 |
| `POST` | `/config/bulk/stripe` | Billing admin | Save Stripe keys (encrypted) | T-P0-01, T-1c-01 |
| `POST` | `/config/bulk/smtp` | Platform admin | Save SMTP (encrypted) | T-1c-02 |
| `POST` | `/webhooks/stripe` | Stripe signature | Payment events | T-1c-05, T-1c-06 |
| `GET` | `/tenant/context?companyId=` | JWT | Tenant status + plan | T-1d-01 |
| `POST` | `/tenant/checkout` | JWT | Tenant-initiated checkout | T-1c-04 |
| `GET` | `/tenant/users?companyId=` | Tenant admin | List users | T-1d-07 |
| `POST` | `/tenant/invite` | Tenant admin | Invite user | T-1d-07, T-1d-08 |
| `POST` | `/tenant/upgrade-request` | Tenant admin | Request plan upgrade | T-2-01 |
| `POST` | `/tenant/enforcement/can-access` | JWT | Feature access check | T-1d-11 |
| `POST` | `/tenant/enforcement/simulation-quota` | JWT | Quota check | T-1d-02 |

### Platform enforcement (legacy endpoints)

| Method | Endpoint | Enforcement | Test IDs |
|--------|----------|-------------|----------|
| `POST` | `/savesimulation` | `enforceSimulationCreate` — quota + access | T-1d-02 |
| `POST` | `/getsimulation` | `enforceSimulationRetrieval` — Level 0 3-day expiry | T-1d-03 |

---

## Manual Test Flow Checklist

> **Primary guide:** Use [FLOW 2](#flow-2--end-to-end-happy-path-full-manual-test) for full step-by-step boxes with pass criteria.  
> This table is a quick reference summary of the same 19 steps.

Follow this order for a complete walkthrough. Check each box as you go.

| Step | Actor | UI Route | API / Action | Expected Status | Test ID |
|------|-------|----------|--------------|-----------------|---------|
| 1 | Platform Admin | `/subscription/admin` → Payment Config | `POST /config/bulk/stripe` | Keys masked in UI | T-1c-01 |
| 2 | Platform Admin | Payment Config → SMTP | `POST /config/bulk/smtp` | SMTP saved encrypted | T-1c-02 |
| 3 | Platform Admin | Stripe Mappings tab | `PUT /admin/payment/plan-mappings` | Mapping saved | T-1c-03 |
| 4 | Platform Admin | Any tab → **Seed plans** | `POST /admin/seed` | Plans in DB | Setup |
| 5 | New KC user | Auto → `/subscription/register` | `firstLogin=true` redirect | 5-step form loads | T-1a-01 |
| 6 | New KC user | Complete all 5 steps → Submit | `POST /public/register` | `EmailVerificationPending` | T-1a-02 |
| 7 | New KC user | `/subscription/verify-email?token=` | `GET /public/verify-email` | `UnderReview` | T-1a-06 |
| 8 | Platform Admin | Tenants tab → Review | — | Registration details + fraud flag | T-1b-04 |
| 9 | Platform Admin | Approve + select plan | `POST /admin/tenants/:id/review` | `ApprovedPendingPayment` or `Active` | T-1b-05/06 |
| 10 | Tenant Admin | `/subscription/dashboard` | `GET /tenant/context` | Status card shows current state | T-1d-01 |
| 11 | Tenant Admin | `/subscription/plan` → Complete Payment | `POST /tenant/checkout` | Stripe opens (paid plan) | T-1c-04 |
| 12 | Stripe | Test card `4242 4242 4242 4242` | `POST /webhooks/stripe` | `Active` | T-1c-06 |
| 13 | Tenant Admin | `/dashboard`, `/create-simulation` | Guard allows | Pages load | T-1d-05 |
| 14 | Tenant Admin | Create simulation | `POST /savesimulation` | 1st OK, 2nd blocked at limit | T-1d-02 |
| 15 | Tenant Admin | `/subscription/users` → Invite | `POST /tenant/invite` | Invitation sent | T-1d-07 |
| 16 | Invited user | `/subscription/accept-invitation?token=` | `POST /public/accept-invitation` | User active in tenant | T-1d-09 |
| 17 | Tenant user | `/subscription/access` | `GET /tenant/context` | Feature list matches plan | T-1d-11 |
| 18 | Tenant Admin | `/subscription/plan` → Upgrade request | `POST /tenant/upgrade-request` | Request in admin queue | T-2-01 |
| 19 | Platform Admin | Upgrade Requests tab → Approve | `POST /upgrade-requests/:id/approve` | Plan updated | T-2-01 |
| 20 | Platform Admin | Audit Log tab | `GET /admin/audit-logs` | All actions logged | T-1b-12 |

---

## Automated Test Results (run before manual testing)

**Last run: 30 Jun 2026**

```bash
cd dashboard/server
npm test
```

Expected: **36/36 tests pass** — unit tests (encryption, config, risk) + integration smoke (routes, views, wiring).

Result:
```
=== Subscription Module Tests ===
12 passed, 0 failed

=== Subscription Integration Smoke Tests ===
24 passed, 0 failed
```

```bash
cd dashboard/client
npm run build
```

Expected: **exit 0**, no TypeScript errors.

Result: **PASS** — `vue-tsc -b && vite build` completed with 0 errors.

**Linter:** No errors in `App.vue`, `Layout.vue`, `PlatformAdminSubscription.vue`, subscription views.

**Live server:** MongoDB auth failed locally — manual UI/API flows require your deployed environment (`client.tiemac.com`) with valid MongoDB + Keycloak credentials.

---

## Phase 0 — Foundations Test

### T-P0-01: Encryption round-trip

**What:** Stripe keys stored by admin are encrypted and only masked back.

1. Ensure `MASTER_ENCRYPTION_KEY` is set on server.
2. Send request:
   ```
   POST /api/subscription/config/bulk/stripe
   Authorization: Bearer <platform_admin_jwt>
   Body: { "secretKey": "sk_test_abc123xyz", "mode": "test" }
   ```
3. Expected response: `{ "status": true, "configs": [...] }` — configs show `maskedValue: "***xyz"` not the real key.
4. Check MongoDB `platform_configurations` collection — `encryptedValue.ciphertext` must be present; **no raw key visible**.

**Pass criteria:** Raw `sk_test_abc123xyz` never appears in DB or API response.

### T-P0-02: Wrong key rejection

**What:** Server with different `MASTER_ENCRYPTION_KEY` cannot decrypt.

1. Save a value with key A.
2. Restart server with different key B.
3. Request the masked config — expect `{ "isSet": false, "error": "Decryption failed" }`.

**Pass criteria:** Decryption fails cleanly, server does not crash.

---

## Phase 1a — Tenant Registration & Email Verification

> **Flow:** [FLOW 3](#flow-3--new-user-onboarding-firstlogin) (onboarding boxes)  
> See [FLOW 2 Phase 1a](#flow-2--end-to-end-happy-path-full-manual-test) steps 4–6.

### T-1a-01: Full registration form renders

1. Navigate to `https://client.tiemac.com/subscription/register` (while logged in to Keycloak).
2. Verify 5-step form loads: **Organization → Contact → Subscription → Compliance → Confirm**.
3. Check the plan selector in Step 3 shows Level 0 through Level 5 + Pilot options.

**Pass criteria:** All 5 steps display; plan list populated.

### T-1a-02: Submit registration

1. Fill in all required fields (marked \*).
2. On Step 4, check all 6 compliance checkboxes.
3. Click **Submit Application**.
4. Expected: Success message "Registration submitted".

**Pass criteria:**
- MongoDB `subscription_tenants` has a new record with `lifecycleStatus: "EmailVerificationPending"`.
- MongoDB `subscription_tenant_users` has a record for the primary contact with `role: "tenant_admin"`.
- MongoDB `tenant_subscriptions` has a record with `paymentStatus: "none"`.

### T-1a-03: Duplicate registration blocked

1. Submit the same email address a second time.
2. Expected: `400` error — "A registration for this email is already in progress".

**Pass criteria:** Second submission rejected.

### T-1a-04: Rate limiting

1. Submit the registration form 6+ times from the same IP within 15 minutes.
2. After the 5th attempt, expect `429 Too Many Requests`.

**Pass criteria:** 6th attempt returns 429.

### T-1a-05: Risk flagging

1. Register with a Gmail/Yahoo/Hotmail address (free email domain).
2. Check `subscription_tenants.fraudFlag` in DB.

**Pass criteria:** `fraudFlag` is `"low"`, not `"none"`.

### T-1a-06: Email verification

**Without SMTP configured (dev mode):**
1. After registration, check the API response for `verificationLink`.
2. Navigate to that URL: `https://client.tiemac.com/subscription/verify-email?token=<token>`.
3. Expected: Green checkmark + "Your application is now under review".
4. Check DB: `lifecycleStatus` changed from `EmailVerificationPending` → `UnderReview`.

**With SMTP configured:**
1. Check the inbox of `primaryContactEmail`.
2. Click the email link.
3. Same result.

**Pass criteria:** Status transitions to `UnderReview`; token cleared from DB.

### T-1a-07: Expired token rejected

1. Use an old/incorrect token: `GET /api/subscription/public/verify-email?token=badtoken`.
2. Expected: `400` — "Invalid or expired verification token".

---

## Phase 1b — Platform Admin Control Plane

> **Route:** `/subscription/admin` — see [FLOW 5](#flow-5--platform-admin-panel-8-tabs) (admin tab boxes)  
> See [FLOW 2 Phase 0 + 1b](#flow-2--end-to-end-happy-path-full-manual-test) steps 1–3, 7–8.

### T-1b-01: Admin panel access control

1. Log in as a user without any platform admin Keycloak role (`platform_admin`, `platform_super_admin`, etc.).
2. Try: `GET /api/subscription/admin/tenants` with their token.
3. Expected: `403 Platform administrator access required`.
4. Log in as `platform_admin` or `platform_subscription_admin` user.
5. Same request → `200` with tenant list.
6. Navigate to `/subscription/admin` — panel loads with 8 tabs.

**Pass criteria:** Non-admins blocked; platform admin roles pass.

### T-1b-02: Admin panel UI — 8 tabs load

1. Navigate to `/subscription/admin` (logged in as platform_admin).
2. Verify **8 tabs** visible: Dashboard, Tenants, Upgrade Requests, Plans, Stripe Mappings, Access Mapping, Payment Config, Audit Log.

**Pass criteria:** All 8 tabs render without errors.

### T-1b-03: Dashboard analytics tab

1. Click **Dashboard** tab.
2. Verify 5 stat cards: Active Tenants, Under Review, Email Pending, Suspended, New This Month.
3. Verify Plan Distribution and Billing panels.

**Pass criteria:** Stats load (may be 0 for new install — that's OK).

### T-1b-04: Tenant queue and status filter

1. Click **Tenants** tab.
2. Use the status dropdown to filter by `UnderReview`.
3. Verify the test tenant from T-1a-06 appears.
4. Click **Review** on that tenant.

**Pass criteria:** Tenant appears in queue; review panel opens with all registration details.

### T-1b-05: Approve tenant (free plan — Level 0)

1. In the review panel, select **Level 0** from the plan dropdown.
2. Enter notes: "Approved for free trial".
3. Click **Approve**.
4. Expected: Success flash; tenant row shows `Provisioning` then `Active`.

**Pass criteria:**
- DB `lifecycleStatus` = `Active` (no payment required for Level 0).
- `tenant_subscriptions.subscriptionStatus` = `active`.
- `tenant_subscriptions.provisioningStatus` = `complete`.
- `usage_counters` record created for current month.
- If Keycloak Admin API is configured: user gets `level0` realm role.

### T-1b-06: Approve tenant (paid plan — Level 2+)

1. Select **Level 2** and click **Approve**.
2. Expected: `lifecycleStatus` = `ApprovedPendingPayment`.
3. **Start Stripe Checkout** button appears.
4. Click it — Stripe checkout page opens in new tab.

**Pass criteria:** Status is `ApprovedPendingPayment`; checkout URL is valid Stripe session URL.

### T-1b-07: Reject tenant

1. Select a `UnderReview` tenant.
2. Enter rejection reason in notes.
3. Click **Reject**.
4. Expected: `lifecycleStatus` = `Rejected`; `rejectionReason` stored in DB.

**Pass criteria:** Status = `Rejected`; `approval_reviews` record created with `action: "reject"`.

### T-1b-08: Request more info

1. On a `UnderReview` tenant, enter a note and click **Request Info**.
2. Expected: `lifecycleStatus` = `MoreInfoRequired`.

**Pass criteria:** Status = `MoreInfoRequired`.

### T-1b-09: Resend verification email

1. Find a tenant in `EmailVerificationPending` status.
2. Click **Resend verification email**.
3. Expected: Flash message "Email resent" (or link shown if SMTP not set).

**Pass criteria:** New token generated in DB; email sent or link returned.

### T-1b-10: Plan management

1. Click **Plans** tab.
2. Click **Edit** on **Level 0**.
3. Change Max Simulations from 1 to 2.
4. Click **Save**.
5. Expected: Flash "Plan updated"; DB `maxSimulationsPerMonth` = 2.

**Pass criteria:** Plan updated in `subscription_plans` collection.

### T-1b-11: Access mapping

1. Click **Access Mapping** tab.
2. Verify all 14+ feature mappings are listed (Simulation Module, BaSyx, Grafana, etc.).
3. Click **Edit** on `grafana_visual_access`.
4. Change scopes to `view, execute`.
5. Click **Save**.
6. Expected: `keycloak_resource_mappings` updated.

**Pass criteria:** Mapping updated without breaking the table.

### T-1b-12: Audit log

1. Click **Audit Log** tab.
2. Verify entries appear for: tenant registration, approve actions, plan edit, config updates.
3. Each entry shows: timestamp, actor email, action type, summary.

**Pass criteria:** All admin actions are audited.

---

## Phase 1c — Stripe Integration

> **Routes:** `/subscription/admin` → Payment Config + Stripe Mappings; `/subscription/plan` → tenant checkout  
> See [FLOW 2 Phase 1c](#flow-2--end-to-end-happy-path-full-manual-test) steps 9–10.

### T-1c-01: Save Stripe configuration from UI

1. Click **Payment Config** tab.
2. Fill in Stripe fields:
   - Mode: `test`
   - Publishable key: `pk_test_...`
   - Secret key: `sk_test_...`
   - Webhook signing secret: `whsec_...`
3. Click **Save Stripe Config**.
4. Expected: Flash "Stripe config saved"; masked values shown.
5. Check DB `platform_configurations` — `configKey: "stripe_secret_key"` exists with `encryptedValue`, **no plaintext key**.

**Pass criteria:** Key stored encrypted; masked in UI.

### T-1c-02: Save SMTP configuration from UI

1. Fill in SMTP fields (host, port, user, password, from address).
2. Click **Save SMTP Config**.
3. Expected: Saved encrypted.

**Pass criteria:** `smtp_pass` stored as encrypted blob in `platform_configurations`.

### T-1c-03: Stripe plan mapping

1. Click **Stripe Mappings** tab.
2. Select **Level 2** plan.
3. Enter Stripe Product ID and Price ID (from Stripe test dashboard).
4. Select billing type: **Monthly**.
5. Click **Save mapping**.
6. Expected: Mapping row appears in the table.

**Pass criteria:** `payment_plan_mappings` record created with `stripeProductId` and `stripePriceId`.

### T-1c-04: Checkout flow (paid plan)

1. Approve a tenant with Level 2 plan → status: `ApprovedPendingPayment`.
2. Ensure Stripe keys and plan mapping are saved (T-1c-01, T-1c-03).
3. Click **Start Stripe Checkout** in the review panel.
4. Expected: Stripe checkout page opens with the correct plan price.

**Pass criteria:** Checkout session created in Stripe; `tenant_subscriptions.checkoutSessionId` stored.

### T-1c-05: Webhook idempotency

1. Send the same Stripe webhook event ID twice to `POST /api/subscription/webhooks/stripe`.
2. First: processed normally.
3. Second: `{ "received": true, "duplicate": true }` — no duplicate record created.

**Pass criteria:** `billing_events` has exactly one record per `externalEventId`.

### T-1c-06: Checkout success flow (end-to-end with Stripe test mode)

1. Complete Stripe test payment (use card `4242 4242 4242 4242`).
2. Stripe sends `checkout.session.completed` webhook.
3. Expected:
   - `tenant.lifecycleStatus` = `Active`
   - `tenant_subscriptions.paymentStatus` = `paid`
   - `tenant_subscriptions.subscriptionStatus` = `active`
   - `billing_events` record created

**Pass criteria:** Tenant automatically activated after webhook.

---

## Phase 1d — Tenant Activation, Enforcement & Tenant Screens

> **Tenant UI routes:** `/subscription/dashboard`, `/subscription/users`, `/subscription/plan`, `/subscription/access`  
> See [FLOW 4](#flow-4--router-guard-inactive-tenant-blocked), [FLOW 6](#flow-6--tenant-admin-screens-sidebar), and [FLOW 2 Phase 1d](#flow-2--end-to-end-happy-path-full-manual-test) steps 11–16.

### T-1d-01: Tenant dashboard loads after activation

1. Log in as the **Tenant Admin** user (the one who registered).
2. Navigate to `/subscription/dashboard` (sidebar: **My Dashboard**).
3. Expected:
   - Status card shows `Active`
   - Plan name shows (e.g., "Level 0 — Trial")
   - Simulations this month: `0 / 1`
   - Active users: count shown
   - Links to **Manage Users** (`/subscription/users`) and **My Plan** (`/subscription/plan`)

**Pass criteria:** Dashboard loads with real data from `GET /tenant/context`.

### T-1d-02: Simulation limit enforcement (backend)

1. Activate a tenant on **Level 0** (1 simulation/month).
2. Create a simulation via `POST /savesimulation` with the tenant's `companyID`.
3. First simulation: `200 OK`.
4. Second simulation: `403` — "Monthly simulation limit reached (1/1)".

**Pass criteria:** Backend blocks second simulation; first one increments `usage_counters.simulationsCreatedThisPeriod`.

### T-1d-03: Level 0 — 3-day simulation expiry

1. Activate a Level 0 tenant.
2. Create a simulation.
3. Check `simulationHistory` record — `createdAt` timestamp stored.
4. The retrieval endpoint enforces a 3-day window.
5. Simulate past the 3-day window: `GET /getsimulation` with a `createdAt` older than 3 days → `403 Level 0 simulation access expired`.

> Note: Manually update `createdAt` in DB to a date > 3 days ago to simulate this without waiting.

**Pass criteria:** Retrieval blocked after 3 days for Level 0.

### T-1d-04: Router guard — unapproved tenant blocked

1. Register a tenant but **do not approve** (status: `UnderReview`).
2. Log in as that tenant's primary user.
3. Navigate to `/dashboard`.
4. Expected: Redirected to `/subscription/dashboard?status=UnderReview`.
5. Status banner shows: "Access is limited while your subscription status is: UnderReview".
6. Sidebar subscription links (`/subscription/dashboard`, `/subscription/users`, `/subscription/plan`) still work.

**Pass criteria:** Platform routes blocked; subscription screens accessible.

### T-1d-05: Router guard — approved tenant has full access

1. Activate a tenant (status: `Active`).
2. Log in as that tenant.
3. Navigate to `/dashboard`, `/create-simulation`, `/processes`.
4. Expected: All pages load normally.

**Pass criteria:** No redirect for `Active` tenants.

### T-1d-06: Legacy company not affected

1. Log in as a user who was registered **before** the subscription module (no `subscription_tenants` record).
2. Navigate to `/dashboard`.
3. Expected: Loads normally — no redirect.

**Pass criteria:** Legacy users bypass subscription guard.

### T-1d-07: User invitation flow

1. Log in as Tenant Admin (active tenant).
2. Navigate to `/subscription/users` (sidebar: **Manage Users**).
3. Fill in invite form: email, role (one of 9 tenant roles), first/last name, job title.
4. Click **Send Invitation**.
5. Expected:
   - `tenant_invitations` record created with `status: "Invited"`.
   - Email sent (or link shown in dev mode).
   - Flash: "Invitation sent".

**Pass criteria:** Invitation record created; email dispatched.

### T-1d-08: User limit enforcement

1. Activate a **Level 0** tenant (1 user max — primary user counts as 1).
2. On `/subscription/users`, try to invite a second user.
3. Expected: `403` — "User limit reached for your subscription plan".

**Pass criteria:** Invite blocked when at plan limit.

### T-1d-09: Accept invitation

1. From invite email (or dev link), navigate to `/subscription/accept-invitation?token=<token>`.
2. Invitation preview shows: company name, role, inviting user, expiry.
3. Click **Accept Invitation** (logged in with Keycloak).
4. Expected:
   - `tenant_invitations.status` = `Accepted`.
   - `subscription_tenant_users` record created with `status: "Active"`.
   - Redirect to `/subscription/tenant` (or navigate to `/subscription/dashboard`).

**Pass criteria:** User added to tenant; invitation marked accepted.

### T-1d-10: Expired invitation rejected

1. Use an invitation token where `expiresAt` is in the past.
2. Expected: `400` — "Invitation has expired".

**Pass criteria:** Expired invite rejected at both preview and accept stages.

### T-1d-11: Access Summary page

1. Log in as a Tenant User (not admin).
2. Navigate to `/subscription/access`.
3. Expected:
   - Plan name shown (e.g., "Level 2 — Basic").
   - List of features: Simulation Module ✓, Smart Manufacturing ✓, BaSyx Visual Access ✓, MongoDB ✗, InfluxDB ✗ (for Level 2).
   - User role shown.
   - "Contact your admin" message.

**Pass criteria:** Enabled/disabled features match the plan entitlements in DB.

### T-1d-12: BaSyx Governance Submodel sync

1. Approve and activate a tenant.
2. Check BaSyx at `https://basyx.tiemac.com/submodels/<base64-encoded-submodel-id>`.
3. Expected: Submodel `SubscriptionGovernanceSubmodel` exists with:
   - `LifecycleStatus` = `Active`
   - `SubscriptionPlanDefinition.PlanCode` = `level0` (or activated level)
   - `UsageCounters.SimulationsCreatedThisPeriod`
   - `ApprovalReviewHistory` with review entries

**Pass criteria:** Submodel present with correct data (BaSyx must be reachable).

---

## Phase 2 — Advanced Governance

### T-2-01: Upgrade request flow

1. Log in as Tenant Admin.
2. Navigate to `/subscription/plan` (sidebar: **My Plan**).
3. Fill upgrade reason and click **Submit Upgrade Request**.
4. Expected: `tenant_upgrade_requests` record with `requestStatus: "submitted"`.
5. Log in as Platform Admin → `/subscription/admin` → **Upgrade Requests** tab.
6. See the request listed.
7. Click **Approve**.
8. Expected: Tenant's plan updated; KC role updated; BaSyx synced.

**Pass criteria:** Full upgrade cycle works end-to-end.

### T-2-02: Downgrade pre-check

1. Activate a tenant with **Level 5** (15 users).
2. Create 10 active users for that tenant.
3. Try to approve a downgrade to **Level 4** (5 users).
4. Expected: Error — "Active users (10) exceed target plan limit (5)".

**Pass criteria:** Downgrade blocked when constraints violated.

### T-2-03: Analytics dashboard shows real data

1. Have at least one Active tenant in the system.
2. Admin Panel → **Dashboard** tab.
3. Verify: Active Tenants count is > 0; Plan Distribution shows the plan code.

**Pass criteria:** Real counts displayed.

### T-2-04: Suspension on payment failure

1. Approve a paid tenant → activate via Stripe.
2. Simulate a `customer.subscription.deleted` Stripe webhook:
   ```
   POST /api/subscription/webhooks/stripe
   stripe-signature: <compute-signature>
   Body: { "id": "evt_test_999", "type": "customer.subscription.deleted", "data": { "object": { "metadata": { "tenantId": "<id>" } } } }
   ```
3. Expected: `lifecycleStatus` = `Suspended`.

**Pass criteria:** Tenant suspended on cancellation event.

---

## Phase 3 — Hardening

### T-3-01: Rate limiting on registration

1. Submit the registration endpoint 6 times from the same IP within 15 minutes.
2. Expected: 6th request returns `429 Too Many Requests`.

**Pass criteria:** 429 after 5 attempts.

### T-3-02: Risk flag visible in admin review

1. Register with `user@gmail.com`.
2. In Admin Panel → Tenants tab → filter `UnderReview` → click tenant.
3. Expected: `fraudFlag: "low"` shown in review panel.

**Pass criteria:** Risk flag visible to admin.

### T-3-03: No plaintext secrets in DB

Run this MongoDB query against `platform_configurations`:
```
db.platform_configurations.find({}, { configKey: 1, encryptedValue: 1, _id: 0 })
```
Expected: Each document has `encryptedValue.ciphertext`, `encryptedValue.iv`, `encryptedValue.tag` — no raw `secretKey` field.

**Pass criteria:** No raw Stripe/SMTP credentials visible in MongoDB.

### T-3-04: Admin role check — plan tier roles do NOT grant admin access

1. Log in as a user who has KC role `level5` but NOT any platform admin role.
2. Try: `GET /api/subscription/admin/tenants`.
3. Expected: `403 Platform administrator access required`.
4. Repeat with `platform_billing_admin` — should access Payment Config but NOT plan edits (write admin required).

**Pass criteria:** `level5` does NOT grant admin access; granular roles are scoped correctly.

---

## Leadership Demo — Slides 13, 14, 19 (CTO evidence)

Use these after deploying the latest subscription module build. All three slides should be demonstrable in under 15 minutes.

### Slide 13 — Tiemac Platform Admin Roles

| Test | Steps | Pass criteria |
|------|-------|---------------|
| **T-D13-01** Role badge | Log in as each KC platform role; open `/subscription/admin` | Header shows role label (e.g. "Support Administrator"); Support shows **Read-only** badge |
| **T-D13-02** Support read-only | As `platform_support_admin`: view tenants, audit, payment config | Can view all tabs; Approve/Reject/Seed/Stripe save buttons hidden or disabled |
| **T-D13-03** Billing scoped | As `platform_billing_admin` | Can edit Payment Config + Stripe mappings; cannot approve tenants or edit plans |
| **T-D13-04** API enforcement | As Support, `POST /admin/tenants/:id/review` | `403 Subscription or Super Administrator access required` |
| **T-D13-05** Legacy compat | As legacy `platform_admin` | Full access unchanged |

API: `GET /api/subscription/admin/me` returns `{ roleLabel, permissions }`.

### Slide 14 — Tenant Admin Roles

| Test | Steps | Pass criteria |
|------|-------|---------------|
| **T-D14-01** Tenant admin | Log in as primary contact (`tenant_admin`) | Manage Users, invite form, upgrade request visible |
| **T-D14-02** Billing contact | Log in as invited `tenant_billing_contact` | Can complete Stripe checkout; **Manage Users** hidden; `GET /tenant/users` → 403 |
| **T-D14-03** Simulation user | Log in as `simulation_user` | Can create/view simulations; cannot delete simulations or manage users |
| **T-D14-04** Read-only | Log in as `read_only_user` | View dashboard/simulations; create/upload/invite blocked (403) |
| **T-D14-05** Route guard | As read-only, navigate to `/subscription/users` | Redirected to tenant dashboard |

API: `GET /api/subscription/tenant/me?companyId=` and `GET /tenant/context` include `permissions`.

### Slide 19 — Stripe / Billing Policies

| Test | Steps | Pass criteria |
|------|-------|---------------|
| **T-D19-01** Policy config | Admin → Payment Config | Five activation policies + failed-payment policy + default billing interval saved |
| **T-D19-02** Level 0 trial | Approve tenant on **Level 0** plan | Provisions immediately; `tenant_subscriptions.subscriptionStatus` = `trial`; no checkout required |
| **T-D19-03** Paid manual | Approve **Level 2** with policy `manual_approval_required` | Status `ApprovedPendingPayment`; tenant completes checkout |
| **T-D19-04** Auto checkout | Set policy `auto_on_approval`; approve paid tenant | Status `PaymentPending`; Stripe session created |
| **T-D19-05** Payment bypass | Set policy `payment_bypass`; approve paid tenant | Provisions without Stripe (policy-driven, not env workaround) |
| **T-D19-06** Pilot manual | Approve **Pilot** plan | `manual_payment` path — awaiting manual quote/payment even if Stripe configured |
| **T-D19-07** Failed payment | Trigger `invoice.payment_failed` webhook | Grace period recorded; immediate suspend if policy = `immediate_suspend` |
| **T-D19-08** Billing interval | Map plan to Stripe with billing type **Monthly** | `tenant_subscriptions.billingInterval` = `month` after checkout |

---

## API Reference for Manual cURL Testing

### Public endpoints (no auth)

```bash
# Register tenant
curl -X POST https://client.tiemac.com/api/subscription/public/register \
  -H "Content-Type: application/json" \
  -d '{"legalName":"ACME Corp","displayName":"ACME","tenantType":"manufacturer","industrySector":"Tire","country":"US","addressLine1":"123 Main St","city":"Detroit","primaryContactFirstName":"John","primaryContactLastName":"Doe","primaryContactEmail":"jdoe@acmecorp.com","primaryContactPhone":"5551234","primaryContactPhoneCountryCode":"+1","primaryContactJobTitle":"CTO","primaryContactCountry":"US","primaryContactTimezone":"America/Detroit","requestedPlanCode":"level0","intendedUseCase":"Test digital twin","expectedUserCount":1,"expectedSimulationsPerMonth":1,"needsHistoricalDataUpload":false,"needsPhysicalMachineConnectivity":"none","needsPrivateCloud":false,"needsOip3d":false,"needsBasyxAccess":false,"needsMongodbAccess":false,"needsInfluxdbAccess":false,"notesToAdmin":"Testing subscription module","acceptedTerms":true,"acceptedPrivacy":true,"dataProcessingConsent":true,"authorizedRepresentativeConfirmed":true,"paymentResponsibilityConfirmed":true,"manualApprovalAcknowledged":true}'

# Verify email
curl "https://client.tiemac.com/api/subscription/public/verify-email?token=<TOKEN>"

# Get public plans
curl "https://client.tiemac.com/api/subscription/public/plans"
```

### Admin endpoints (platform_admin JWT required)

```bash
TOKEN="<platform_admin_jwt>"

# List all tenants
curl -H "Authorization: Bearer $TOKEN" \
  "https://client.tiemac.com/api/subscription/admin/tenants"

# Filter by status
curl -H "Authorization: Bearer $TOKEN" \
  "https://client.tiemac.com/api/subscription/admin/tenants?status=UnderReview"

# Approve tenant
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"approve","planId":"<plan_id>","notes":"Approved"}' \
  "https://client.tiemac.com/api/subscription/admin/tenants/<tenant_id>/review"

# Reject tenant
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"reject","notes":"Does not meet requirements"}' \
  "https://client.tiemac.com/api/subscription/admin/tenants/<tenant_id>/review"

# Request more info
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"request_info","notes":"Please provide business registration number"}' \
  "https://client.tiemac.com/api/subscription/admin/tenants/<tenant_id>/review"

# Save Stripe config (keys stored encrypted in DB — not env)
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"secretKey":"sk_test_xxx","publishableKey":"pk_test_xxx","webhookSecret":"whsec_xxx","mode":"test","currency":"USD"}' \
  "https://client.tiemac.com/api/subscription/config/bulk/stripe"

# Save SMTP config
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"host":"smtp.gmail.com","port":"587","user":"noreply@tiemac.com","pass":"apppassword","from":"noreply@tiemac.com","secure":"false"}' \
  "https://client.tiemac.com/api/subscription/config/bulk/smtp"

# Map plan to Stripe price
curl -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"planId":"<plan_id>","stripeProductId":"prod_xxx","stripePriceId":"price_xxx","billingType":"monthly","displayPrice":49,"currency":"USD"}' \
  "https://client.tiemac.com/api/subscription/admin/payment/plan-mappings"

# Get audit logs
curl -H "Authorization: Bearer $TOKEN" \
  "https://client.tiemac.com/api/subscription/admin/audit-logs"

# Get analytics
curl -H "Authorization: Bearer $TOKEN" \
  "https://client.tiemac.com/api/subscription/admin/analytics"

# Seed plans (first-time setup)
curl -X POST -H "Authorization: Bearer $TOKEN" \
  "https://client.tiemac.com/api/subscription/admin/seed"
```

### Tenant endpoints (tenant_admin or platform_admin JWT)

```bash
TOKEN="<tenant_admin_jwt>"
COMPANY_ID="<mongo_company_id>"

# Get tenant context
curl -H "Authorization: Bearer $TOKEN" \
  "https://client.tiemac.com/api/subscription/tenant/context?companyId=$COMPANY_ID"

# Invite user
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"companyId":"'$COMPANY_ID'","email":"newuser@acmecorp.com","role":"simulation_user","firstName":"Jane","lastName":"Smith","jobTitle":"Engineer"}' \
  "https://client.tiemac.com/api/subscription/tenant/invite"

# Check simulation quota
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"companyId":"'$COMPANY_ID'"}' \
  "https://client.tiemac.com/api/subscription/tenant/enforcement/simulation-quota"

# Check feature access
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"companyId":"'$COMPANY_ID'","featureKey":"basyx_visual_access","scope":"view"}' \
  "https://client.tiemac.com/api/subscription/tenant/enforcement/can-access"

# Submit upgrade request
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"companyId":"'$COMPANY_ID'","requestReason":"Need more users and simulations","requestedUserCount":10,"requestedSimulationVolume":10}' \
  "https://client.tiemac.com/api/subscription/tenant/upgrade-request"
```

---

## MongoDB Verification Queries

Use MongoDB Express at `https://mongo.tiemac.com` or run these in the `vcpps` database:

```javascript
// Check tenant lifecycle status
db.subscription_tenants.find({}, { displayName: 1, lifecycleStatus: 1, fraudFlag: 1 }).sort({ createdAt: -1 })

// Check platform config keys (never show raw secrets)
db.platform_configurations.find({}, { configKey: 1, configType: 1, updatedBy: 1, updatedAt: 1 })

// Check usage counters for this month
const period = new Date().toISOString().slice(0, 7); // e.g., "2026-06"
db.usage_counters.find({ periodKey: period })

// Check billing events (idempotency)
db.billing_events.find().sort({ receivedAt: -1 }).limit(10)

// Check audit trail
db.subscription_audit_logs.find().sort({ eventTimestamp: -1 }).limit(20)

// Check plan entitlements for level2
db.subscription_plans.findOne({ planCode: "level2" }, { _id: 1 })
// then:
db.plan_entitlements.find({ planId: <_id from above> })

// Verify no plaintext secrets
db.platform_configurations.find({ "configKey": "stripe_secret_key" }).pretty()
// Should show: encryptedValue.ciphertext, NOT a raw key
```

---

## End-to-End Test Scenario (Full Happy Path)

See **[FLOW 2 — End-to-end happy path](#flow-2--end-to-end-happy-path-full-manual-test)** for the complete 19-step boxed guide with checkboxes, routes, APIs, and pass criteria.

For lifecycle status transitions, see **[FLOW 1 state diagram](#flow-1--tenant-lifecycle-state-diagram)**.

---

## Known Limitations (Phase 2+ / Future)

| Limitation | Phase |
|------------|-------|
| CAPTCHA on registration form not implemented | Phase 3 |
| MFA enforcement requires Keycloak client-side setup | Phase 3 |
| Grafana auto-provisioning requires Grafana admin credentials in DB config | Phase 2 |
| Contract upload for Pilot/Full Scale not implemented | Phase 2 |
| Grace period auto-suspension (cron job) not implemented | Phase 2 |
| Failed payment grace enforced on API access (no background cron) | Implemented — access blocked after grace expires on next request |
| Webhook retry/dead-letter queue not implemented | Phase 3 |
| Private cloud deployment workflow is placeholder only | Phase 2 |

---

## Quick Troubleshooting

| Problem | Likely cause | Fix |
|---------|-------------|-----|
| All `/api/subscription/admin/*` return 403 | User does not have `platform_admin` KC role | Assign role in Keycloak admin console |
| "MASTER_ENCRYPTION_KEY is required" on server start | Env var not set | Set `MASTER_ENCRYPTION_KEY` in `.env` or container env |
| Email verification link not received | SMTP not configured | Check Admin Panel → Payment Config → SMTP section; dev mode shows link in API response |
| Stripe checkout fails "No Stripe plan mapping" | Stripe mapping not set | Admin Panel → Stripe Mappings tab → save product/price IDs |
| Tenant activated but KC role not assigned | Keycloak Admin API not configured | Set `KEYCLOAK_ADMIN_CLIENT_ID` + `KEYCLOAK_ADMIN_CLIENT_SECRET` on server; or assign role manually |
| BaSyx sync fails silently | BaSyx unreachable | Check `subscription_tenants.syncStatus.basyx.errorMessage`; non-blocking so subscription still works |
| Router guard blocking legacy users | Subscription record accidentally created | Check `subscription_tenants` collection; legacy users should have no record |
| Redirect goes to wrong page | Old bookmark to `/subscription/tenant` | Use `/subscription/dashboard` — guard redirects inactive tenants there |
| Billing admin cannot edit plans | Role scoping working correctly | Use `platform_subscription_admin` or `platform_super_admin` for plan writes |

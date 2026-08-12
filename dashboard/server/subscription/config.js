const TENANT_LIFECYCLE = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  EMAIL_VERIFICATION_PENDING: 'EmailVerificationPending',
  UNDER_REVIEW: 'UnderReview',
  MORE_INFO_REQUIRED: 'MoreInfoRequired',
  APPROVED_PENDING_PAYMENT: 'ApprovedPendingPayment',
  PAYMENT_PENDING: 'PaymentPending',
  PAYMENT_CONFIRMED: 'PaymentConfirmed',
  PROVISIONING: 'Provisioning',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  REJECTED: 'Rejected',
};

const USER_LIFECYCLE = {
  INVITED: 'Invited',
  PENDING_REGISTRATION: 'PendingRegistration',
  EMAIL_VERIFICATION_PENDING: 'EmailVerificationPending',
  PENDING_TENANT_APPROVAL: 'PendingTenantApproval',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  DEACTIVATED: 'Deactivated',
  LOCKED: 'Locked',
};

/**
 * Platform-level Keycloak realm roles (slide 13).
 * All five must be created in the TAAIBRealm in Keycloak.
 */
const PLATFORM_ROLES = {
  SUPER_ADMIN: 'platform_super_admin',          // Full internal Tiemac control
  SUBSCRIPTION_ADMIN: 'platform_subscription_admin', // Manages tenants, approvals, pricing, plan mappings
  SUPPORT_ADMIN: 'platform_support_admin',       // View-only, assists onboarding — cannot change pricing/mappings
  BILLING_ADMIN: 'platform_billing_admin',       // Stripe mappings, billing status, payment records
  ACCESS_ADMIN: 'platform_access_admin',         // Plan-to-KC resource/scope mappings

  // Legacy catch-all (keep for backward compat during KC migration)
  PLATFORM_ADMIN: 'platform_admin',
};

// Helpers used by middleware
const ALL_PLATFORM_ADMIN_ROLES = [
  'platform_super_admin',
  'platform_subscription_admin',
  'platform_support_admin',
  'platform_billing_admin',
  'platform_access_admin',
  'platform_admin',
];

const WRITE_ADMIN_ROLES = [
  'platform_super_admin',
  'platform_subscription_admin',
  'platform_admin',
];

const BILLING_ADMIN_ROLES = [
  'platform_super_admin',
  'platform_billing_admin',
  'platform_admin',
];

const ACCESS_ADMIN_ROLES = [
  'platform_super_admin',
  'platform_access_admin',
  'platform_admin',
];

/**
 * Tenant-level roles (slide 14).
 * These are subscription module roles stored in MongoDB — they are NOT Keycloak realm roles.
 * Keycloak realm roles remain level0–level5, Pilot, Full Scale (tied to subscription plan).
 */
const TENANT_ROLES = {
  TENANT_ADMIN: 'tenant_admin',
  TENANT_BILLING_CONTACT: 'tenant_billing_contact',
  SIMULATION_ADMIN: 'simulation_admin',
  SIMULATION_USER: 'simulation_user',
  SMART_MANUFACTURING_USER: 'smart_manufacturing_user',
  INTELLIGENCE_LAYER_USER: 'intelligence_layer_user',
  DATA_UPLOAD_USER: 'data_upload_user',
  DASHBOARD_VIEWER: 'dashboard_viewer',
  READ_ONLY_USER: 'read_only_user',
};

const TENANT_ROLE_LABELS = {
  tenant_admin: 'Tenant Administrator',
  tenant_billing_contact: 'Tenant Billing Contact',
  simulation_admin: 'Simulation Administrator',
  simulation_user: 'Simulation User',
  smart_manufacturing_user: 'Smart Manufacturing User',
  intelligence_layer_user: 'Intelligence Layer User',
  data_upload_user: 'Data Upload User',
  dashboard_viewer: 'Visual Dashboard Viewer',
  read_only_user: 'Read-Only User',
};

const PLAN_CODES = {
  LEVEL_0: 'level0',
  LEVEL_1: 'level1',
  LEVEL_2: 'level2',
  LEVEL_3: 'level3',
  LEVEL_4: 'level4',
  LEVEL_5: 'level5',
  PILOT: 'pilot',
  FULL_SCALE: 'full_scale',
};

const REVIEW_ACTIONS = {
  APPROVE: 'approve',
  APPROVE_BYPASS: 'approve_bypass', // Per-tenant activate without Stripe (demos)
  REJECT: 'reject',
  REQUEST_INFO: 'request_info',
  ASSIGN_PLAN: 'assign_plan',
};

/** Platform staff roles that super admin can invite from the portal. */
const INVITABLE_PLATFORM_ROLES = [
  PLATFORM_ROLES.SUPPORT_ADMIN,
  PLATFORM_ROLES.SUBSCRIPTION_ADMIN,
  PLATFORM_ROLES.BILLING_ADMIN,
  PLATFORM_ROLES.ACCESS_ADMIN,
];

/** Slide 19 — platform Stripe billing policies (stored in platform_configuration). */
const PAYMENT_ACTIVATION_POLICIES = {
  MANUAL_APPROVAL_REQUIRED: 'manual_approval_required',
  AUTO_ON_APPROVAL: 'auto_on_approval',
  PAYMENT_BYPASS: 'payment_bypass',
  TRIAL_THEN_BILLING: 'trial_then_billing',
  MANUAL_PAYMENT: 'manual_payment',
};

const FAILED_PAYMENT_POLICIES = {
  GRACE_7_DAYS: 'grace_7_days',
  GRACE_14_DAYS: 'grace_14_days',
  IMMEDIATE_SUSPEND: 'immediate_suspend',
};

const BILLING_INTERVALS = {
  MONTH: 'month',
  YEAR: 'year',
  PILOT: 'pilot',
  CUSTOM: 'custom',
};

const CONFIG_TYPES = {
  STRIPE: 'stripe',
  SMTP: 'smtp',
  FEATURE: 'feature',
  GENERAL: 'general',
};

const CONFIG_KEYS = {
  STRIPE_SECRET_KEY: 'stripe_secret_key',
  STRIPE_PUBLISHABLE_KEY: 'stripe_publishable_key',
  STRIPE_WEBHOOK_SECRET: 'stripe_webhook_secret',
  STRIPE_MODE: 'stripe_mode',
  STRIPE_DEFAULT_CURRENCY: 'stripe_default_currency',
  STRIPE_PAYMENT_ACTIVATION_POLICY: 'stripe_payment_activation_policy',
  STRIPE_FAILED_PAYMENT_POLICY: 'stripe_failed_payment_policy',
  STRIPE_LAST_WEBHOOK_AT: 'stripe_last_webhook_at',
  STRIPE_LAST_WEBHOOK_STATUS: 'stripe_last_webhook_status',
  STRIPE_DEFAULT_BILLING_INTERVAL: 'stripe_default_billing_interval',
  SMTP_HOST: 'smtp_host',
  SMTP_PORT: 'smtp_port',
  SMTP_USER: 'smtp_user',
  SMTP_PASS: 'smtp_pass',
  SMTP_FROM: 'smtp_from',
  SMTP_SECURE: 'smtp_secure',
  SMTP_ENVIRONMENT: 'smtp_environment',
  APP_PUBLIC_URL: 'app_public_url',
  TURNSTILE_SITE_KEY: 'turnstile_site_key',
  TURNSTILE_SECRET_KEY: 'turnstile_secret_key',
};

const KEYCLOAK_RESOURCES = {
  SIMULATION_MODULE: 'simulation_module',
  SMART_MANUFACTURING_MODULE: 'smart_manufacturing_module',
  INTELLIGENCE_LAYER_MODULE: 'intelligence_layer_module',
  GRAFANA_VISUAL_ACCESS: 'grafana_visual_access',
  BASYX_VISUAL_ACCESS: 'basyx_visual_access',
  MONGODB_VISUAL_ACCESS: 'mongodb_visual_access',
  INFLUXDB_VISUAL_ACCESS: 'influxdb_visual_access',
  OIP_3D_VISUALIZATION: 'oip_3d_visualization_module',
  HISTORICAL_DATA_UPLOAD: 'historical_data_upload',
  PRIVATE_CLOUD_TENANCY: 'private_cloud_tenancy',
  RUNTIME_IO_MACHINE: 'runtime_io_machine_module',
  TENANT_USER_MANAGEMENT: 'tenant_user_management',
  BILLING_VIEW: 'tenant_billing_view',
  SUBSCRIPTION_ADMIN: 'platform_subscription_admin',
};

module.exports = {
  TENANT_LIFECYCLE,
  USER_LIFECYCLE,
  PLATFORM_ROLES,
  ALL_PLATFORM_ADMIN_ROLES,
  WRITE_ADMIN_ROLES,
  BILLING_ADMIN_ROLES,
  ACCESS_ADMIN_ROLES,
  TENANT_ROLES,
  TENANT_ROLE_LABELS,
  PLAN_CODES,
  REVIEW_ACTIONS,
  INVITABLE_PLATFORM_ROLES,
  PAYMENT_ACTIVATION_POLICIES,
  FAILED_PAYMENT_POLICIES,
  BILLING_INTERVALS,
  CONFIG_TYPES,
  CONFIG_KEYS,
  KEYCLOAK_RESOURCES,
};

/** Subscription module configuration and lifecycle constants */

const FEATURE_FLAG = process.env.SUBSCRIPTION_MODULE_ENABLED !== 'false';

const TENANT_LIFECYCLE = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  EMAIL_VERIFICATION_PENDING: 'EmailVerificationPending',
  UNDER_REVIEW: 'UnderReview',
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

const PAYMENT_PROVIDER_TYPES = {
  STRIPE: 'stripe',
};

const PAYMENT_CONFIG_STATUS = {
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  DISCONNECTED: 'disconnected',
};

const TENANT_USER_ROLES = {
  PLATFORM_ADMIN: 'platform_admin',
  TENANT_ADMIN: 'tenant_admin',
  TENANT_USER: 'tenant_user',
};

const PLATFORM_ADMIN_ROLES = ['platform_admin', 'admin'];

module.exports = {
  FEATURE_FLAG,
  TENANT_LIFECYCLE,
  PAYMENT_PROVIDER_TYPES,
  PAYMENT_CONFIG_STATUS,
  TENANT_USER_ROLES,
  PLATFORM_ADMIN_ROLES,
};

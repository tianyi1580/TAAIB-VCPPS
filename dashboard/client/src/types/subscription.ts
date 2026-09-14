export type TenantLifecycle =
  | 'Draft' | 'Submitted' | 'EmailVerificationPending' | 'UnderReview' | 'MoreInfoRequired'
  | 'ApprovedPendingPayment' | 'PaymentPending' | 'PaymentConfirmed' | 'Provisioning'
  | 'Active' | 'Suspended' | 'Cancelled' | 'Expired' | 'Rejected';

export interface SubscriptionTenant {
  _id: string;
  companyId?: string;
  legalName: string;
  displayName: string;
  website?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  tenantType: string;
  industrySector: string;
  country: string;
  taxId?: string;
  businessRegistrationNumber?: string;
  primaryOperatingLocation?: string;
  companyLogoStorageReference?: string;
  companyLogoFileName?: string;
  primaryContactEmail: string;
  primaryContactFirstName: string;
  primaryContactLastName: string;
  requestedPlanCode?: string;
  lifecycleStatus: TenantLifecycle;
  approvedPlanId?: string;
  fraudFlag?: string;
  registrationSource?: 'authenticated' | 'public_signup';
  submittedAt?: string;
  approvedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  industryTemplateId?: string;
  industryAreaOfInterest?: string;
  industryExplorerRole?: string;
  industryProvisioningStatus?: 'not_selected' | 'selected' | 'provisioning' | 'ready' | 'failed';
  provisionedSimulationId?: string;
}

export interface SubscriptionPlan {
  _id: string;
  planCode: string;
  planName: string;
  planDisplayName: string;
  level: number;
  keycloakRoleName: string;
  isActivePlan: boolean;
  isPublicPlan: boolean;
  planVisibility: string;
  requiresPayment: boolean;
  requiresManualQuote: boolean;
  maxUsers: number;
  unlimitedUsers: boolean;
  maxSimulationsPerMonth: number;
  unlimitedSimulations: boolean;
  trialDurationDays?: number | null;
  displayPrice?: number;
  currency?: string;
  billingType: string;
  description?: string;
  sortOrder: number;
}

export interface PlatformConfigMasked {
  configKey: string;
  maskedValue: string;
  configType: string;
  updatedBy?: string;
  updatedAt?: string;
  isSet: boolean;
}

export interface AccessMapping {
  featureKey: string;
  featureLabel: string;
  keycloakResourceName: string;
  scopes: string[];
  appliesToPlanCodes: string[];
  isActive: boolean;
  description?: string;
  syncStatus?: 'pending' | 'synced' | 'failed';
  lastSyncedToKeycloakAt?: string;
  syncFailureReason?: string;
}

export interface PlanMapping {
  _id?: string;
  planId: string | SubscriptionPlan;
  planCode: string;
  planName: string;
  stripeProductId?: string;
  stripePriceId?: string;
  billingType?: string;
  displayPrice?: number;
  currency?: string;
  isActiveMapping: boolean;
  requiresManualQuote: boolean;
}

export interface TenantUser {
  _id: string;
  userEmail: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  phoneCountryCode?: string;
  timezone?: string;
  preferredLanguage?: string;
  jobTitle?: string;
  department?: string;
  country?: string;
  mfaRequired?: boolean;
  role: string;
  status: string;
  isPrimaryContact: boolean;
}

export interface TenantAccessRequest {
  _id: string;
  requestedByEmail: string;
  currentRole: string;
  requestedRole: string;
  requestReason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNotes?: string;
}

export interface TenantFeatureProvisioning {
  _id?: string;
  featureKey: string;
  externalSystem: string;
  desiredState: 'required' | 'not_required';
  status: 'pending' | 'provisioned' | 'suspended' | 'not_required' | 'error';
  statusReason?: string;
  provisionedAt?: string;
  suspendedAt?: string;
}

export const TENANT_ROLE_LABELS: Record<string, string> = {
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

export interface UsageCounter {
  periodKey: string;
  simulationsCreatedThisPeriod: number;
  maxSimulationsAllowedThisPeriod: number;
  activeUserCount: number;
  maxAllowedUsers: number;
  usageLimitStatus: string;
}

export interface TenantPermissions {
  canManageUsers: boolean;
  canInviteUsers: boolean;
  canRequestUpgrade: boolean;
  canManageBilling: boolean;
  canStartCheckout: boolean;
  canCreateSimulation: boolean;
  canEditSimulation: boolean;
  canDeleteSimulation: boolean;
  canViewSimulation: boolean;
  canUseSmartManufacturing: boolean;
  canUseIntelligenceLayer: boolean;
  canUploadData: boolean;
  canViewDashboards: boolean;
  readOnly: boolean;
  dashboardViewer: boolean;
  role?: string | null;
  roleLabel?: string;
}

export interface ConsultationHoursSummary {
  included: number;
  used: number;
  remaining: number;
  planCode?: string | null;
  lowBalance?: boolean;
  recentEntries?: Array<{
    _id: string;
    entryType: string;
    hours: number;
    description?: string;
    sessionDate?: string;
    recordedBy: string;
    balanceAfter?: number;
    createdAt?: string;
  }>;
}

export interface TenantContext {
  tenant: SubscriptionTenant | null;
  tenantUser: TenantUser | null;
  subscription: { subscriptionStatus: string; paymentStatus: string; provisioningStatus: string; activatedAt?: string; renewalDate?: string; consultationHoursUsed?: number } | null;
  plan: SubscriptionPlan | null;
  currentPlan?: SubscriptionPlan | null;
  upgradePaymentPending?: boolean;
  entitlements: Array<{ featureKey: string; featureLabel: string; enabled: boolean; scopes: string[] }>;
  featureProvisioning?: TenantFeatureProvisioning[];
  usage: UsageCounter | null;
  permissions?: TenantPermissions | null;
  consultationHours?: ConsultationHoursSummary | null;
  isTiemac?: boolean;
  canMarkIndustryTemplates?: boolean;
  industryExplorer?: {
    templateId?: string | null;
    provisioningStatus?: 'not_selected' | 'selected' | 'provisioning' | 'ready' | 'failed' | string;
  } | null;
}

export interface IndustryExplorerOption {
  id: string;
  label: string;
}

export interface IndustryExplorerSummaryPanel {
  id: string;
  title: string;
  body: string;
  tone: 'blue' | 'teal' | 'orange' | 'neutral';
  order: number;
  enabled: boolean;
}

export interface IndustryExplorerContent {
  pageKicker?: string;
  defaultTitle?: string;
  summaryPanels?: IndustryExplorerSummaryPanel[];
  fallbackProvisioned?: string;
  fallbackCanDo?: string;
  fallbackLocked?: string;
  copyLockedMessage?: string;
  trialExpiredMessage?: string;
  noStartersMessage?: string;
  provisioningMessages?: Record<string, string>;
  panels?: {
    provisionedHeading?: string;
    canDoHeading?: string;
    lockedHeading?: string;
  };
  guide?: {
    title?: string;
    subtitle?: string;
    upgradeHint?: string;
    steps?: Array<{
      id?: string;
      title?: string;
      body?: string;
      actionLabel?: string;
      actionKey?: 'run_baseline' | 'open_intelligence' | 'open_smart_manufacturing' | string;
    }>;
  };
  actions?: Record<string, string>;
  areaOfInterestOptions?: IndustryExplorerOption[];
  roleOptions?: IndustryExplorerOption[];
}

export interface IndustryExplorerTemplate {
  templateId: string;
  displayName: string;
  version?: string;
  status?: string;
  summary?: string;
  defaultStartRoute?: string;
  provisionedHtml?: string;
  canDoHtml?: string;
  lockedHtml?: string;
  provisionedText?: string;
  canDoText?: string;
  lockedText?: string;
  videoUrl?: string;
  sortOrder?: number;
}

export interface IndustryExplorerModule {
  key: string;
  label: string;
  kind: 'spa' | 'external' | string;
  href: string;
  query?: Record<string, string>;
  externalHref?: string;
  enabled: boolean;
  lockedReason?: string | null;
}

export interface IndustryExplorerPayload {
  accessLevel?: string | null;
  planCode?: string | null;
  content?: IndustryExplorerContent | null;
  template?: IndustryExplorerTemplate | null;
  selection?: {
    templateId?: string | null;
    areaOfInterest?: string | null;
    areaOfInterestLabel?: string;
    role?: string | null;
    roleLabel?: string;
  };
  provisioning?: {
    status: 'not_selected' | 'selected' | 'provisioning' | 'ready' | 'failed' | string;
    userMessage?: string;
    starterSimulationId?: string | null;
    starterSimulationSMID?: string | null;
    starterSimulationName?: string | null;
  };
  trial?: {
    startsAt?: string | null;
    endsAt?: string | null;
    remainingMs?: number | null;
    remainingLabel?: string | null;
    expired?: boolean;
  };
  modules?: IndustryExplorerModule[];
  copy?: {
    canCopyCustomize?: boolean;
    reason?: string | null;
    message?: string | null;
  };
  upgrade?: {
    required?: boolean;
    existingEndpoint?: string;
  };
  areaOfInterestOptions?: IndustryExplorerOption[];
  roleOptions?: IndustryExplorerOption[];
}

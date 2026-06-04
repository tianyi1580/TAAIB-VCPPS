export interface SubscriptionPlan {
  _id: string;
  planCode: string;
  planName: string;
  level: number;
  keycloakRoleName: string;
  maxUsers: number;
  maxSimulationsPerMonth: number;
  requiresPayment: boolean;
  isVisible?: boolean;
}

export interface SubscriptionTenant {
  _id: string;
  companyId: string;
  companyName: string;
  primaryContactEmail: string;
  lifecycleStatus: string;
  approvedPlanId?: string;
}

export interface PaymentConfigurationMasked {
  configurationId: string;
  providerType: string;
  label: string;
  mode: string;
  status: string;
  publishableKeyMasked?: string;
}

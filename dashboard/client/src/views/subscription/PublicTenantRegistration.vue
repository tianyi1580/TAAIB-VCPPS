<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { publicApi } from '../../api/subscriptionApi';
import keycloak from '../../auth/keycloak';
import { startLogin } from '../../auth/logoutChain';
import type { SubscriptionPlan } from '../../types/subscription';

const route = useRoute();
const isPublicSignup = computed(() => route.meta.signupMode === 'public' || route.path === '/subscription/signup');

const DRAFT_KEY = computed(() => isPublicSignup.value ? 'subscription_public_signup_draft' : 'subscription_registration_draft');
const TOTAL_STEPS = 5;

const step = ref(1);
const plans = ref<SubscriptionPlan[]>([]);
const industryTemplates = ref<Array<{ templateId: string; displayName: string; summary?: string }>>([]);
const areaOfInterestOptions = ref<Array<{ id: string; label: string }>>([]);
const roleOptions = ref<Array<{ id: string; label: string }>>([]);
const loading = ref(false);
const error = ref('');
const successMsg = ref('');
const verifyLink = ref('');
const draftSaved = ref(false);
const turnstileSiteKey = ref('');
const turnstileEnabled = ref(false);
const turnstileToken = ref('');
const turnstileWidgetId = ref<string | null>(null);

const form = ref({
  // Step 1 — Organization
  legalName: '',
  displayName: '',
  tenantType: '',
  industrySector: '',
  manufacturingSegment: '',
  country: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  businessRegistrationNumber: '',
  taxId: '',
  website: '',
  employeeCount: '',
  annualRevenueRange: '',
  primaryOperatingLocation: '',
  billingAddressSameAsBusiness: true,
  billingAddress: {
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    postalCode: '',
    country: '',
  },
  // Step 2 — Contact
  primaryContactFirstName: '',
  primaryContactLastName: '',
  primaryContactEmail: keycloak.tokenParsed?.email || '',
  primaryContactEmailConfirm: keycloak.tokenParsed?.email || '',
  primaryContactPhone: '',
  primaryContactPhoneCountryCode: '+1',
  primaryContactJobTitle: '',
  primaryContactDepartment: '',
  primaryContactCountry: '',
  primaryContactTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
  primaryContactPreferredLanguage: 'en',
  primaryContactPreferredCurrency: 'USD',
  keycloakUserId: keycloak.tokenParsed?.sub || '',
  // Step 3 — Subscription request
  requestedPlanCode: '',
  intendedUseCase: '',
  industryTemplateId: '',
  industryAreaOfInterest: '',
  industryExplorerRole: '',
  manufacturingUseCaseType: '',
  expectedUserCount: 1,
  expectedSimulationsPerMonth: 1,
  needsHistoricalDataUpload: false,
  needsPhysicalMachineConnectivity: 'none',
  needsPrivateCloud: false,
  needsOip3d: false,
  needsBasyxAccess: false,
  needsMongodbAccess: false,
  needsInfluxdbAccess: false,
  requestedStartDate: '',
  notesToAdmin: '',
  // Step 4 — Compliance
  acceptedTerms: false,
  acceptedPrivacy: false,
  dataProcessingConsent: false,
  exportControlConfirmed: false,
  authorizedRepresentativeConfirmed: false,
  paymentResponsibilityConfirmed: false,
  manualApprovalAcknowledged: false,
  communicationConsent: false,
});

const stepLabels = ['Organization', 'Contact', 'Subscription', 'Compliance', 'Submitted'];
const progress = computed(() => Math.round(((step.value - 1) / (TOTAL_STEPS - 1)) * 100));
const emailsMatch = computed(() => form.value.primaryContactEmail === form.value.primaryContactEmailConfirm);
const selectedIndustryTemplate = computed(() =>
  industryTemplates.value.find((t) => t.templateId === form.value.industryTemplateId) || null
);
const selectedAreaLabel = computed(() =>
  areaOfInterestOptions.value.find((o) => o.id === form.value.industryAreaOfInterest)?.label || ''
);
const selectedRoleLabel = computed(() =>
  roleOptions.value.find((o) => o.id === form.value.industryExplorerRole)?.label || ''
);

const canSubmit = computed(() =>
  form.value.acceptedTerms &&
  form.value.acceptedPrivacy &&
  form.value.dataProcessingConsent &&
  form.value.exportControlConfirmed &&
  form.value.authorizedRepresentativeConfirmed &&
  form.value.paymentResponsibilityConfirmed &&
  form.value.manualApprovalAcknowledged &&
  (!turnstileEnabled.value || !!turnstileToken.value)
);

function setTurnstileToken(token: string) {
  turnstileToken.value = token;
}

async function ensureTurnstile() {
  if (!turnstileEnabled.value || !turnstileSiteKey.value || typeof window === 'undefined') return;
  const w = window as Window & { turnstile?: { render: (...args: unknown[]) => string; reset: (id?: string) => void } };
  if (!document.getElementById('cf-turnstile-script')) {
    await new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.id = 'cf-turnstile-script';
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Failed to load CAPTCHA'));
      document.head.appendChild(s);
    });
  }
  const renderAttempt = () => {
    const el = document.getElementById('turnstile-container');
    if (!el || !w.turnstile || turnstileWidgetId.value) return false;
    turnstileWidgetId.value = w.turnstile.render(el, {
      sitekey: turnstileSiteKey.value,
      callback: (token: string) => setTurnstileToken(token),
      'expired-callback': () => setTurnstileToken(''),
      'error-callback': () => setTurnstileToken(''),
    });
    return true;
  };
  if (!renderAttempt()) {
    setTimeout(renderAttempt, 0);
  }
}

// ─── Draft persistence ───────────────────────────────────────────────────────
async function saveDraft() {
  localStorage.setItem(DRAFT_KEY.value, JSON.stringify(form.value));
  draftSaved.value = true;
  try {
    await publicApi.saveRegistrationDraft({ ...form.value });
  } catch {
    // local draft still saved; server draft optional until org/contact fields filled
  }
  setTimeout(() => (draftSaved.value = false), 2000);
}

function loadDraft() {
  const saved = localStorage.getItem(DRAFT_KEY.value);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      // Only restore non-identity fields (keep KC values fresh)
      const { primaryContactEmail, primaryContactEmailConfirm, keycloakUserId, ...rest } = parsed;
      Object.assign(form.value, rest);
    } catch { /* ignore */ }
  }
}

function clearDraft() {
  localStorage.removeItem(DRAFT_KEY.value);
}

// ─── Per-step validation ─────────────────────────────────────────────────────
function validateStep(s: number): string {
  const f = form.value;
  if (s === 1) {
    if (!f.legalName.trim())      return 'Legal / Registered Name is required.';
    if (!f.displayName.trim())    return 'Display Name is required.';
    if (!f.tenantType)            return 'Tenant Type is required.';
    if (!f.industrySector.trim()) return 'Industry Sector is required.';
    if (!f.country.trim())        return 'Country is required.';
    if (!f.addressLine1.trim())   return 'Address Line 1 is required.';
    if (!f.city.trim())           return 'City is required.';
  }
  if (s === 2) {
    if (!f.primaryContactFirstName.trim()) return 'First Name is required.';
    if (!f.primaryContactLastName.trim())  return 'Last Name is required.';
    if (!f.primaryContactEmail.trim())     return 'Business Email is required.';
    if (!f.primaryContactEmailConfirm.trim()) return 'Please confirm your Business Email.';
    if (!emailsMatch.value)                return 'Email addresses do not match.';
    if (!f.primaryContactPhone.trim())     return 'Phone number is required.';
    if (!f.primaryContactJobTitle.trim())  return 'Job Title is required.';
    if (!f.primaryContactCountry.trim())   return 'Country of User is required.';
    if (!isPublicSignup.value && !f.keycloakUserId) return 'Session error — please log out and log in again.';
  }
  if (s === 3) {
    if (!f.requestedPlanCode)          return 'Please select a subscription level.';
    if (!f.intendedUseCase.trim())     return 'Intended use case is required.';
  }
  if (s === 4) {
    if (!f.acceptedTerms)                     return 'You must accept the Terms of Use.';
    if (!f.acceptedPrivacy)                   return 'You must accept the Privacy Policy.';
    if (!f.dataProcessingConsent)             return 'Data processing consent is required.';
    if (!f.exportControlConfirmed)            return 'Export control confirmation is required.';
    if (!f.authorizedRepresentativeConfirmed) return 'Please confirm you are an authorized representative.';
    if (!f.paymentResponsibilityConfirmed)    return 'Please confirm billing authorization.';
    if (!f.manualApprovalAcknowledged)        return 'Please acknowledge the manual approval process.';
  }
  return '';
}

// ─── Navigation ──────────────────────────────────────────────────────────────
function next() {
  const err = validateStep(step.value);
  if (err) { error.value = err; return; }
  error.value = '';
  if (step.value < TOTAL_STEPS) step.value++;
}
function prev() { error.value = ''; if (step.value > 1) step.value--; }

async function submit() {
  const err = validateStep(4);
  if (err) { error.value = err; return; }
  if (turnstileEnabled.value && !turnstileToken.value) {
    error.value = 'Please complete the CAPTCHA verification.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const now = new Date().toISOString();
    const payload = {
      ...form.value,
      isPublicSignup: isPublicSignup.value,
      submittedByEmail: !isPublicSignup.value
        ? (keycloak.tokenParsed?.email || form.value.primaryContactEmail)
        : undefined,
      acceptedTermsAt: form.value.acceptedTerms ? now : undefined,
      acceptedTermsVersion: '1.0',
      acceptedTermsIp: '',
      acceptedPrivacyAt: form.value.acceptedPrivacy ? now : undefined,
      dataProcessingConsentAt: form.value.dataProcessingConsent ? now : undefined,
      turnstileToken: turnstileToken.value,
    };
    if (isPublicSignup.value) {
      delete (payload as Record<string, unknown>).keycloakUserId;
    }
    // Do not send confirm-email field to server
    delete (payload as Record<string, unknown>).primaryContactEmailConfirm;
    const res = await publicApi.register(payload);
    clearDraft();
    if (res.companyId) {
      localStorage.setItem('companyID', String(res.companyId));
    }
    if (!isPublicSignup.value) {
      // Mark firstLogin done so App.vue stops redirecting to register
      localStorage.setItem('firstLogin', 'false');
    }

    // If SMTP not configured, server returns the verify link with token.
    if (res.verificationLink) {
      verifyLink.value = res.verificationLink;
      try {
        const url = new URL(res.verificationLink);
        const token = url.searchParams.get('token');
        if (token) sessionStorage.setItem('pendingVerificationToken', token);
      } catch { /* ignore */ }
    }

    // Auto-verify inline only for authenticated registration (user already logged in)
    if (!isPublicSignup.value && res.verificationLink) {
      try {
        const url = new URL(res.verificationLink);
        const token = url.searchParams.get('token');
        if (token) {
          await publicApi.verifyEmail(token);
          successMsg.value = 'Registration submitted and email verified automatically! Your application is now under review.';
          sessionStorage.removeItem('pendingVerificationToken');
        }
      } catch {
        successMsg.value = 'Registration submitted! Use the verification link below to verify your email:';
      }
    } else if (res.verificationLink) {
      successMsg.value = 'Sign-up request submitted! Please verify your email using the link below. After verification, your application will be reviewed by our team.';
    } else {
      successMsg.value = isPublicSignup.value
        ? 'Sign-up request submitted! Check your email to verify your address. Once verified, your application will be under review.'
        : 'Registration submitted! Check your email for the verification link.';
    }
    step.value = TOTAL_STEPS;
  } catch (e: unknown) {
    const axiosErr = e as { response?: { status?: number; data?: { message?: string } }; message?: string };
    if (axiosErr?.response?.status === 429) {
      error.value = 'Too many attempts. Please wait 10 seconds and try again.';
    } else if (axiosErr?.response?.data?.message) {
      error.value = axiosErr.response.data.message;
    } else if (axiosErr?.message) {
      error.value = axiosErr.message;
    } else {
      error.value = 'Registration failed. Please try again.';
    }
  } finally {
    loading.value = false;
  }
}

const tenantTypes = ['manufacturer', 'university', 'research_lab', 'consultant', 'system_integrator', 'government', 'startup', 'enterprise', 'other'];
const connectivityOptions = [
  { value: 'none', label: 'None' },
  { value: 'one', label: 'One machine' },
  { value: 'multiple', label: 'Multiple machines' },
  { value: 'unlimited', label: 'Unlimited / Custom' },
];
const useCaseTypes = ['discrete', 'continuous', 'batch', 'hybrid', 'research', 'training', 'demo', 'pilot'];
const revenueRanges = ['Under $1M', '$1M–$10M', '$10M–$50M', '$50M–$200M', '$200M+'];
const languages = [{ code: 'en', label: 'English' }, { code: 'fr', label: 'French' }, { code: 'de', label: 'German' }, { code: 'es', label: 'Spanish' }, { code: 'ar', label: 'Arabic' }];
const currencies = [{ code: 'USD', label: 'USD — US Dollar' }, { code: 'EUR', label: 'EUR — Euro' }, { code: 'GBP', label: 'GBP — British Pound' }, { code: 'AED', label: 'AED — UAE Dirham' }, { code: 'CAD', label: 'CAD — Canadian Dollar' }];

const mfaEnrolled = computed(() => {
  if (isPublicSignup.value) return false;
  // Check KC token for MFA — amr claim includes 'otp' if MFA used
  const amr: string[] = (keycloak.tokenParsed as Record<string, unknown>)?.amr as string[] || [];
  return amr.includes('otp') || amr.includes('mfa') || amr.includes('sms');
});

function goToLogin() {
  startLogin(keycloak, window.location.origin + '/');
}

onMounted(async () => {
  loadDraft();
  try {
    const runtime = await publicApi.getRuntimeConfig();
    turnstileSiteKey.value = runtime.turnstileSiteKey || '';
    turnstileEnabled.value = !!runtime.turnstileEnabled && !!runtime.turnstileSiteKey;
  } catch {
    turnstileEnabled.value = false;
  }
  const res = await publicApi.getPlans();
  plans.value = res.plans || [];
  try {
    const catalog = await publicApi.getIndustryTemplates();
    industryTemplates.value = catalog.templates || [];
    areaOfInterestOptions.value = catalog.areaOfInterestOptions || [];
    roleOptions.value = catalog.roleOptions || [];
  } catch {
    industryTemplates.value = [];
    areaOfInterestOptions.value = [];
    roleOptions.value = [];
  }
});

watch(step, async (value) => {
  if (value === 4) await ensureTurnstile();
});
</script>

<template>
  <div class="min-h-screen bg-gray-900 text-gray-100 flex items-center justify-center p-4">
    <div class="w-full max-w-2xl bg-gray-800 rounded-xl shadow-lg p-8">

      <h1 class="text-2xl font-bold text-[#ECBE41] mb-1">
        {{ isPublicSignup ? 'Sign Up for TAAIB vCPPS' : 'Register for TAAIB vCPPS' }}
      </h1>
      <p class="text-sm text-gray-400 mb-2">
        {{ isPublicSignup ? 'Public tenant sign-up request' : `Step ${step} of ${TOTAL_STEPS}: ${stepLabels[step - 1]}` }}
      </p>
      <p v-if="isPublicSignup && step < TOTAL_STEPS" class="text-xs text-gray-500 mb-2">
        No account required to submit. After admin approval you will receive an email with login instructions.
      </p>
      <p v-if="isPublicSignup" class="text-xs text-gray-500 mb-4">
        Already have an account?
        <button type="button" class="text-[#ECBE41] underline ml-1" @click="goToLogin">Sign in</button>
      </p>

      <!-- Status banner -->
      <div v-if="step < TOTAL_STEPS" class="mb-4 p-3 bg-blue-900/30 border border-blue-700 rounded text-xs text-blue-300">
        No payment is required until your application is manually approved by a TAAIB Platform Administrator.
      </div>

      <!-- Progress bar -->
      <div class="w-full bg-gray-700 rounded-full h-1.5 mb-6">
        <div class="bg-[#ECBE41] h-1.5 rounded-full transition-all" :style="{ width: `${progress}%` }" />
      </div>

      <p v-if="error" class="text-red-400 mb-4 text-sm">{{ error }}</p>
      <p v-if="draftSaved" class="text-green-400 mb-2 text-xs">Draft saved</p>

      <!-- Step 1: Organization -->
      <div v-if="step === 1" class="space-y-3">
        <input v-model="form.legalName" placeholder="Legal / Registered Name *" class="input" :class="{'border-red-500': !form.legalName.trim() && error}" />
        <input v-model="form.displayName" placeholder="Display Name (shown in platform) *" class="input" :class="{'border-red-500': !form.displayName.trim() && error}" />
        <select v-model="form.tenantType" class="input" :class="{'border-red-500': !form.tenantType && error}">
          <option value="">Tenant Type *</option>
          <option v-for="t in tenantTypes" :key="t" :value="t">{{ t.replace(/_/g, ' ') }}</option>
        </select>
        <input v-model="form.industrySector" placeholder="Industry Sector *" class="input" :class="{'border-red-500': !form.industrySector.trim() && error}" />
        <input v-model="form.manufacturingSegment" placeholder="Manufacturing Segment (e.g. tire, pharma)" class="input" />
        <input v-model="form.country" placeholder="Country *" class="input" :class="{'border-red-500': !form.country.trim() && error}" />
        <input v-model="form.addressLine1" placeholder="Address Line 1 *" class="input" :class="{'border-red-500': !form.addressLine1.trim() && error}" />
        <input v-model="form.addressLine2" placeholder="Address Line 2" class="input" />
        <div class="grid grid-cols-3 gap-2">
          <input v-model="form.city" placeholder="City *" class="input" />
          <input v-model="form.state" placeholder="State/Region" class="input" />
          <input v-model="form.postalCode" placeholder="Postal Code" class="input" />
        </div>
        <input v-model="form.businessRegistrationNumber" placeholder="Business Registration Number" class="input" />
        <input v-model="form.taxId" placeholder="Tax / VAT / GST ID" class="input" />
        <input v-model="form.website" placeholder="Website" class="input" />
        <div class="grid grid-cols-2 gap-2">
          <input v-model="form.employeeCount" placeholder="Employees (approx.)" class="input" />
          <select v-model="form.annualRevenueRange" class="input">
            <option value="">Annual Revenue Range</option>
            <option v-for="r in revenueRanges" :key="r" :value="r">{{ r }}</option>
          </select>
        </div>
        <input v-model="form.primaryOperatingLocation" placeholder="Primary Operating Location (if different from address)" class="input" />

        <!-- Billing address -->
        <label class="flex items-center gap-2 text-sm">
          <input v-model="form.billingAddressSameAsBusiness" type="checkbox" />
          Billing address same as business address
        </label>
        <div v-if="!form.billingAddressSameAsBusiness" class="space-y-2 border border-gray-600 rounded p-3">
          <p class="text-xs text-gray-400">Billing Address</p>
          <input v-model="form.billingAddress.addressLine1" placeholder="Address Line 1" class="input" />
          <input v-model="form.billingAddress.addressLine2" placeholder="Address Line 2" class="input" />
          <div class="grid grid-cols-3 gap-2">
            <input v-model="form.billingAddress.city" placeholder="City" class="input" />
            <input v-model="form.billingAddress.state" placeholder="State" class="input" />
            <input v-model="form.billingAddress.postalCode" placeholder="Postal Code" class="input" />
          </div>
          <input v-model="form.billingAddress.country" placeholder="Country" class="input" />
        </div>
      </div>

      <!-- Step 2: Contact -->
      <div v-if="step === 2" class="space-y-3">
        <div class="grid grid-cols-2 gap-3">
          <input v-model="form.primaryContactFirstName" placeholder="First Name *" class="input" :class="{'border-red-500': !form.primaryContactFirstName.trim() && error}" />
          <input v-model="form.primaryContactLastName" placeholder="Last Name *" class="input" :class="{'border-red-500': !form.primaryContactLastName.trim() && error}" />
        </div>
        <input v-model="form.primaryContactEmail" type="email" placeholder="Business Email *" class="input" :class="{'border-red-500': !form.primaryContactEmail.trim() && error}" />
        <div>
          <input v-model="form.primaryContactEmailConfirm" type="email" placeholder="Confirm Business Email *" class="input" :class="{ 'border-red-500': (form.primaryContactEmailConfirm && !emailsMatch) || (!form.primaryContactEmailConfirm.trim() && error) }" />
          <p v-if="form.primaryContactEmailConfirm && !emailsMatch" class="text-xs text-red-400 mt-1">Emails do not match</p>
        </div>
        <div class="grid grid-cols-3 gap-2">
          <input v-model="form.primaryContactPhoneCountryCode" placeholder="+1" class="input" />
          <input v-model="form.primaryContactPhone" placeholder="Phone *" class="input col-span-2" :class="{'border-red-500': !form.primaryContactPhone.trim() && error}" />
        </div>
        <input v-model="form.primaryContactJobTitle" placeholder="Job Title *" class="input" :class="{'border-red-500': !form.primaryContactJobTitle.trim() && error}" />
        <input v-model="form.primaryContactDepartment" placeholder="Department / Function" class="input" />
        <input v-model="form.primaryContactCountry" placeholder="Country of User *" class="input" :class="{'border-red-500': !form.primaryContactCountry.trim() && error}" />
        <input v-model="form.primaryContactTimezone" placeholder="Timezone *" class="input" />
        <div class="grid grid-cols-2 gap-2">
          <select v-model="form.primaryContactPreferredLanguage" class="input">
            <option v-for="l in languages" :key="l.code" :value="l.code">{{ l.label }}</option>
          </select>
          <select v-model="form.primaryContactPreferredCurrency" class="input">
            <option v-for="c in currencies" :key="c.code" :value="c.code">{{ c.label }}</option>
          </select>
        </div>
        <!-- MFA status (authenticated flow only) -->
        <div v-if="!isPublicSignup" class="p-3 rounded border text-xs" :class="mfaEnrolled ? 'bg-green-900/30 border-green-700 text-green-300' : 'bg-amber-900/30 border-amber-700 text-amber-300'">
          MFA status: {{ mfaEnrolled ? 'Enrolled via Keycloak' : 'Not enrolled yet — MFA will be required after approval (Keycloak CONFIGURE_TOTP). You can also set it up now in Keycloak account settings.' }}
        </div>
        <div v-else class="p-3 rounded border text-xs bg-blue-900/30 border-blue-700 text-blue-300">
          Your platform login account will be created after a TAAIB administrator approves this sign-up request.
        </div>
      </div>

      <!-- Step 3: Subscription Request -->
      <div v-if="step === 3" class="space-y-3">
        <select v-model="form.requestedPlanCode" class="input" :class="{'border-red-500': !form.requestedPlanCode && error}">
          <option value="">Select subscription level *</option>
          <option v-for="p in plans" :key="p.planCode" :value="p.planCode">
            {{ p.planDisplayName }}{{ p.requiresPayment ? ' (paid — payment after approval)' : ' (free)' }}
          </option>
        </select>

        <div class="rounded border border-gray-600 bg-gray-900/60 p-3 space-y-3">
          <p class="text-sm font-medium text-[#ECBE41]">Industry starter vCPPS</p>
          <p class="text-xs text-gray-400">
            Select one prebuilt industry use case. After approval the platform provisions this starter — you do not configure a plant.
          </p>
          <p v-if="!industryTemplates.length" class="text-xs text-amber-300">
            Tiemac has not published industry starters yet. You can continue without a selection and choose one after login.
          </p>
          <template v-else>
            <div>
              <label class="text-xs text-gray-400 block mb-1">Industry use case</label>
              <select v-model="form.industryTemplateId" class="input">
                <option value="">Select an industry starter (optional)</option>
                <option v-for="t in industryTemplates" :key="t.templateId" :value="t.templateId">
                  {{ t.displayName }}
                </option>
              </select>
            </div>
            <div>
              <label class="text-xs text-gray-400 block mb-1">Primary area of interest</label>
              <select v-model="form.industryAreaOfInterest" class="input">
                <option value="">Select area of interest (optional)</option>
                <option v-for="o in areaOfInterestOptions" :key="o.id" :value="o.id">{{ o.label }}</option>
              </select>
            </div>
            <div>
              <label class="text-xs text-gray-400 block mb-1">Role</label>
              <select v-model="form.industryExplorerRole" class="input">
                <option value="">Select your role (optional)</option>
                <option v-for="o in roleOptions" :key="o.id" :value="o.id">{{ o.label }}</option>
              </select>
            </div>
            <div v-if="selectedIndustryTemplate" class="text-xs text-gray-300 bg-gray-800 rounded p-3 space-y-1">
              <p class="font-medium text-gray-100">{{ selectedIndustryTemplate.displayName }}</p>
              <p v-if="selectedIndustryTemplate.summary">{{ selectedIndustryTemplate.summary }}</p>
              <p v-else>This starter is a complete Simulation/vCPPS workspace. Area of interest only changes Start Here guidance — it does not rebuild the plant.</p>
              <p v-if="selectedAreaLabel">Focus: {{ selectedAreaLabel }}</p>
              <p v-if="selectedRoleLabel">Role: {{ selectedRoleLabel }}</p>
            </div>
          </template>
        </div>

        <textarea v-model="form.intendedUseCase" placeholder="Intended use case * (brief description)" class="input h-20 resize-none" :class="{'border-red-500': !form.intendedUseCase.trim() && error}" />
        <select v-model="form.manufacturingUseCaseType" class="input">
          <option value="">Manufacturing use case type (recommended)</option>
          <option v-for="u in useCaseTypes" :key="u" :value="u">{{ u }}</option>
        </select>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="text-xs text-gray-400">Expected Users *</label>
            <input v-model.number="form.expectedUserCount" type="number" min="1" class="input mt-1" />
          </div>
          <div>
            <label class="text-xs text-gray-400">Simulations/month *</label>
            <input v-model.number="form.expectedSimulationsPerMonth" type="number" min="1" class="input mt-1" />
          </div>
        </div>
        <div>
          <label class="text-xs text-gray-400 block mb-1">Physical machine connectivity *</label>
          <select v-model="form.needsPhysicalMachineConnectivity" class="input">
            <option v-for="o in connectivityOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </div>
        <div class="grid grid-cols-2 gap-2 text-sm">
          <label class="flex items-center gap-2"><input v-model="form.needsBasyxAccess" type="checkbox" />BaSyx visual access</label>
          <label class="flex items-center gap-2"><input v-model="form.needsMongodbAccess" type="checkbox" />MongoDB visual access</label>
          <label class="flex items-center gap-2"><input v-model="form.needsInfluxdbAccess" type="checkbox" />InfluxDB visual access</label>
          <label class="flex items-center gap-2"><input v-model="form.needsOip3d" type="checkbox" />OIP 3D Visualization</label>
          <label class="flex items-center gap-2"><input v-model="form.needsHistoricalDataUpload" type="checkbox" />Historical data upload</label>
          <label class="flex items-center gap-2"><input v-model="form.needsPrivateCloud" type="checkbox" />Private cloud tenancy</label>
        </div>
        <div>
          <label class="text-xs text-gray-400 block mb-1">Requested start date (optional)</label>
          <input v-model="form.requestedStartDate" type="date" class="input" />
        </div>
        <textarea v-model="form.notesToAdmin" placeholder="Notes to platform administrator" class="input h-20 resize-none" />
      </div>

      <!-- Step 4: Compliance -->
      <div v-if="step === 4" class="space-y-4 text-sm">
        <p class="text-gray-300">Please read and accept the following before submitting. Fields marked * are required.</p>
        <label class="flex items-start gap-3">
          <input v-model="form.acceptedTerms" type="checkbox" class="mt-1" />
          <span>I accept the <a href="#" class="text-[#ECBE41] underline">Terms of Use</a> for the TAAIB vCPPS Platform. *</span>
        </label>
        <label class="flex items-start gap-3">
          <input v-model="form.acceptedPrivacy" type="checkbox" class="mt-1" />
          <span>I accept the <a href="#" class="text-[#ECBE41] underline">Privacy Policy</a>. *</span>
        </label>
        <label class="flex items-start gap-3">
          <input v-model="form.dataProcessingConsent" type="checkbox" class="mt-1" />
          <span>I consent to data processing as described in the Privacy Policy, including cross-border data transfer where applicable. *</span>
        </label>
        <label class="flex items-start gap-3">
          <input v-model="form.exportControlConfirmed" type="checkbox" class="mt-1" />
          <span>I confirm that our intended use complies with applicable export control regulations, including industrial simulation and machine connectivity. *</span>
        </label>
        <label class="flex items-start gap-3">
          <input v-model="form.authorizedRepresentativeConfirmed" type="checkbox" class="mt-1" />
          <span>I confirm I am an authorized representative of the organization named above. *</span>
        </label>
        <label class="flex items-start gap-3">
          <input v-model="form.paymentResponsibilityConfirmed" type="checkbox" class="mt-1" />
          <span>I confirm that I am authorized to initiate billing after administrator approval. *</span>
        </label>
        <label class="flex items-start gap-3">
          <input v-model="form.manualApprovalAcknowledged" type="checkbox" class="mt-1" />
          <span>I understand that access is subject to TAAIB Platform Administrator manual approval before any payment is requested. *</span>
        </label>
        <label class="flex items-start gap-3">
          <input v-model="form.communicationConsent" type="checkbox" class="mt-1" />
          <span>I consent to receive support, billing, onboarding, and security communications from Tiemac. (Recommended)</span>
        </label>
        <div v-if="turnstileEnabled" class="pt-2">
          <p class="text-xs text-gray-400 mb-2">Security verification</p>
          <div id="turnstile-container" class="min-h-[70px]" />
        </div>
      </div>

      <!-- Step 5: Submitted -->
      <div v-if="step === TOTAL_STEPS" class="text-center py-6">
        <div v-if="successMsg">
          <div class="text-5xl mb-4">✓</div>
          <h2 class="text-xl font-bold text-[#ECBE41] mb-3">{{ isPublicSignup ? 'Sign-Up Request Submitted' : 'Application Submitted' }}</h2>
          <p class="text-gray-300 mb-2">{{ successMsg }}</p>
          <a v-if="verifyLink" :href="verifyLink" class="inline-block px-4 py-2 bg-[#ECBE41] text-black rounded font-medium mb-4">Verify Email Now</a>
          <button v-if="isPublicSignup" type="button" class="inline-block px-4 py-2 bg-gray-700 text-gray-200 rounded font-medium mb-4 ml-2" @click="goToLogin">Back to Sign In</button>
          <div class="mt-4 p-4 bg-gray-900 rounded text-left text-xs text-gray-400 space-y-1">
            <p class="text-gray-300 font-medium mb-2">What happens next:</p>
            <p>1. Verify your email using the link sent to {{ form.primaryContactEmail }}</p>
            <p>2. A TAAIB Platform Administrator will review your application</p>
            <p>3. You will be notified of the decision</p>
            <p>4. If approved, payment is requested only for paid subscription tiers</p>
            <p>5. Once provisioned, you can invite users and access the platform</p>
          </div>
        </div>
        <div v-else class="text-gray-400">Ready to submit. Click Submit Application below.</div>
      </div>

      <!-- Navigation -->
      <div class="flex justify-between mt-8">
        <div class="flex gap-2">
          <button v-if="step > 1 && step < TOTAL_STEPS" class="px-4 py-2 bg-gray-700 rounded hover:bg-gray-600 text-sm" @click="prev">Back</button>
          <button v-if="step < TOTAL_STEPS" class="px-3 py-2 bg-gray-700 rounded hover:bg-gray-600 text-xs text-gray-400" @click="saveDraft">Save Draft</button>
        </div>
        <div v-if="step < 1" />
        <button
          v-if="step < TOTAL_STEPS - 1"
          class="px-4 py-2 bg-[#ECBE41] text-black rounded font-medium hover:bg-yellow-400"
          @click="next"
        >
          Next
        </button>
        <button
          v-else-if="step === TOTAL_STEPS - 1"
          class="px-4 py-2 bg-green-600 text-white rounded font-medium hover:bg-green-500 disabled:opacity-50"
          :disabled="loading || !canSubmit"
          @click="submit"
        >
          {{ loading ? 'Submitting…' : 'Submit Application' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.input {
  width: 100%;
  padding: 0.5rem 0.75rem;
  background: rgb(17 24 39);
  border: 1px solid rgb(75 85 99);
  border-radius: 0.25rem;
  font-size: 0.875rem;
  color: rgb(243 244 246);
  outline: none;
}

.input:focus {
  border-color: #ecbe41;
}
</style>

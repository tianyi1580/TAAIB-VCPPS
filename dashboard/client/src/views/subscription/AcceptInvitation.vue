<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { publicApi } from '../../api/subscriptionApi';
import KeycloakAuthLayout from '../../components/auth/KeycloakAuthLayout.vue';

const KEYCLOAK_LOGIN_URL =
  'https://keycloak.tiemac.com/realms/TAAIBRealm/protocol/openid-connect/auth?client_id=taaib-vcpps-public&redirect_uri=https%3A%2F%2Fclient.tiemac.com%2F&response_type=code&scope=openid';

const route = useRoute();
const token = String(route.query.token || '');

const status = ref<'loading' | 'preview' | 'done' | 'error'>('loading');
const invitation = ref<{
  invitedEmail: string;
  invitedRole: string;
  invitedBy: string;
  expiresAt: string;
  tenant?: { displayName: string; country: string };
} | null>(null);
const error = ref('');
const successMsg = ref('');
const loading = ref(false);
const showPassword = ref(false);
const showConfirmPassword = ref(false);

const form = ref({
  firstName: '',
  lastName: '',
  password: '',
  confirmPassword: '',
});

onMounted(async () => {
  if (!token) {
    status.value = 'error';
    error.value = 'Missing invitation token.';
    return;
  }
  try {
    const data = await publicApi.getInvitation(token);
    invitation.value = data.invitation;
    form.value.firstName = (data.invitation as { firstName?: string })?.firstName || '';
    form.value.lastName = (data.invitation as { lastName?: string })?.lastName || '';
    status.value = 'preview';
  } catch (e: unknown) {
    const ax = e as { response?: { data?: { message?: string } } };
    status.value = 'error';
    error.value = ax.response?.data?.message || (e instanceof Error ? e.message : 'Invalid or expired invitation.');
  }
});

function validate(): string {
  if (!form.value.password) return 'Password is required.';
  if (form.value.password.length < 8) return 'Password must be at least 8 characters.';
  if (form.value.password !== form.value.confirmPassword) return 'Passwords do not match.';
  return '';
}

async function accept() {
  const err = validate();
  if (err) { error.value = err; return; }
  loading.value = true;
  error.value = '';
  try {
    const data = await publicApi.acceptInvitation({
      token,
      password: form.value.password,
      confirmPassword: form.value.confirmPassword,
      firstName: form.value.firstName,
      lastName: form.value.lastName,
    });
    successMsg.value = data.message || 'Account created. You can now sign in.';
    status.value = 'done';
  } catch (e: unknown) {
    const ax = e as { response?: { data?: { message?: string } } };
    error.value = ax.response?.data?.message || (e instanceof Error ? e.message : 'Failed to accept invitation.');
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <KeycloakAuthLayout
    :title="status === 'done' ? 'You are in' : status === 'error' ? 'Invitation' : 'Accept invitation'"
    :centered="status === 'done' || status === 'error' || status === 'loading'"
  >
    <p v-if="status === 'loading'" class="kc-auth-hint">Loading invitation…</p>

    <template v-else-if="status === 'done'">
      <p class="kc-auth-alert kc-auth-alert--ok">{{ successMsg }}</p>
      <p class="kc-auth-hint">Use your email and the password you just created to sign in.</p>
      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__actions pf-v5-u-pt-xs">
          <a :href="KEYCLOAK_LOGIN_URL" class="pf-v5-c-button pf-m-primary pf-m-block">Sign in</a>
        </div>
      </div>
    </template>

    <template v-else-if="status === 'error'">
      <p class="kc-auth-alert">{{ error }}</p>
      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__actions pf-v5-u-pt-xs">
          <a :href="KEYCLOAK_LOGIN_URL" class="pf-v5-c-button pf-m-secondary pf-m-block">Back to Sign In</a>
        </div>
      </div>
    </template>

    <form v-else-if="invitation" class="pf-v5-c-form" @submit.prevent="accept">
      <p v-if="error" class="kc-auth-alert">{{ error }}</p>
      <p class="kc-auth-hint">
        Join <strong>{{ invitation.tenant?.displayName || 'the organization' }}</strong>
        as <strong>{{ invitation.invitedRole?.replace(/_/g, ' ') }}</strong>.
        Invited by {{ invitation.invitedBy }}.
      </p>
      <p class="kc-auth-hint">Set a password for <strong>{{ invitation.invitedEmail }}</strong> — you do not need an existing login.</p>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__group-label pf-v5-u-pb-xs">
          <label class="pf-v5-c-form__label" for="firstName">
            <span class="pf-v5-c-form__label-text">First name</span>
          </label>
        </div>
        <div class="pf-v5-c-form__group-control">
          <span class="pf-v5-c-form-control">
            <input id="firstName" v-model="form.firstName" type="text" autocomplete="given-name" />
          </span>
        </div>
      </div>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__group-label pf-v5-u-pb-xs">
          <label class="pf-v5-c-form__label" for="lastName">
            <span class="pf-v5-c-form__label-text">Last name</span>
          </label>
        </div>
        <div class="pf-v5-c-form__group-control">
          <span class="pf-v5-c-form-control">
            <input id="lastName" v-model="form.lastName" type="text" autocomplete="family-name" />
          </span>
        </div>
      </div>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__group-label pf-v5-u-pb-xs">
          <label class="pf-v5-c-form__label" for="password">
            <span class="pf-v5-c-form__label-text">Create password</span>
          </label>
        </div>
        <div class="pf-v5-c-form__group-control">
          <span class="pf-v5-c-form-control pf-m-icon">
            <input
              id="password"
              v-model="form.password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="new-password"
              required
            />
            <button class="pf-v5-c-button pf-m-control" type="button" @click="showPassword = !showPassword">
              {{ showPassword ? 'Hide' : 'Show' }}
            </button>
          </span>
        </div>
      </div>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__group-label pf-v5-u-pb-xs">
          <label class="pf-v5-c-form__label" for="confirmPassword">
            <span class="pf-v5-c-form__label-text">Confirm password</span>
          </label>
        </div>
        <div class="pf-v5-c-form__group-control">
          <span class="pf-v5-c-form-control pf-m-icon">
            <input
              id="confirmPassword"
              v-model="form.confirmPassword"
              :type="showConfirmPassword ? 'text' : 'password'"
              autocomplete="new-password"
              required
            />
            <button class="pf-v5-c-button pf-m-control" type="button" @click="showConfirmPassword = !showConfirmPassword">
              {{ showConfirmPassword ? 'Hide' : 'Show' }}
            </button>
          </span>
        </div>
      </div>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__actions pf-v5-u-pt-xs">
          <button class="pf-v5-c-button pf-m-primary pf-m-block" type="submit" :disabled="loading">
            {{ loading ? 'Creating account…' : 'Create password and join' }}
          </button>
        </div>
      </div>
    </form>
  </KeycloakAuthLayout>
</template>

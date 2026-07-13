<script setup lang="ts">
import { ref } from 'vue';
import { publicApi } from '../../api/subscriptionApi';
import KeycloakAuthLayout from '../../components/auth/KeycloakAuthLayout.vue';

const KEYCLOAK_LOGIN_URL =
  'https://keycloak.tiemac.com/realms/TAAIBRealm/protocol/openid-connect/auth?client_id=taaib-vcpps-public&redirect_uri=https%3A%2F%2Fclient.tiemac.com%2F&response_type=code&scope=openid';

const form = ref({
  username: '',
  email: '',
  firstName: '',
  lastName: '',
  password: '',
  confirmPassword: '',
});

const showPassword = ref(false);
const showConfirmPassword = ref(false);
const loading = ref(false);
const error = ref('');
const success = ref(false);
const successMsg = ref('');

function validate(): string {
  const f = form.value;
  if (!f.username.trim()) return 'Username is required.';
  if (!/^[a-zA-Z0-9._-]{3,64}$/.test(f.username.trim())) {
    return 'Username must be 3–64 characters (letters, numbers, . _ - only).';
  }
  if (!f.email.trim()) return 'Email is required.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return 'Invalid email address.';
  if (!f.firstName.trim()) return 'First name is required.';
  if (!f.lastName.trim()) return 'Last name is required.';
  if (!f.password) return 'Password is required.';
  if (f.password.length < 8) return 'Password must be at least 8 characters.';
  if (f.password !== f.confirmPassword) return 'Passwords do not match.';
  return '';
}

async function submit() {
  const err = validate();
  if (err) { error.value = err; return; }
  loading.value = true;
  error.value = '';
  try {
    const res = await publicApi.accountSignup({ ...form.value });
    success.value = true;
    successMsg.value = res.message || 'Request submitted! We will email you when an administrator approves your account.';
  } catch (e: unknown) {
    const axiosErr = e as { response?: { data?: { message?: string } }; message?: string };
    error.value = axiosErr?.response?.data?.message || axiosErr?.message || 'Sign-up failed. Please try again.';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <KeycloakAuthLayout
    :title="success ? 'Request submitted' : 'Sign up for your account'"
    :centered="success"
  >
    <template v-if="success">
      <p class="kc-auth-alert kc-auth-alert--ok">{{ successMsg }}</p>
      <p class="kc-auth-hint">After approval you will receive an email. Sign in to complete organization registration.</p>
      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__actions pf-v5-u-pt-xs pf-v5-u-flex-wrap">
          <a :href="KEYCLOAK_LOGIN_URL" class="pf-v5-c-button pf-m-primary pf-m-block">Back to Sign In</a>
        </div>
      </div>
    </template>

    <form v-else id="kc-form-signup" class="pf-v5-c-form" @submit.prevent="submit">
      <p v-if="error" class="kc-auth-alert">{{ error }}</p>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__group-label pf-v5-u-pb-xs">
          <label for="username" class="pf-v5-c-form__label">
            <span class="pf-v5-c-form__label-text">
              Username
              <span class="pf-v5-c-form__label-required" aria-hidden="true">*</span>
            </span>
          </label>
        </div>
        <span class="pf-v5-c-form-control">
          <input
            id="username"
            v-model="form.username"
            type="text"
            autocomplete="username"
            required
          />
        </span>
      </div>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__group-label pf-v5-u-pb-xs">
          <label for="email" class="pf-v5-c-form__label">
            <span class="pf-v5-c-form__label-text">
              Email
              <span class="pf-v5-c-form__label-required" aria-hidden="true">*</span>
            </span>
          </label>
        </div>
        <span class="pf-v5-c-form-control">
          <input
            id="email"
            v-model="form.email"
            type="email"
            autocomplete="email"
            required
          />
        </span>
      </div>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__group-label pf-v5-u-pb-xs">
          <label for="firstName" class="pf-v5-c-form__label">
            <span class="pf-v5-c-form__label-text">
              First name
              <span class="pf-v5-c-form__label-required" aria-hidden="true">*</span>
            </span>
          </label>
        </div>
        <span class="pf-v5-c-form-control">
          <input
            id="firstName"
            v-model="form.firstName"
            type="text"
            autocomplete="given-name"
            required
          />
        </span>
      </div>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__group-label pf-v5-u-pb-xs">
          <label for="lastName" class="pf-v5-c-form__label">
            <span class="pf-v5-c-form__label-text">
              Last name
              <span class="pf-v5-c-form__label-required" aria-hidden="true">*</span>
            </span>
          </label>
        </div>
        <span class="pf-v5-c-form-control">
          <input
            id="lastName"
            v-model="form.lastName"
            type="text"
            autocomplete="family-name"
            required
          />
        </span>
      </div>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__group-label pf-v5-u-pb-xs">
          <label for="password" class="pf-v5-c-form__label">
            <span class="pf-v5-c-form__label-text">
              Password
              <span class="pf-v5-c-form__label-required" aria-hidden="true">*</span>
            </span>
          </label>
        </div>
        <div class="pf-v5-c-input-group">
          <div class="pf-v5-c-input-group__item pf-m-fill">
            <span class="pf-v5-c-form-control">
              <input
                id="password"
                v-model="form.password"
                :type="showPassword ? 'text' : 'password'"
                autocomplete="new-password"
                required
              />
            </span>
          </div>
          <div class="pf-v5-c-input-group__item">
            <button
              type="button"
              class="pf-v5-c-button pf-m-control"
              :aria-label="showPassword ? 'Hide password' : 'Show password'"
              aria-controls="password"
              @click="showPassword = !showPassword"
            >
              <svg v-if="showPassword" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 576 512" width="16" height="16" fill="currentColor" aria-hidden="true">
                <path d="M572.52 241.4C518.29 135.59 410.93 64 288 64S57.68 135.64 3.48 241.41a32.35 32.35 0 0 0 0 29.19C57.71 376.41 165.07 448 288 448s230.32-71.64 284.52-177.41a32.35 32.35 0 0 0 0-29.19zM288 400a144 144 0 1 1 144-144 143.93 143.93 0 0 1-144 144zm0-240a95.31 95.31 0 0 0-25.31 3.79 47.85 47.85 0 0 1-66.9 66.9A95.78 95.78 0 1 0 288 160z"/>
              </svg>
              <svg v-else xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 512" width="16" height="16" fill="currentColor" aria-hidden="true">
                <path d="M320 400c-75.85 0-137.25-58.71-142.9-133.11L72.2 185.82c-13.79 17.3-26.48 35.59-36.72 55.59a32.35 32.35 0 0 0 0 29.19C89.71 376.41 197.07 448 320 448c26.91 0 52.87-4 77.89-10.46L346 397.39a144.13 144.13 0 0 1-26 2.61zm313.82 58.1l-110.55-85.44a331.25 331.25 0 0 0 81.25-102.07 32.35 32.35 0 0 0 0-29.19C550.29 135.59 442.93 64 320 64a308.15 308.15 0 0 0-147.32 37.7L45.46 3.37A16 16 0 0 0 23 6.18L3.37 31.45A16 16 0 0 0 6.18 53.9l588.36 454.73a16 16 0 0 0 22.46-2.81l19.64-25.27a16 16 0 0 0-2.46-22.18zm-276-61.28a144 144 0 0 0-193.65 193.65L114.12 288l176.47 176.47z"/>
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__group-label pf-v5-u-pb-xs">
          <label for="confirmPassword" class="pf-v5-c-form__label">
            <span class="pf-v5-c-form__label-text">
              Confirm password
              <span class="pf-v5-c-form__label-required" aria-hidden="true">*</span>
            </span>
          </label>
        </div>
        <div class="pf-v5-c-input-group">
          <div class="pf-v5-c-input-group__item pf-m-fill">
            <span class="pf-v5-c-form-control">
              <input
                id="confirmPassword"
                v-model="form.confirmPassword"
                :type="showConfirmPassword ? 'text' : 'password'"
                autocomplete="new-password"
                required
              />
            </span>
          </div>
          <div class="pf-v5-c-input-group__item">
            <button
              type="button"
              class="pf-v5-c-button pf-m-control"
              :aria-label="showConfirmPassword ? 'Hide password' : 'Show password'"
              aria-controls="confirmPassword"
              @click="showConfirmPassword = !showConfirmPassword"
            >
              <svg v-if="showConfirmPassword" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 576 512" width="16" height="16" fill="currentColor" aria-hidden="true">
                <path d="M572.52 241.4C518.29 135.59 410.93 64 288 64S57.68 135.64 3.48 241.41a32.35 32.35 0 0 0 0 29.19C57.71 376.41 165.07 448 288 448s230.32-71.64 284.52-177.41a32.35 32.35 0 0 0 0-29.19zM288 400a144 144 0 1 1 144-144 143.93 143.93 0 0 1-144 144zm0-240a95.31 95.31 0 0 0-25.31 3.79 47.85 47.85 0 0 1-66.9 66.9A95.78 95.78 0 1 0 288 160z"/>
              </svg>
              <svg v-else xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 512" width="16" height="16" fill="currentColor" aria-hidden="true">
                <path d="M320 400c-75.85 0-137.25-58.71-142.9-133.11L72.2 185.82c-13.79 17.3-26.48 35.59-36.72 55.59a32.35 32.35 0 0 0 0 29.19C89.71 376.41 197.07 448 320 448c26.91 0 52.87-4 77.89-10.46L346 397.39a144.13 144.13 0 0 1-26 2.61zm313.82 58.1l-110.55-85.44a331.25 331.25 0 0 0 81.25-102.07 32.35 32.35 0 0 0 0-29.19C550.29 135.59 442.93 64 320 64a308.15 308.15 0 0 0-147.32 37.7L45.46 3.37A16 16 0 0 0 23 6.18L3.37 31.45A16 16 0 0 0 6.18 53.9l588.36 454.73a16 16 0 0 0 22.46-2.81l19.64-25.27a16 16 0 0 0-2.46-22.18zm-276-61.28a144 144 0 0 0-193.65 193.65L114.12 288l176.47 176.47z"/>
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div class="pf-v5-c-form__group">
        <div class="pf-v5-c-form__actions pf-v5-u-pt-xs pf-v5-u-flex-wrap">
          <button
            type="submit"
            class="pf-v5-c-button pf-m-primary pf-m-block"
            :disabled="loading"
          >
            {{ loading ? 'Submitting…' : 'Submit Request' }}
          </button>
        </div>
      </div>
    </form>

    <template v-if="!success" #footer>
      <div id="kc-registration-container">
        <div id="kc-registration">
          <span>Already have an account? <a :href="KEYCLOAK_LOGIN_URL">Sign in</a></span>
        </div>
      </div>
    </template>
  </KeycloakAuthLayout>
</template>

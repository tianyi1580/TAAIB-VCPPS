<script setup lang="ts">
import { ref } from 'vue';
import { publicApi } from '../../api/subscriptionApi';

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
  <div class="kc-page">
    <div class="kc-page__bg" aria-hidden="true" />

    <div class="kc-login">
      <header class="kc-login__header">
        <h1 class="kc-login__realm">TAAIBREALM</h1>
      </header>

      <main class="kc-login__main">
        <div class="kc-login__card">
          <div class="kc-login__card-accent" />

          <div v-if="success" class="kc-login__body kc-login__body--center">
            <h2 class="kc-login__title">Request submitted</h2>
            <p class="kc-login__message kc-login__message--ok">{{ successMsg }}</p>
            <p class="kc-login__hint">After approval you will receive an email. Sign in to complete organization registration.</p>
            <a :href="KEYCLOAK_LOGIN_URL" class="kc-btn kc-btn--primary kc-btn--block">Back to Sign In</a>
          </div>

          <form v-else class="kc-login__body" @submit.prevent="submit">
            <h2 class="kc-login__title">Sign up for your account</h2>

            <p v-if="error" class="kc-login__message kc-login__message--error">{{ error }}</p>

            <div class="kc-field">
              <label class="kc-field__label" for="username">Username <span class="kc-required">*</span></label>
              <input
                id="username"
                v-model="form.username"
                class="kc-field__input"
                type="text"
                autocomplete="username"
                required
              />
            </div>

            <div class="kc-field">
              <label class="kc-field__label" for="email">Email <span class="kc-required">*</span></label>
              <input
                id="email"
                v-model="form.email"
                class="kc-field__input"
                type="email"
                autocomplete="email"
                required
              />
            </div>

            <div class="kc-field">
              <label class="kc-field__label" for="firstName">First name <span class="kc-required">*</span></label>
              <input
                id="firstName"
                v-model="form.firstName"
                class="kc-field__input"
                type="text"
                autocomplete="given-name"
                required
              />
            </div>

            <div class="kc-field">
              <label class="kc-field__label" for="lastName">Last name <span class="kc-required">*</span></label>
              <input
                id="lastName"
                v-model="form.lastName"
                class="kc-field__input"
                type="text"
                autocomplete="family-name"
                required
              />
            </div>

            <div class="kc-field">
              <label class="kc-field__label" for="password">Password <span class="kc-required">*</span></label>
              <div class="kc-field__password-wrap">
                <input
                  id="password"
                  v-model="form.password"
                  class="kc-field__input kc-field__input--password"
                  :type="showPassword ? 'text' : 'password'"
                  autocomplete="new-password"
                  required
                />
                <button
                  type="button"
                  class="kc-field__toggle"
                  :aria-label="showPassword ? 'Hide password' : 'Show password'"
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

            <div class="kc-field">
              <label class="kc-field__label" for="confirmPassword">Confirm password <span class="kc-required">*</span></label>
              <div class="kc-field__password-wrap">
                <input
                  id="confirmPassword"
                  v-model="form.confirmPassword"
                  class="kc-field__input kc-field__input--password"
                  :type="showConfirmPassword ? 'text' : 'password'"
                  autocomplete="new-password"
                  required
                />
                <button
                  type="button"
                  class="kc-field__toggle"
                  :aria-label="showConfirmPassword ? 'Hide password' : 'Show password'"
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

            <button type="submit" class="kc-btn kc-btn--primary kc-btn--block" :disabled="loading">
              {{ loading ? 'Submitting…' : 'Submit Request' }}
            </button>

            <p class="kc-login__footer">
              Already have an account?
              <a :href="KEYCLOAK_LOGIN_URL">Sign in</a>
            </p>
          </form>
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
@import url('https://fonts.googleapis.com/css2?family=Red+Hat+Text:wght@300;400;500&display=swap');

/* Keycloak keycloak.v2 dark login theme — matched for visual consistency */
.kc-page {
  --kc-bg: #1b1b1b;
  --kc-card: #2b2b2b;
  --kc-input-bg: #1b1b1b;
  --kc-border: #575757;
  --kc-text: #ededed;
  --kc-text-muted: #b8b8b8;
  --kc-primary: #0066cc;
  --kc-primary-hover: #004080;
  --kc-accent: #0099d3;
  --kc-error: #c9190b;
  --kc-link: #0099d3;

  min-height: 100vh;
  position: relative;
  color: var(--kc-text);
  font-family: "Red Hat Text", Overpass, overpass, "Helvetica Neue", Arial, sans-serif;
  font-size: 14px;
  line-height: 1.5;
}

.kc-page__bg {
  position: fixed;
  inset: 0;
  z-index: 0;
  background-color: #2b2b2b;
  background-image:
    linear-gradient(30deg, #2f2f2f 12%, transparent 12.5%, transparent 87%, #2f2f2f 87.5%, #2f2f2f),
    linear-gradient(150deg, #2f2f2f 12%, transparent 12.5%, transparent 87%, #2f2f2f 87.5%, #2f2f2f),
    linear-gradient(30deg, #2f2f2f 12%, transparent 12.5%, transparent 87%, #2f2f2f 87.5%, #2f2f2f),
    linear-gradient(150deg, #2f2f2f 12%, transparent 12.5%, transparent 87%, #2f2f2f 87.5%, #2f2f2f),
    linear-gradient(60deg, #353535 25%, transparent 25.5%, transparent 75%, #353535 75%, #353535),
    linear-gradient(60deg, #353535 25%, transparent 25.5%, transparent 75%, #353535 75%, #353535);
  background-size: 80px 140px;
  background-position: 0 0, 0 0, 40px 70px, 40px 70px, 0 0, 40px 70px;
}

.kc-login {
  position: relative;
  z-index: 1;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2rem 1rem 3rem;
}

.kc-login__header {
  margin-bottom: 2rem;
  text-align: center;
}

.kc-login__realm {
  margin: 0;
  font-size: 28px;
  font-weight: 300;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #fff;
}

.kc-login__main {
  width: 100%;
  max-width: 500px;
}

.kc-login__card {
  background: var(--kc-card);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
  overflow: hidden;
}

.kc-login__card-accent {
  height: 3px;
  background: var(--kc-accent);
}

.kc-login__body {
  padding: 2rem 2rem 1.75rem;
}

.kc-login__body--center {
  text-align: center;
}

.kc-login__title {
  margin: 0 0 1.5rem;
  font-size: 18px;
  font-weight: 400;
  line-height: 1.4;
  color: #fff;
}

.kc-field {
  margin-bottom: 1rem;
}

.kc-field__label {
  display: block;
  margin-bottom: 0.35rem;
  font-size: 14px;
  font-weight: 400;
  color: var(--kc-text);
}

.kc-required {
  color: var(--kc-error);
}

.kc-field__input {
  display: block;
  width: 100%;
  height: 36px;
  padding: 0 0.75rem;
  font-size: 14px;
  font-family: inherit;
  color: var(--kc-text);
  background: var(--kc-input-bg);
  border: 1px solid var(--kc-border);
  border-radius: 0;
  box-sizing: border-box;
  transition: border-color 0.15s ease;
}

.kc-field__input:focus {
  outline: none;
  border-color: var(--kc-accent);
}

.kc-field__password-wrap {
  position: relative;
}

.kc-field__input--password {
  padding-right: 2.5rem;
}

.kc-field__toggle {
  position: absolute;
  right: 0;
  top: 0;
  width: 2.25rem;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: var(--kc-text-muted);
  cursor: pointer;
  padding: 0;
}

.kc-field__toggle:hover {
  color: #fff;
}

.kc-btn {
  display: inline-block;
  font-family: inherit;
  font-size: 14px;
  font-weight: 400;
  line-height: 1.5;
  text-align: center;
  text-decoration: none;
  cursor: pointer;
  border: none;
  border-radius: 0;
  padding: 0.5rem 1rem;
  transition: background-color 0.15s ease;
}

.kc-btn--primary {
  background: var(--kc-primary);
  color: #fff;
}

.kc-btn--primary:hover:not(:disabled) {
  background: var(--kc-primary-hover);
}

.kc-btn--primary:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.kc-btn--block {
  display: block;
  width: 100%;
  margin-top: 0.5rem;
}

.kc-login__footer {
  margin: 1.25rem 0 0;
  text-align: center;
  font-size: 14px;
  color: var(--kc-text-muted);
}

.kc-login__footer a {
  color: var(--kc-link);
  text-decoration: none;
}

.kc-login__footer a:hover {
  text-decoration: underline;
}

.kc-login__message {
  margin: 0 0 1rem;
  padding: 0.75rem 1rem;
  font-size: 13px;
  border-left: 3px solid var(--kc-error);
  background: rgba(201, 25, 11, 0.12);
  color: #f8bbbb;
}

.kc-login__message--ok {
  border-left-color: #3e8635;
  background: rgba(62, 134, 53, 0.15);
  color: #bde5b8;
}

.kc-login__message--error {
  border-left-color: var(--kc-error);
}

.kc-login__hint {
  margin: 0 0 1.25rem;
  font-size: 13px;
  color: var(--kc-text-muted);
  line-height: 1.5;
}
</style>

<style>
/* Full-page Keycloak look — override app shell on signup route */
body:has(.kc-page) {
  margin: 0;
  background: #2b2b2b;
}
</style>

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
  <div class="signup-page">
    <div class="signup-bg" aria-hidden="true" />
    <p class="realm-title">TAAIBREALM</p>

    <div class="signup-card">
      <div class="card-accent" />
      <h1 class="card-title">Request platform access</h1>
      <p class="card-subtitle">Submit your details for administrator review</p>

      <div v-if="success" class="success-box">
        <p class="success-heading">Request submitted</p>
        <p class="success-text">{{ successMsg }}</p>
        <p class="hint">After approval you will receive an email. Then sign in and complete organization registration.</p>
        <a :href="KEYCLOAK_LOGIN_URL" class="btn-secondary">Back to Sign In</a>
      </div>

      <form v-else class="signup-form" @submit.prevent="submit">
        <p v-if="error" class="error-text">{{ error }}</p>

        <label class="field">
          <span>Username <em>*</em></span>
          <input v-model="form.username" type="text" autocomplete="username" required />
        </label>

        <label class="field">
          <span>Email</span>
          <input v-model="form.email" type="email" autocomplete="email" required />
        </label>

        <label class="field">
          <span>First name</span>
          <input v-model="form.firstName" type="text" autocomplete="given-name" />
        </label>

        <label class="field">
          <span>Last name</span>
          <input v-model="form.lastName" type="text" autocomplete="family-name" />
        </label>

        <label class="field">
          <span>Password <em>*</em></span>
          <input v-model="form.password" type="password" autocomplete="new-password" required />
        </label>

        <label class="field">
          <span>Confirm password <em>*</em></span>
          <input v-model="form.confirmPassword" type="password" autocomplete="new-password" required />
        </label>

        <button type="submit" class="btn-primary" :disabled="loading">
          {{ loading ? 'Submitting…' : 'Submit Request' }}
        </button>

        <p class="footer-link">
          Already have an account?
          <a :href="KEYCLOAK_LOGIN_URL">Sign in</a>
        </p>
      </form>
    </div>
  </div>
</template>

<style scoped>
.signup-page {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2rem 1rem;
  position: relative;
  background: #1a1a1a;
  color: #e0e0e0;
  font-family: 'Segoe UI', system-ui, sans-serif;
}

.signup-bg {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(135deg, rgba(255,255,255,0.03) 25%, transparent 25%) -20px 0,
    linear-gradient(225deg, rgba(255,255,255,0.03) 25%, transparent 25%) -20px 0,
    linear-gradient(315deg, rgba(255,255,255,0.03) 25%, transparent 25%),
    linear-gradient(45deg, rgba(255,255,255,0.03) 25%, transparent 25%);
  background-size: 40px 40px;
  background-color: #2b2b2b;
  opacity: 0.9;
}

.realm-title {
  position: relative;
  z-index: 1;
  font-size: 1.75rem;
  letter-spacing: 0.15em;
  margin-bottom: 1.5rem;
  color: #fff;
  font-weight: 400;
}

.signup-card {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 420px;
  background: #363636;
  border-radius: 2px;
  box-shadow: 0 8px 32px rgba(0,0,0,0.4);
  overflow: hidden;
}

.card-accent {
  height: 4px;
  background: #1e90ff;
}

.card-title {
  font-size: 1.1rem;
  font-weight: 500;
  padding: 1.5rem 1.5rem 0.25rem;
  margin: 0;
  color: #fff;
}

.card-subtitle {
  font-size: 0.8rem;
  color: #aaa;
  padding: 0 1.5rem 1rem;
  margin: 0;
}

.signup-form {
  padding: 0 1.5rem 1.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 0.85rem;
  color: #ccc;
}

.field em {
  color: #f87171;
  font-style: normal;
}

.field input {
  background: #2a2a2a;
  border: 1px solid #555;
  border-radius: 2px;
  padding: 0.55rem 0.65rem;
  color: #fff;
  font-size: 0.95rem;
}

.field input:focus {
  outline: none;
  border-color: #1e90ff;
}

.btn-primary {
  margin-top: 0.5rem;
  background: #1e90ff;
  color: #fff;
  border: none;
  border-radius: 2px;
  padding: 0.65rem;
  font-size: 0.95rem;
  font-weight: 500;
  cursor: pointer;
}

.btn-primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-secondary {
  display: inline-block;
  margin-top: 1rem;
  padding: 0.55rem 1rem;
  border: 1px solid #666;
  color: #ccc;
  text-decoration: none;
  border-radius: 2px;
  font-size: 0.9rem;
}

.footer-link {
  text-align: center;
  font-size: 0.85rem;
  color: #999;
  margin: 0.5rem 0 0;
}

.footer-link a {
  color: #1e90ff;
  text-decoration: none;
}

.error-text {
  color: #f87171;
  font-size: 0.85rem;
  margin: 0;
}

.success-box {
  padding: 1rem 1.5rem 1.5rem;
  text-align: center;
}

.success-heading {
  color: #ECBE41;
  font-size: 1.1rem;
  font-weight: 600;
  margin: 0 0 0.5rem;
}

.success-text {
  color: #ddd;
  font-size: 0.9rem;
  margin: 0 0 0.75rem;
}

.hint {
  color: #999;
  font-size: 0.8rem;
  margin: 0;
}
</style>

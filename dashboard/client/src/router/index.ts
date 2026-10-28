import { createRouter, createWebHistory } from 'vue-router'
import Dashboard from '../views/Dashboard.vue'
import Home from '../views/Home.vue'
import CreateSimulation from '../views/CreateSimulation.vue'
import ViewSimulation from '../views/ViewSimulation.vue'
import Profile from '../views/Profile.vue'
import MainModules from '../views/MainModules.vue'
import Processes from '../views/Processes.vue'
import AdvancedSimulations from '../views/AdvancedSimulations.vue'
import Visulizations from '../views/Visulizations.vue'
import Simulations from '../views/Simulations.vue'
import { subscriptionGuard } from '../guards/subscriptionGuard'
import { platformContentRoutes } from '../features/platform-content/integration/platformContentRoutes'
import { PLATFORM_ADMIN_DEFAULT_PATH } from '../config/platformAdminTabRoutes'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/logged-out',
      name: 'LoggedOut',
      component: () => import('../views/LoggedOut.vue'),
      meta: { requiresAuth: false },
    },
    { path: '/', name: 'Home', component: Home },
    { path: '/main-modules', name: 'Main Modules', component: MainModules },
    { path: '/processes', name: 'Processes - Digital Twins', component: Processes },
    { path: '/dashboard', name: 'Dashboard', component: Dashboard },
    { path: '/create-simulation', name: 'Create Simulation', component: CreateSimulation, meta: { tenantPermission: 'canCreateSimulation' } },
    { path: '/view-simulation', name: 'View Simulation', component: ViewSimulation },
    { path: '/assets-administration-shell', name: 'Assets Administration Shell', component: Profile },
    { path: '/advanced-simulations', name: 'Advanced Simulations', component: AdvancedSimulations },
    { path: '/visualizations', name: 'Visulizations', component: Visulizations },
    { path: '/simulations', name: 'Simulations', component: Simulations },
    ...platformContentRoutes,

    // ─── Subscription Module ────────────────────────────────────────────────
    {
      path: '/subscription/register',
      name: 'Subscription Register',
      component: () => import('../views/subscription/PublicTenantRegistration.vue'),
      meta: { signupMode: 'authenticated' },
    },
    {
      path: '/subscription/signup',
      name: 'Subscription Signup',
      component: () => import('../views/subscription/PublicAccountSignup.vue'),
      meta: { signupMode: 'public', requiresAuth: false },
    },
    {
      path: '/subscription/verify-email',
      name: 'Subscription Verify Email',
      component: () => import('../views/subscription/VerifyEmail.vue'),
    },
    {
      path: '/subscription/admin',
      redirect: PLATFORM_ADMIN_DEFAULT_PATH,
    },
    {
      path: '/subscription/admin/:tabSlug',
      name: 'Subscription Admin',
      component: () => import('../views/subscription/PlatformAdminSubscription.vue'),
      props: true,
    },
    {
      path: '/subscription/tenant',
      name: 'Subscription Tenant',
      component: () => import('../views/subscription/TenantSubscriptionDashboard.vue'),
    },
    // Three focused Tenant Admin screens (slide 38)
    {
      path: '/subscription/dashboard',
      name: 'Tenant Dashboard',
      component: () => import('../views/subscription/TenantDashboard.vue'),
    },
    {
      path: '/subscription/users',
      name: 'Tenant User Management',
      component: () => import('../views/subscription/TenantUserManagement.vue'),
      meta: { tenantPermission: 'canManageUsers' },
    },
    {
      path: '/subscription/plan',
      name: 'Tenant Subscription Plan',
      component: () => import('../views/subscription/TenantSubscriptionPlan.vue'),
    },
    {
      path: '/subscription/access',
      name: 'Subscription Access',
      component: () => import('../views/subscription/TenantAccessSummary.vue'),
    },
    {
      path: '/subscription/telemetry-console',
      name: 'TimescaleDB',
      component: () => import('../views/subscription/TelemetryConsole.vue'),
    },
    {
      path: '/subscription/accept-invitation',
      name: 'Accept Invitation',
      component: () => import('../views/subscription/AcceptInvitation.vue'),
      meta: { requiresAuth: false },
    },
    {
      path: '/industry-explorer',
      name: 'Industry Explorer',
      component: () => import('../views/subscription/IndustryExplorer.vue'),
    },

    // ─── Starter document public library / embed (Phase F) ─────────────────
    {
      path: '/public/starter-use-cases',
      name: 'Public Starter Use Cases',
      component: () => import('../views/public/PublicStarterUseCaseLibrary.vue'),
      meta: { requiresAuth: false },
    },
    {
      path: '/public/starter-use-cases/:templateId',
      name: 'Public Starter Use Case Detail',
      component: () => import('../views/public/PublicStarterUseCaseDetail.vue'),
      meta: { requiresAuth: false },
    },
    {
      path: '/embed/starter-use-cases/:templateId',
      name: 'Embed Starter Use Case',
      component: () => import('../views/public/EmbedStarterUseCase.vue'),
      meta: { requiresAuth: false },
    },
  ],
})

// Subscription guard — redirects inactive tenants to /subscription/tenant
router.beforeEach(async (to, _from, next) => {
  const result = await subscriptionGuard(to)
  if (result === true) {
    next()
  } else if (typeof result === 'object' && 'path' in result) {
    next(result)
  } else {
    next()
  }
})

export default router

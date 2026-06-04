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
import { SUBSCRIPTION_MODULE_ENABLED } from '../config/subscriptionFeature'
import { subscriptionRouteGuard } from '../guards/subscriptionGuard'


const subscriptionRoutes = SUBSCRIPTION_MODULE_ENABLED
  ? [
      {
        path: '/subscription/register',
        name: 'Subscription Register',
        component: () => import('../views/subscription/PublicTenantRegistration.vue'),
      },
      {
        path: '/subscription/verify-email',
        name: 'Subscription Verify Email',
        component: () => import('../views/subscription/VerifyEmail.vue'),
      },
      {
        path: '/subscription/admin',
        name: 'Subscription Platform Admin',
        component: () => import('../views/subscription/PlatformAdminSubscription.vue'),
      },
      {
        path: '/subscription/tenant',
        name: 'Subscription Tenant Dashboard',
        component: () => import('../views/subscription/TenantSubscriptionDashboard.vue'),
      },
      {
        path: '/subscription/access',
        name: 'Subscription Access Summary',
        component: () => import('../views/subscription/TenantAccessSummary.vue'),
      },
    ]
  : []

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/logged-out',
      name: 'LoggedOut',
      component: () => import('../views/LoggedOut.vue'),
      meta: { requiresAuth: false }
    },
    {
      path: '/',
      name: 'Future of Smart Manufacturing with TAAIB ',
      component: Home
    },

    {
      path: '/main-modules',
      name: 'Main Modules',
      component: MainModules
    },
    {
      path: '/processes',
      name: 'Processes - Digital Twins',
      component: Processes,
      meta: { subscriptionFeature: 'basyx_visual_access' }
    },
    {
      path: '/dashboard',
      name: 'Dashboard',
      component: Dashboard,
      meta: { subscriptionFeature: 'dashboard_access' }
    },
    {
      path: '/create-simulation',
      name: 'Create Simulation',
      component: CreateSimulation,
      meta: { subscriptionFeature: 'create_simulation' }
    },
    {
      path: '/view-simulation',
      name: 'View Simulation',
      component: ViewSimulation,
      meta: { subscriptionFeature: 'dashboard_access' }
    },
    {
      path: '/assets-administration-shell',
      name: 'Assets Administration Shell',
      component: Profile
    }, {
      path: '/advanced-simulations',
      name: 'Advanced Simulations',
      component: AdvancedSimulations,
      meta: { subscriptionFeature: 'create_simulation' }
    },
     {
      path: '/visualizations',
      name: 'Visulizations',
      component: Visulizations,
      meta: { subscriptionFeature: 'basyx_visual_access' }
    },
    {
      path: '/simulations',
      name: 'Simulations',
      component: Simulations,
      meta: { subscriptionFeature: 'dashboard_access' }
    },
    ...subscriptionRoutes,

  ]
})

if (SUBSCRIPTION_MODULE_ENABLED) {
  router.beforeEach(async (to, _from, next) => {
    const result = await subscriptionRouteGuard(to)
    if (result === true) {
      next()
    } else if (typeof result === 'object' && 'path' in result) {
      next(result)
    } else {
      next()
    }
  })
}

export default router

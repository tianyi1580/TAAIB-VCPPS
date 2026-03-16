import { createRouter, createWebHistory } from 'vue-router'
import Dashboard from '../views/Dashboard.vue'
import Home from '../views/Home.vue'
import CreateSimulation from '../views/CreateSimulation.vue'
import ViewSimulation from '../views/ViewSimulation.vue'
import Profile from '../views/Profile.vue'
import MainModules from '../views/MainModules.vue'
import Processes from '../views/Processes.vue'
import AdvancedSimulations from '../views/AdvancedSimulations.vue'
import AIModelling from '../views/AIModelling.vue'
import Visulizations from '../views/Visulizations.vue'
import Simulations from '../views/Simulations.vue'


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
      component: Processes
    },
    {
      path: '/dashboard',
      name: 'Dashboard',
      component: Dashboard
    },
    {
      path: '/create-simulation',
      name: 'Create Simulation',
      component: CreateSimulation
    },
    {
      path: '/view-simulation',
      name: 'View Simulation',
      component: ViewSimulation
    },
    {
      path: '/assets-administration-shell',
      name: 'Assets Administration Shell',
      component: Profile
    }, {
      path: '/advanced-simulations',
      name: 'Advanced Simulations',
      component: AdvancedSimulations
    }, {
      path: 'https://intelligence.tiemac.com/',
      name: 'AI Modelling',
      component: AIModelling
    },
     {
      path: '/visualizations',
      name: 'Visulizations',
      component: Visulizations
    },
    {
      path: '/simulations',
      name: 'Simulations',
      component: Simulations
    }

  ]
})

export default router

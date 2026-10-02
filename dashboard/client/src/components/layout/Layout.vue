<template>
  <div class="flex h-screen body-bg overflow-hidden">
    <!-- Sidebar -->
    <aside
        v-if="isSidebarVisible"
        class="w-64 shrink-0 min-w-[16rem] bg-gray-800 border-r border-gray-700 sidebarPosition"
    >
      <div class="h-full flex flex-col overflowScroll">
        <!-- Logo -->
        <div
            class="relative p-4 flex flex-col items-center space-x-2 bg-[#2B2623]"
        >
          <button
              @click="handleNavClick"
              class="lg:hidden absolute flex items-center justify-center top-1.5 right-1 bg-[#ECBE41] w-[22px] h-[22px] rounded-full z-40"
          >
            X
          </button>
          <div class="flex items-center gap-x-3">
            <img
                src="../../assets/new_logo.png"
                alt="Logo"
                class="w-[70px] h-[50px]"
            />
            <span class="text-[30px] pl-2 font-bold text-[#ECBE41]"
            >Tiemac</span
            >
          </div>
          <span class="pt-2 text-[18px] font-bold text-[#ECBE41]"
          >TAAIB - vCPPS Platform</span
          >
        </div>
        <!-- Navigation -->
        <nav class="flex-1 p-4 space-y-2">
          <template v-if="showIndustryExplorerNav">
            <p class="text-[11px] uppercase tracking-wide text-gray-500 px-2 pb-1">Tier 1 workspace</p>
            <button
              v-for="mod in explorerNavItems"
              :key="mod.key"
              type="button"
              class="sidebar-link w-full text-left"
              :class="{ active: isExplorerNavActive(mod), 'opacity-50 cursor-not-allowed': !isExplorerNavEnabled(mod) }"
              :disabled="!isExplorerNavEnabled(mod)"
              @click="openExplorerNav(mod)"
            >
              <FlagIcon v-if="mod.key === 'start_here'" class="h-5 w-5 mr-2"/>
              <AdjustmentsHorizontalIcon v-else-if="mod.key === 'simulation_front_end'" class="h-5 w-5 mr-2"/>
              <ChartBarIcon v-else-if="mod.key === 'smart_manufacturing'" class="h-5 w-5 mr-2"/>
              <CpuChipIcon v-else-if="mod.key === 'intelligence_layer'" class="h-5 w-5 mr-2"/>
              <ChartPieIcon v-else-if="mod.key === 'grafana'" class="h-5 w-5 mr-2"/>
              <ArrowUpCircleIcon v-else-if="mod.key === 'upgrade_plan'" class="h-5 w-5 mr-2"/>
              <ClockIcon v-else class="h-5 w-5 mr-2"/>
              <span class="flex-1">
                {{ mod.label }}
                <span v-if="mod.key === 'trial_status' && trialRemainingLabel" class="block text-[10px] font-normal text-gray-400">
                  {{ trialRemainingLabel }}
                </span>
              </span>
            </button>
          </template>
          <template v-else>
          <router-link
              to="/"
              class="sidebar-link"
              active-class="active"
              @click="handleNavClick"
          >
            <HomeIcon class="h-5 w-5 mr-2"/>
            Home
          </router-link>
          <router-link
              to="/main-modules"
              class="sidebar-link"
              active-class="active"
              @click="handleNavClick"
          >
            <CubeIcon class="h-5 w-5 mr-2"/>
            Main Modules
          </router-link>
          <CmsMenuContribution @nav-click="handleNavClick" />
          <router-link
              to="/processes"
              class="sidebar-link"
              active-class="active"
              @click="handleNavClick"
          >
            <ArrowPathRoundedSquareIcon class="h-5 w-5 mr-2"/>
            Processes
          </router-link>

          <div>
            <button @click="toggleSubmenu" class="submenu-button">
              <AdjustmentsHorizontalIcon class="h-5 w-5 mr-2"/>
              Simulations
              <span class="ml-auto">
                <ChevronDownIcon
                    v-if="!isSubmenuOpen"
                    class="h-5 w-5 text-gray-300"
                />
                <ChevronUpIcon
                    v-if="isSubmenuOpen"
                    class="h-5 w-5 text-gray-300"
                />
              </span>
            </button>
            <div v-if="isSubmenuOpen" class="ml-6 mt-1 space-y-2">
              <router-link
                  to="/dashboard"
                  class=" sidebar-link"
                  active-class="active"
                  @click="handleNavClick"
              >
                <ChartBarIcon class="h-5 w-5 mr-2"/>
                Dashboard
              </router-link>
              <router-link
                  v-if="tenantPerms?.canCreateSimulation !== false"
                  to="/create-simulation"
                  class=" sidebar-link"
                  active-class="active"
                  @click="handleNavClick"
              >
                <PlusCircleIcon class="h-5 w-5 mr-2"/>
                Create Simulation
              </router-link>
              <router-link
                  v-if="tenantPerms?.canViewSimulation !== false"
                  to="/view-simulation"
                  class=" sidebar-link"
                  active-class="active"
                  @click="handleNavClick"
              >
                <TableCellsIcon class="h-5 w-5 mr-2"/>
                View Simulation
              </router-link>

              <a
                  v-if="canAccessBasyx"
                  href="https://aas.tiemac.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  class=" sidebar-link"
                  active-class="active"               

              >
                <BuildingOffice2Icon class="h-5 w-5 mr-2"/>
                Assets (AAS)
              </a>
            </div>
          </div>

          <div v-if="canSeeDatabasesMenu">
            <button @click="toggleDatabaseMenu" class="submenu-button">
              <CircleStackIcon class="h-5 w-5 mr-2"/>
              Databases
              <span class="ml-auto">
                <ChevronDownIcon
                    v-if="!isDatabaseOpen"
                    class="h-5 w-5 text-gray-300"
                />
                <ChevronUpIcon
                    v-if="isDatabaseOpen"
                    class="h-5 w-5 text-gray-300"
                />
              </span>
            </button>
            <div v-if="isDatabaseOpen" class="ml-6 mt-1 space-y-2">
              <a
                  v-if="canAccessInflux"
                  href="https://influxdb.tiemac.com"
                  class=" sidebar-link"
                  target="_blank"
              >
                <CircleStackIcon class="h-5 w-5 mr-2"/>
                InfluxDB
              </a>

              <a
                  v-if="canAccessMongo"
                  href="https://mongo.tiemac.com"
                  class=" sidebar-link"
                  target="_blank"
              >
                <CircleStackIcon class="h-5 w-5 mr-2"/>
                MongoDB Express
              </a>
              <router-link
                  to="/subscription/telemetry-console"
                  class="sidebar-link"
                  active-class="active"
                  @click="handleNavClick"
              >
                <CircleStackIcon class="h-5 w-5 mr-2"/>
                TimescaleDB
              </router-link>

            </div>
          </div>

          <router-link
              to="/advanced-simulations"
              class="sidebar-link"
              active-class="active"
              @click="handleNavClick"
          >
            <WrenchScrewdriverIcon class="h-5 w-5 mr-2"/>
            Advanced Simulations
          </router-link>
          <a
              href="https://intelligence.tiemac.com/"
              target="_blank"
              rel="noopener noreferrer"
              class="sidebar-link"
              @click="handleNavClick"
          >
            <CpuChipIcon class="h-5 w-5 mr-2"/>
            AI Modelling
          </a>
          <router-link
              to="/visualizations"
              class="sidebar-link"
              active-class="active"
              @click="handleNavClick"
          >
            <ChartPieIcon class="h-5 w-5 mr-2"/>
            Visualizations
          </router-link>

          <!-- Subscription Module — tenant links only for non-admin users -->
          <template v-if="!isPlatformAdmin">
            <router-link
                to="/subscription/dashboard"
                class="sidebar-link"
                active-class="active"
                @click="handleNavClick"
            >
              <CreditCardIcon class="h-5 w-5 mr-2"/>
              My Dashboard
            </router-link>
            <router-link
                v-if="tenantPerms?.canManageUsers"
                to="/subscription/users"
                class="sidebar-link"
                active-class="active"
                @click="handleNavClick"
            >
              <UserGroupIcon class="h-5 w-5 mr-2"/>
              Manage Users
            </router-link>
            <router-link
                v-if="tenantPerms?.canStartCheckout || tenantPerms?.canRequestUpgrade || !tenantPerms"
                to="/subscription/plan"
                class="sidebar-link"
                active-class="active"
                @click="handleNavClick"
            >
              <DocumentTextIcon class="h-5 w-5 mr-2"/>
              My Plan
            </router-link>
          </template>
          <!-- Admin Panel — only for platform admins -->
          <router-link
              v-if="isPlatformAdmin"
              to="/subscription/admin/dashboard"
              class="sidebar-link"
              active-class="active"
              @click="handleNavClick"
          >
            <ShieldCheckIcon class="h-5 w-5 mr-2"/>
            Admin Panel
          </router-link>
          </template>
        </nav>

        <!-- Footer -->
        <div class="p-4 border-t border-gray-700 side-bar-bottom">
          <p class="text-sm text-gray-400">Tiemac</p>
          <p class="text-xs text-gray-500">&copy; 2025 All rights reserved</p>
        </div>
      </div>
    </aside>

    <!-- Main Content -->
    <div class="flex-1 flex flex-col min-w-0">
      <!-- Header -->
      <header
          class="h-16 border-b border-gray-700 flex items-center justify-between px-6 header"
      >
        <span class="flex items-center gap-4">
          <button @click="toggleSidebar" class="headerButton">☰</button>
          <h1 class="text-xl font-semibold text-white">{{ currentPage }}</h1>
        </span>
        <h2 class="navHeader hidden sm:block ">TAAIB - vCPPS Platform</h2>
        <!-- Profile Menu -->
        <Menu as="div" class="relative">
          <MenuButton
              class="flex items-center space-x-3 hover:bg-[#9d6843] rounded-lg p-2"
          >
            <UserCircleIcon class="h-8 w-8 text-gray-300"/>
<!--            <span class="hidden lg:block text-gray-300"> {{ state.user?.name }}</span>-->
          </MenuButton>

          <transition
              enter-active-class="transition duration-100 ease-out"
              enter-from-class="transform scale-95 opacity-0"
              enter-to-class="transform scale-100 opacity-100"
              leave-active-class="transition duration-75 ease-in"
              leave-from-class="transform scale-100 opacity-100"
              leave-to-class="transform scale-95 opacity-0"
          >
            <MenuItems
                class="absolute right-0 mt-2 w-48 origin-top-right rounded-lg bg-gray-800 shadow-lg ring-1 ring-black ring-opacity-5 focus:outline-none"
            >
              <div class="py-1 profile-menu">
                <MenuItem v-slot="{ active }">
                  <a
                      href="#"
                      :class="[
                      active ? 'bg-gray-700 text-white' : 'text-gray-300',
                      'block px-4 py-2 text-sm',
                    ]"
                  >
                    View Profile
                  </a>
                </MenuItem>
                <MenuItem>
                  <button
                      type="button"
                      @click="handleLogout"
                      :disabled="isLoggingOut"
                      class="btn-secondary-hover inline-block px-4 py-2 text-sm w-full text-left disabled:opacity-50"
                  >
                    {{ isLoggingOut ? 'Logging out…' : 'Logout' }}
                  </button>
                </MenuItem>
              </div>
            </MenuItems>
          </transition>
        </Menu>
      </header>

      <!-- Main Content Area -->
      <main class="flex-1 p-6 overflowScroll">
        <slot/>
      </main>
    </div>
  </div>
</template>

<!--
  Vetur v1 compatibility: the script block below provides an explicit `export default`
  so Vetur can detect the component. The actual component logic is in <script setup>.
  This pattern is valid in Vue 3 — both blocks are merged at compile time.
-->
<script lang="ts">
export default {}
</script>

<script setup lang="ts">
import {
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
} from '@headlessui/vue'
import {
  AdjustmentsHorizontalIcon,
  ArrowUpCircleIcon,
  ArrowPathRoundedSquareIcon,
  BuildingOffice2Icon,
  ChartBarIcon,
  ChartPieIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  CpuChipIcon,
  CubeIcon,
  HomeIcon,
  PlusCircleIcon,
  TableCellsIcon,
  UserCircleIcon,
  CircleStackIcon,
  WrenchScrewdriverIcon,
  CreditCardIcon,
  ShieldCheckIcon,
  UserGroupIcon,
  DocumentTextIcon,
  FlagIcon,
} from '@heroicons/vue/24/outline'
import {computed, inject, onMounted, onUnmounted, ref, watch} from 'vue'
import {useRoute, useRouter} from 'vue-router'
import { isPlatformAdmin as checkPlatformAdmin, isIndustryExplorerPlan, getTenantPermissionsCache, setTenantPermissions } from '../../config/subscriptionFeature'
import { tenantApi } from '../../api/subscriptionApi'
import type { IndustryExplorerModule, IndustryExplorerPayload } from '../../types/subscription'
import { startGlobalLogout } from '../../auth/logoutChain'
import {
  EXPLORER_NAV_UPDATED_EVENT,
  setSharedExplorerPayload,
  sharedExplorerPayload,
} from '../../utils/industryExplorerNav'
import CmsMenuContribution from '../../features/platform-content/components/CmsMenuContribution.vue'
//import {state} from "../../config/msalConfig.ts";
//import {msalService} from "@/config/useAuth.ts";
const keycloak = inject("$keycloak") as any;

//const {logout} = msalService()
const router = useRouter()
const route = useRoute()



// State for submenu
const isSubmenuOpen = ref(false)
const isDatabaseOpen = ref(false)

const isSidebarVisible = ref(true)
const isPlatformAdmin = checkPlatformAdmin()
const tenantPerms = ref(getTenantPermissionsCache())
const planCode = ref(localStorage.getItem('user_role') || '')
/** Prefer live shared payload so Start Here updates unlock the rail without a hard reload. */
const explorerPayload = computed(() => sharedExplorerPayload.value)
const isLoggingOut = ref(false)

function applyExplorerPayload(payload: IndustryExplorerPayload | null | undefined) {
  setSharedExplorerPayload(payload || null)
  if (payload?.planCode) {
    planCode.value = String(payload.planCode)
  }
}

function onExplorerNavUpdated(event: Event) {
  const detail = (event as CustomEvent<IndustryExplorerPayload | null>).detail
  if (detail?.planCode) {
    planCode.value = String(detail.planCode)
  }
}

const FALLBACK_EXPLORER_NAV: IndustryExplorerModule[] = [
  { key: 'start_here', label: 'Start Here', kind: 'spa', href: '/industry-explorer', enabled: true },
  { key: 'simulation_front_end', label: 'Simulation Front End', kind: 'spa', href: '/create-simulation', enabled: true },
  { key: 'smart_manufacturing', label: 'Smart Manufacturing – vCPPS', kind: 'spa', href: '/dashboard', enabled: true },
  { key: 'intelligence_layer', label: 'Intelligence Layer', kind: 'external', href: 'https://intelligence.tiemac.com/', enabled: true },
  { key: 'grafana', label: 'Visualization (Grafana)', kind: 'spa', href: '/visualizations', enabled: true },
  { key: 'trial_status', label: 'Trial Status', kind: 'spa', href: '/industry-explorer', query: { section: 'trial' }, enabled: true },
  { key: 'upgrade_plan', label: 'Upgrade plan', kind: 'spa', href: '/industry-explorer', query: { section: 'upgrade' }, enabled: true },
]

const showIndustryExplorerNav = computed(() => !isPlatformAdmin && isIndustryExplorerPlan(planCode.value))
const explorerNavItems = computed(() => {
  const modules = explorerPayload.value?.modules
  const list = Array.isArray(modules) && modules.length ? [...modules] : [...FALLBACK_EXPLORER_NAV]
  const extras = FALLBACK_EXPLORER_NAV.filter((item) => (
    (item.key === 'trial_status' || item.key === 'upgrade_plan')
    && !list.some((m) => m.key === item.key)
  ))
  return extras.length ? [...list, ...extras] : list
})
const trialRemainingLabel = computed(() => {
  if (explorerPayload.value?.trial?.expired) return 'Expired'
  return explorerPayload.value?.trial?.remainingLabel || ''
})

function isExplorerNavEnabled(mod: IndustryExplorerModule) {
  if (mod.key === 'start_here' || mod.key === 'trial_status' || mod.key === 'upgrade_plan') return true
  if (
    mod.key === 'simulation_front_end'
    || mod.key === 'smart_manufacturing'
    || mod.key === 'intelligence_layer'
  ) {
    return explorerPayload.value?.provisioning?.status === 'ready' && mod.enabled !== false
  }
  return mod.enabled !== false
}

function isExplorerNavActive(mod: IndustryExplorerModule) {
  const path = route.path
  const section = String(route.query.section || '')
  if (mod.key === 'trial_status') {
    return path === '/industry-explorer' && section === 'trial'
  }
  if (mod.key === 'upgrade_plan') {
    return path === '/industry-explorer' && section === 'upgrade'
  }
  if (mod.key === 'start_here') {
    return path === '/industry-explorer' && section !== 'trial' && section !== 'upgrade'
  }
  return path === mod.href
}

function openExplorerNav(mod: IndustryExplorerModule) {
  if (!isExplorerNavEnabled(mod)) return
  handleNavClick()
  if (mod.kind === 'external') {
    window.open(mod.href, '_blank', 'noopener')
    return
  }
  let query = { ...(mod.query || {}) }
  if (mod.key === 'simulation_front_end' && explorerPayload.value?.provisioning?.status === 'ready') {
    const smid = explorerPayload.value?.provisioning?.starterSimulationSMID
    if (smid) query = { smid }
  }
  router.push({ path: mod.href, query })
}
const featureAccess = ref({
  influxdb_visual_access: false,
  mongodb_visual_access: false,
  basyx_visual_access: false,
  grafana_visual_access: true,
})

const canAccessInflux = computed(() => isPlatformAdmin || featureAccess.value.influxdb_visual_access)
const canAccessMongo = computed(() => isPlatformAdmin || featureAccess.value.mongodb_visual_access)
const canAccessBasyx = computed(() => isPlatformAdmin || featureAccess.value.basyx_visual_access)
const canSeeDatabasesMenu = computed(() => canAccessInflux.value || canAccessMongo.value)

async function refreshIndustryExplorerNav() {
  if (isPlatformAdmin || !isIndustryExplorerPlan(planCode.value)) return
  const cid = localStorage.getItem('companyID')
  if (!cid) return
  try {
    const res = await tenantApi.getIndustryExplorer(cid)
    applyExplorerPayload(res.explorer || res)
  } catch { /* fallback nav still shows existing module routes */ }
}

onMounted(async () => {
  if (typeof window !== 'undefined') {
    window.addEventListener(EXPLORER_NAV_UPDATED_EVENT, onExplorerNavUpdated as EventListener)
  }
  if (isPlatformAdmin) {
    featureAccess.value = {
      influxdb_visual_access: true,
      mongodb_visual_access: true,
      basyx_visual_access: true,
      grafana_visual_access: true,
    }
    return
  }
  const companyId = localStorage.getItem('companyID')
  if (!companyId) return
  try {
    const r = await tenantApi.getContext(companyId)
    if (r.context?.permissions) {
      setTenantPermissions(r.context.permissions)
      tenantPerms.value = r.context.permissions
    }
    planCode.value = String(r.context?.plan?.planCode || r.context?.tenant?.requestedPlanCode || planCode.value)
    const entitlements = Array.isArray(r.context?.entitlements) ? r.context.entitlements : []
    const enabled = new Set(
      entitlements.filter((e: { enabled?: boolean; featureKey?: string }) => e.enabled && e.featureKey).map((e: { featureKey: string }) => e.featureKey),
    )
    featureAccess.value = {
      influxdb_visual_access: enabled.has('influxdb_visual_access'),
      mongodb_visual_access: enabled.has('mongodb_visual_access'),
      basyx_visual_access: enabled.has('basyx_visual_access'),
      grafana_visual_access: enabled.has('grafana_visual_access'),
    }
  } catch { /* non-blocking */ }

  await refreshIndustryExplorerNav()
})

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener(EXPLORER_NAV_UPDATED_EVENT, onExplorerNavUpdated as EventListener)
  }
})

watch(
  () => route.path,
  (path) => {
    if (path === '/industry-explorer') {
      void refreshIndustryExplorerNav()
    }
  },
)

const handleLogout = () => {
  if (isLoggingOut.value) return
  isLoggingOut.value = true
  startGlobalLogout(keycloak)
}

// const getUserInfo = async () => {
//   try {
//     console.log(keycloak.token);
//     const response = await fetch("https://client.tiemac.com/realms/TAAIBRealm/protocol/openid-connect/userinfo", {
//       headers: {
//         Authorization: `Bearer ${keycloak.token}`,
//       },
//     });
//
//     const data = await response.json();
//     console.log("✅ User Info:", data);
//     handleKeyCloakLogout();
//   } catch (error) {
//     handleKeyCloakLogout();
//     console.error("🚨 Error fetching user info:", error);
//   }
// };


const toggleSubmenu = () => {
  isSubmenuOpen.value = !isSubmenuOpen.value
  isDatabaseOpen.value = false;


  router.push('/simulations'); // Navigate to the desired route

}
const toggleDatabaseMenu = () => {
  isDatabaseOpen.value = !isDatabaseOpen.value
  isSubmenuOpen.value = false;


}

const toggleSidebar = () => {
  isSidebarVisible.value = !isSidebarVisible.value
}

const handleNavClick = () => {
  if (window.innerWidth < 1024) {
    isSidebarVisible.value = false
  }
}

const currentPage = computed(() => route.name)

</script>

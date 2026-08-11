<template>
  <div class="space-y-6">
    <div
      class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-6"
    >
      <div v-for="menu in menus" :key="menu.name">
        <a
          :href="menu.link"
          :target="menu.target"
          :class="{ 'pointer-events-none opacity-50': menu.disabled }"
          @click="onMenuClick(menu, $event)"
        >
          <div class="card cards menu">
            <div class="items-center">
              <img class="inline" :src="menu.icon" :alt="menu.name" />
              <p class="text-center">{{ menu.name }}</p>
              <p v-if="menu.subtitle" class="text-center text-xs text-gray-500 mt-1">{{ menu.subtitle }}</p>
            </div>
          </div>
        </a>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import Dashboard from '../assets/dashboard.png';
import Laser from '../assets/laser.png';
import Process from '../assets/process.png';
import Processing from '../assets/stream-processing.png';
import { tenantApi } from '../api/subscriptionApi';

const grafanaReady = ref(false);
const grafanaOpenUrl = ref('https://grafana.tiemac.com');
const grafanaSubtitle = ref('');

function companyIdFromStorage(): string | null {
  try {
    const direct = localStorage.getItem('companyID') || localStorage.getItem('companyId');
    if (direct) return direct;
    const raw = localStorage.getItem('user') || localStorage.getItem('company');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.companyId || parsed?.companyID || parsed?._id || null;
  } catch {
    return null;
  }
}

onMounted(async () => {
  const companyId = companyIdFromStorage() || new URLSearchParams(window.location.search).get('companyId');
  if (!companyId) {
    grafanaSubtitle.value = 'Sign in required';
    return;
  }
  try {
    const r = await tenantApi.getGrafana(String(companyId));
    grafanaReady.value = !!r?.ready;
    if (r?.openUrl) grafanaOpenUrl.value = r.openUrl;
    else if (r?.grafanaBaseUrl) grafanaOpenUrl.value = r.grafanaBaseUrl;
    grafanaSubtitle.value = grafanaReady.value
      ? (r.grafanaOrgName ? `Org: ${r.grafanaOrgName}` : 'READY')
      : (r?.provisioningStatus === 'QUEUED' || r?.provisioningStatus === 'PROVISIONING'
        ? 'Provisioning…'
        : 'Create a vCPPS first');
  } catch {
    grafanaSubtitle.value = 'Status unavailable';
  }
});

const menus = computed(() => [
  {
    name: 'Open Grafana',
    icon: Dashboard,
    link: grafanaOpenUrl.value,
    target: '_blank',
    subtitle: grafanaSubtitle.value,
    disabled: !grafanaReady.value,
    requireReady: true,
  },
  {
    name: 'Stream Processing',
    icon: Processing,
    link: 'https://streamsheets.tiemac.com',
    target: '_blank',
  },
  {
    name: '3D Dynamic Simulation',
    icon: Laser,
    link: 'https://youtu.be/_eHtQsoAUK4',
    target: '_blank',
  },
  {
    name: 'Wiring Workflows',
    icon: Process,
    link: 'https://nodered.tiemac.com',
    target: '_blank',
  },
]);

function onMenuClick(menu: { disabled?: boolean; requireReady?: boolean }, ev: Event) {
  if (menu.requireReady && menu.disabled) {
    ev.preventDefault();
  }
}
</script>

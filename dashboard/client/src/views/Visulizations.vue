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
import { computed, onMounted, onUnmounted, ref } from 'vue';
import Dashboard from '../assets/dashboard.png';
import Laser from '../assets/laser.png';
import Process from '../assets/process.png';
import Processing from '../assets/stream-processing.png';
import { tenantApi } from '../api/subscriptionApi';
import { isFullPlatformAdmin } from '../config/subscriptionFeature';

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

function applyGrafanaPayload(r: {
  ready?: boolean;
  openUrl?: string;
  grafanaBaseUrl?: string;
  grafanaOrgName?: string;
  provisioningStatus?: string;
  lastError?: string | null;
}) {
  grafanaReady.value = !!r?.ready;
  if (r?.openUrl) grafanaOpenUrl.value = r.openUrl;
  else if (r?.grafanaBaseUrl) grafanaOpenUrl.value = r.grafanaBaseUrl;
  if (grafanaReady.value) {
    grafanaSubtitle.value = r.grafanaOrgName ? `Org: ${r.grafanaOrgName}` : 'READY';
    return;
  }
  if (r?.provisioningStatus === 'QUEUED' || r?.provisioningStatus === 'PROVISIONING') {
    grafanaSubtitle.value = 'Provisioning…';
    return;
  }
  if (r?.provisioningStatus === 'FAILED_RETRYABLE' && r?.lastError) {
    grafanaSubtitle.value = r.lastError;
    return;
  }
  grafanaSubtitle.value = r?.provisioningStatus === 'NOT_PROVISIONED'
    ? 'Create a vCPPS first'
    : (r?.provisioningStatus || 'Not ready');
}

let pollTimer: ReturnType<typeof setTimeout> | null = null;

function stopPoll() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

async function refreshGrafanaStatus() {
  const companyId = companyIdFromStorage() || new URLSearchParams(window.location.search).get('companyId');
  if (!companyId) {
    grafanaSubtitle.value = 'Sign in required';
    return { keepPolling: false };
  }
  try {
    const r = await tenantApi.getGrafana(String(companyId));
    applyGrafanaPayload(r);
    const status = String(r?.provisioningStatus || '');
    return {
      keepPolling: !r?.ready && (status === 'QUEUED' || status === 'PROVISIONING' || status === 'NOT_PROVISIONED'),
    };
  } catch (e: unknown) {
    const axiosErr = e as { response?: { data?: { message?: string } }; message?: string };
    grafanaSubtitle.value = axiosErr.response?.data?.message || axiosErr.message || 'Status unavailable';
    return { keepPolling: true };
  }
}

function schedulePoll() {
  stopPoll();
  pollTimer = setTimeout(async () => {
    const next = await refreshGrafanaStatus();
    if (next.keepPolling) schedulePoll();
  }, 4000);
}

onMounted(async () => {
  const next = await refreshGrafanaStatus();
  if (next.keepPolling) schedulePoll();
});

onUnmounted(() => {
  stopPoll();
});

const menus = computed(() => {
  const items = [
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
  ];
  if (isFullPlatformAdmin()) {
    items.push({
      name: 'Wiring Workflows (Node-RED editor)',
      icon: Process,
      link: 'https://nodered.tiemac.com',
      target: '_blank',
    });
  }
  return items;
});

function onMenuClick(menu: { disabled?: boolean; requireReady?: boolean }, ev: Event) {
  if (menu.requireReady && menu.disabled) {
    ev.preventDefault();
  }
}
</script>

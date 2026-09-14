<template>
  <div class="contents" aria-label="Business Layer navigation">
    <template v-if="loading">
      <div class="text-xs text-gray-500 px-4 py-2">Loading platform areas…</div>
    </template>

    <template v-else>
      <template v-for="item in menuItems" :key="item.key">
        <div v-if="item.collapsible">
          <button class="submenu-button" type="button" @click="toggle(item.key)">
            <IconRenderer :icon-key="item.iconKey" class="sidebar-menu-icon" />
            {{ item.label }}
            <span class="ml-auto">
              <ChevronDownIcon
                v-if="!expanded.has(item.key)"
                class="h-5 w-5 text-gray-300"
              />
              <ChevronUpIcon
                v-else
                class="h-5 w-5 text-gray-300"
              />
            </span>
          </button>
          <div v-if="expanded.has(item.key)" class="ml-6 mt-1 space-y-2">
            <router-link
              v-for="child in item.children"
              :key="child.key"
              class="sidebar-link"
              active-class="active"
              :to="child.to"
              @click="emitNavClick"
            >
              <IconRenderer :icon-key="child.iconKey" class="sidebar-menu-icon" />
              {{ child.label }}
            </router-link>
          </div>
        </div>

        <router-link
          v-else
          class="sidebar-link"
          active-class="active"
          :to="item.to"
          @click="emitNavClick"
        >
          <IconRenderer :icon-key="item.iconKey" class="sidebar-menu-icon" />
          {{ item.label }}
        </router-link>
      </template>
    </template>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ChevronDownIcon, ChevronUpIcon } from '@heroicons/vue/24/outline';
import IconRenderer from './IconRenderer.vue';
import { contentApi } from '../services/apiClient.js';
import { buildMenuContribution } from '../integration/menuAdapter.js';

const emit = defineEmits(['nav-click']);

const loading = ref(true);
const menuItems = ref([]);
const expanded = ref(new Set());

function emitNavClick() {
  emit('nav-click');
}

async function load() {
  loading.value = true;
  try {
    const response = await contentApi.getNavigation();
    menuItems.value = buildMenuContribution(response.navigation);
    expanded.value = new Set(
      menuItems.value.filter((item) => item.collapsible && item.defaultExpanded).map((item) => item.key),
    );
  } catch {
    menuItems.value = buildMenuContribution([
      {
        id: 'business-operating-layer',
        type: 'group',
        label: 'Business Layer',
        iconKey: 'BriefcaseBusiness',
        order: 25,
        enabled: true,
        defaultExpanded: false,
        children: [
          {
            id: 'business-operating-layer-erp',
            type: 'item',
            label: 'ERP',
            iconKey: 'Landmark',
            route: '/business-operating-layer/erp',
            order: 1,
            enabled: true,
          },
          {
            id: 'business-operating-layer-isg',
            type: 'item',
            label: 'ISG',
            iconKey: 'FlaskConical',
            route: '/business-operating-layer/isg',
            order: 2,
            enabled: true,
          },
        ],
      },
      {
        id: 'smart-manufacturing',
        type: 'item',
        label: 'Smart Manufacturing',
        iconKey: 'Factory',
        route: '/smart-manufacturing',
        order: 26,
        enabled: true,
      },
    ]);
  } finally {
    loading.value = false;
  }
}

function toggle(key) {
  const next = new Set(expanded.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expanded.value = next;
}

onMounted(load);
</script>

<style scoped>
.sidebar-menu-icon {
  width: 1.25rem;
  height: 1.25rem;
  margin-right: 0.5rem;
  flex-shrink: 0;
}
</style>

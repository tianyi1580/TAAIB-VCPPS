<template>
  <div class="space-y-6">
    <!-- Stats Section -->
    <div
      class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-6"
    >
      <div v-for="menu in menus" :key="menu.name">
        <a :href="menu.link"   :target="menu.target">
          <div class="card cards menu">
            <div class="items-center">
              <img class="inline" :src="menu.icon" :alt="menu.name" />
              <p class="text-center">{{ menu.name }}</p>
            </div>
          </div>
        </a>
      </div>
    </div>

    <!-- Recent Simulations Table -->
    <SimulationDocPanel />
  </div>
</template>

<script setup lang="ts">
import SimulationDocPanel from '@/components/SimulationDocPanel.vue';

import Curing from '../assets/curing.png';
import ComponentManufacturing from '../assets/preparation.png';
import MaterialPreparation from '../assets/raw-material.png';
import TireBuilding from '../assets/tire-building.png';
import Vulcanizing from '../assets/vulcanizing.png';


const menus = [
  {
    name: 'Materials\nPreparations',
    icon: MaterialPreparation,
    link: '#',
    target:'_self'
  }, {
    name: 'Components\nManufacturing',
    icon: ComponentManufacturing,
    link: '#',
    target:'_self'
  }, {
    name: 'Tire\nBuilding',
    icon: TireBuilding,
    link: '#',
    target:'_self'
  }, {
    name: 'Curing\nProcess',
    icon: Curing,
    link: '#',
    target:'_self'
  }, {
    name: 'Vulcanizing\nProcess',
    icon: Vulcanizing,
    link: '#',
    target:'_self'
  }];
</script>

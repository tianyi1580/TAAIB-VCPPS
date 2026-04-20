<template>
  <div class="space-y-6">
    <!-- Stats Section -->
    <div
      class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-6"
    >
      <div v-for="menu in menus" :key="menu.name">
        <a :href="menu.link"  :target="menu.target" >
          <div class="card cards menu h-full">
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

import DigitalTwins from '../assets/automation-arm.png';
import Administration from '../assets/briefcase.png';
import Visualizations from '../assets/data-visualization.png';
import AIModelling from '../assets/microchip.png';
import Simulations from '../assets/simulation.png';

const menus = [
  {
    name: 'Digital Twins & AAS',
    icon:DigitalTwins,
    link: 'https://aas.tiemac.com',
    target:'_blank'
  },
  {
    name: 'Simulations',
    icon:Simulations,
    link: '/simulations',
    target:'_self'
  },{
    name: 'Visualizations',
    icon:Visualizations,
    link: '/visualizations',
    target:'_self'
  },{
    name: 'AI Modeling',
    icon:AIModelling,
    link: 'https://intelligence.tiemac.com/',
    target:'_blank'
  },{
    name: 'Administration',
    icon:Administration,
    link: '#',
    target:'_self'
  }];
</script>

<template>
  <div class="space-y-6">
    <!-- Stats Section -->
    <div
      class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-6"
    >
      <div v-for="menu in menus" :key="menu.name">
        <a :href="menu.link"  :target="menu.target">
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
  </div>
</template>

<script setup lang="ts">

import Dashboard from '../assets/dashboard.png';
import Laser from '../assets/laser.png';
import Process from '../assets/process.png';
import Processing from '../assets/stream-processing.png';

const menus = [
  {
    name: 'Interactive Dashboard',
    icon: Dashboard,
    link: 'https://grafana.tiemac.com',
    target:'_blank'
  },{
    name: 'Stream Processing',
    icon: Processing,
    link: 'https://streamsheets.tiemac.com',
    target:'_blank'
  },{
    name: '3D Dynamic Simulation',
    icon: Laser,
    link: 'https://youtu.be/_eHtQsoAUK4',
    target:'_blank'
  },{
    name: 'Wiring Workflows',
    icon: Process,
    link: 'https://nodered.tiemac.com',
    target:'_blank'
  }];
</script>

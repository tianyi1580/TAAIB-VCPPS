<template>
  <div class="space-y-6">
    <!-- Stats Section -->
    <div class="grid grid-cols-2 md:grid-cols-5 lg:grid-cols-5 gap-6">
      <div v-for="menu in menus" :key="menu.name">
        <a :href="menu.link"  :target="menu.target">
          <div class="card cards menu">
            <div class="items-center">

              <img class="inline" :src="menu.icon" :alt="menu.name"/>
              <p class="text-center">{{ menu.name }}
              </p>
            </div>
          </div>
        </a>
      </div>

    </div>

    <!-- Recent Simulations Table -->

  </div>
</template>

<script setup lang="ts">

import Simulations from '../assets/simulation.png';
import Manufacturing from '../assets/manufacturing.png';
import Optimization from '../assets/optimization.png';
import AdvancedSimulations from '../assets/augmented-reality.png';




const menus = [
  {
    name: 'Simulations\n',
    icon: Simulations,
    link: 'http://172.191.6.170:8080',
    target:'_blank'
  },{
    name: 'Production and Planning',
    icon: Manufacturing,
    link: '#',
    target:'_self'
  },{
    name: 'Optimization',
    icon: Optimization,
    link: '#',
    target:'_self'
  },{
    name: 'Advanced Simulations',
    icon: AdvancedSimulations,
    link: '#',
    target:'_self'
  }];


</script>

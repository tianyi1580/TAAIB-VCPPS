<template>
  <div class="space-y-6">
    <!-- Stats Section -->
    <div
      class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-6"
    >
      <div v-for="menu in menus" :key="menu.name">
        <a :href="menu.link" :target="menu.target" >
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

import Analysis from '../assets/analysis.png';
import BottleneckMultiline from '../assets/bottleneck-multiline.png';
import Bottleneck from '../assets/bottleneck.png';
import Improvements from '../assets/continous-improvement.png';
import EnergyEfficiency from '../assets/energy-efficiency.png';
import Profit from '../assets/profit.png';
import Security from '../assets/security-system.png';
import Maintainance from '../assets/settings.png';
import Sustainability from '../assets/sustainability.png';





const menus = [
  {
    name: 'Energy Efficiency Optimization\n',
    icon: EnergyEfficiency,
    link: '#',
    target:'_self'
  },{
    name: 'Real Time\nProfitability',
    icon: Profit,
    link: '#',
    target:'_self'
  },{
    name: 'Bottleneck\nDetection',
    icon: Bottleneck,
    link: '#',
    target:'_self'
  },{
    name: 'Bottleneck\nDetection - Multiline',
    icon: BottleneckMultiline,
    link: '#',
    target:'_self'
  },{
    name: 'System Health\nand Maintenance',
    icon: Maintainance,
    link: '#',
    target:'_self'
  },{
    name: 'Environmental\nImpact Analytics',
    icon: Sustainability,
    link: '#',
    target:'_self'
  },{
    name: 'User Training\nand Simulation',
    icon: Analysis,
    link: '#',
    target:'_self'
  },{
    name: 'Security\nand Compliance',
    icon: Security,
    link: '#',
    target:'_self'
  },{
    name: 'Continuous\nImprovement',
    icon: Improvements,
    link: '#',
    target:'_self'
  }];
</script>

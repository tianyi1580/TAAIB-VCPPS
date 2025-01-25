<template>
  <div class="space-y-6">
    <!-- Stats Section -->
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
      <div v-for="stat in stats" :key="stat.name" class="card cards">
        <div class="flex items-center">
          <div class="flex-shrink-0">
            <component :is="stat.icon" class="h-12 w-12 text-[#FF720DFF]" />
          </div>
          <div class="ml-4">
            <h3 class="text-[13px] font-medium text-gray-300">
              {{ stat.name }}
            </h3>
            <!-- <p class="text-sm text-gray-400">{{ stat.detail }}</p> -->
            <p class="text-2xl font-semibold text-white">{{ stat.value }}</p>
          </div>
        </div>
      </div>
    </div>

    <!-- Recent Simulations Table -->
    <div class="card cards tableCards w-full">
      <h2 class="text-xl font-semibold text-white mb-4">Recent Simulations</h2>
      <div class="table-container">
        <table class="table">
          <thead>
            <tr>
              <th scope="col"></th>
              <th scope="col" class="font-bold">Name</th>
              <th scope="col" class="font-bold">SKU Type</th>
              <th scope="col" class="font-bold">Start Time</th>
              <th scope="col" class="font-bold">End Time</th>
              <th scope="col" class="font-bold">Running Hours</th>
              <th scope="col" class="font-bold">Throughput</th>
              <th scope="col" class="font-bold">Status</th>
            </tr>
          </thead>
          <tbody class="divide-y table-container">
            <tr v-for="simulation in recentSimulations" :key="simulation.id">
              <td class="flex items-center">
                <component
                  :is="simulation.icon"
                  :class="[
                    'h-5 w-5 mr-2',
                    simulation.status === 'running' ? 'text-green-500 animate-spin' :
                    simulation.status === 'completed' ? 'text-blue-500' : 'text-red-500'
                  ]"
                />
              </td>
              <td>{{ simulation.name }}</td>
              <td>{{ simulation.skuType }}</td>
              <td>{{ simulation.startTime }}</td>
              <td>{{ simulation.endTime }}</td>
              <td>{{ simulation.runningHours }}</td>
              <td>{{ simulation.throughput }}</td>
              <td>
                <span
                  :class="[
                  'px-2 py-1 text-xs font-medium rounded-full',
                  simulation.status === 'running' ? 'bg-green-900 text-green-300' :
                  simulation.status === 'completed' ? 'bg-blue-900 text-blue-300' :
                  'bg-red-900 text-red-300'
                ]"
                >
                  {{ simulation.status }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  ArrowPathIcon,
  BuildingOffice2Icon,
  ChartBarIcon,
  CheckCircleIcon,
  CogIcon,
  CubeIcon,
  XCircleIcon
} from '@heroicons/vue/24/outline';

const stats = [
  {
    name: 'Total Simulations',
    value: '12',
    detail: 'Total simulations across all production areas',
    icon: CogIcon
  },
  {
    name: 'Ongoing Simulations',
    value: '5',
    detail: 'Currently active simulations across all types',
    icon: CubeIcon
  },
  {
    name: 'Finished Simulations',
    value: '156',
    detail: 'Total simulations completed with 98% operational success',
    icon: BuildingOffice2Icon
  },
  {
    name: 'Total Simulated Hours',
    value: '150',
    detail: 'Total hours of simulation across all production areas',
    icon: ChartBarIcon
  }
]

const recentSimulations = [
  {
    id: 1,
    name: 'Passenger Tire Sim',
    skuType: 'SKU1',
    startTime: '2024-02-20 09:00',
    endTime: '2024-02-21 09:00',
    runningHours: '24',
    throughput: '4,000/day',
    status: 'running',
    icon: ArrowPathIcon
  },
  {
    id: 2,
    name: 'Truck Tire Sim',
    skuType: 'SKU2',
    startTime: '2024-02-19 10:00',
    endTime: '2024-02-20 10:00',
    runningHours: '24',
    throughput: '6,000/day',
    status: 'completed',
    icon: CheckCircleIcon
  },
  {
    id: 3,
    name: 'Off-Road Tire Sim',
    skuType: 'SKU3',
    startTime: '2024-02-18 08:00',
    endTime: '2024-02-19 08:00',
    runningHours: '24',
    throughput: '3,000/day',
    status: 'stopped',
    icon: XCircleIcon
  }
]
</script>

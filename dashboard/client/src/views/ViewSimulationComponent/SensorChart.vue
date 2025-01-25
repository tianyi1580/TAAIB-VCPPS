<script setup lang="ts">
// @ts-nocheck

import { ref, onMounted, onUnmounted, watch } from 'vue';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend
} from 'chart.js';
import { Line } from 'vue-chartjs';
import type { Sensor } from '@/types/simulation';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend
);

const props = defineProps<{
  sensor: Sensor;
  pollingInterval: number;
}>();

const chartData = ref({
  labels: [],
  datasets: [
    {
      label: `${props.sensor.name} (${props.sensor.unit})`,
      data: [],
      borderColor: 'rgb(59, 130, 246)',
      backgroundColor: 'rgba(59, 130, 246, 0.5)',
      tension: 0.1
    }
  ]
});

const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  scales: {
    y: {
      beginAtZero: false,
      suggestedMin: props.sensor.minRange ?? 1 * 0.9,
      suggestedMax: props.sensor.maxRange ?? 1 * 1.1,
      grid: {
        color: 'rgba(75, 85, 99, 0.3)'
      },
      ticks: {
        color: '#9CA3AF'
      }
    },
    x: {
      grid: {
        color: 'rgba(75, 85, 99, 0.3)'
      },
      ticks: {
        color: '#9CA3AF'
      }
    }
  },
  plugins: {
    legend: {
      labels: {
        color: '#D1D5DB'
      }
    }
  }
};

const maxDataPoints = 30;
let pollingTimer: number;

const updateChartData = () => {
  const currentTime = new Date().toLocaleTimeString();
  chartData.value.labels.push(currentTime);
  chartData.value.datasets[0].data.push(props.sensor.value);

  if (chartData.value.labels.length > maxDataPoints) {
    chartData.value.labels.shift();
    chartData.value.datasets[0].data.shift();
  }
};

watch(() => props.pollingInterval, (newInterval) => {
  clearInterval(pollingTimer);
  pollingTimer = setInterval(updateChartData, newInterval);
});

onMounted(() => {
  pollingTimer = setInterval(updateChartData, props.pollingInterval);
});

onUnmounted(() => {
  clearInterval(pollingTimer);
});
</script>

<template>
  <div class="h-[300px] card-dark p-4 rounded-lg">
    <Line
      :data="chartData"
      :options="chartOptions"
    />
  </div>
</template>

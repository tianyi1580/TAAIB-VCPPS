<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { Line } from 'vue-chartjs';
import type { Sensor } from '@/types/simulation';

const props = defineProps<{
  sensor: Sensor;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const chartData = ref({
  labels: [] as string[],
  datasets: [
    {
      label: props.sensor.name,
      data: [],
      borderColor: '#10B981',
      tension: 0.4,
    },
  ] as any[],
});

const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  scales: {
    y: {
      beginAtZero: true,
    },
  },
};

let interval: NodeJS.Timeout;

onMounted(() => {
  interval = setInterval(() => {
    const now = new Date();
    chartData.value.labels.push(
      `${now.getHours()}:${now.getMinutes()}:${now.getSeconds()}`
    );
    chartData.value.datasets[0].data.push(props.sensor.value);

    if (chartData.value.labels.length > 60) {
      chartData.value.labels.shift();
      chartData.value.datasets[0].data.shift();
    }
  }, 1000);
});

onUnmounted(() => {
  clearInterval(interval);
});
</script>

<template>
  <div class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-end">
    <div class="bg-white w-96 h-full p-6">
      <div class="flex justify-between items-center mb-6">
        <h2 class="text-xl font-bold">{{ sensor.name }} - Live Data</h2>
        <button
          @click="emit('close')"
          class="text-gray-500 hover:text-gray-700"
        >
          ×
        </button>
      </div>

      <div class="h-[400px]">
        <Line :data="chartData" :options="chartOptions" />
      </div>
    </div>
  </div>
</template>
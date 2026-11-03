<script setup lang="ts">
import type { HealthState } from '../types/backup'
defineProps<{ value: HealthState; compact?: boolean }>()
</script>
<template><span class="pill" :class="'health-' + value.toLowerCase()"><span class="pill-dot" aria-hidden="true"></span>{{ compact ? value.charAt(0) + value.slice(1).toLowerCase() : value }}</span></template>

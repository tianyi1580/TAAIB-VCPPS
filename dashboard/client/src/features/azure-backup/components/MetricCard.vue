<script setup lang="ts">
import type { Component } from 'vue'
withDefaults(defineProps<{ label: string; value: string | number; note: string; icon: Component; tone?: string }>(), { tone: 'blue' })
</script>
<template><section class="metric-card"><div class="metric-card-top"><span class="metric-label">{{ label }}</span><span class="metric-icon" :class="'tone-' + tone"><component :is="icon" :size="18" :stroke-width="1.8"/></span></div><div class="metric-value">{{ value }}</div><div class="metric-note">{{ note }}</div></section></template>

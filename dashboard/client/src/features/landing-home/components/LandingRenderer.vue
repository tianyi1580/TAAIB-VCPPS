<script setup lang="ts">
import { computed } from 'vue';
import type { LandingPage } from '../schemas/landingSchemas';
import HeroSection from './HeroSection.vue';
import SplitStorySection from './SplitStorySection.vue';
import ModuleGridSection from './ModuleGridSection.vue';
import ValueBandSection from './ValueBandSection.vue';

const props = defineProps<{ page: LandingPage }>();
const sections = computed(() => [...props.page.sections].filter(s => s.enabled).sort((a,b) => a.order-b.order));
const cssVars = computed(() => ({
  '--taaib-canvas': props.page.theme.canvas,
  '--taaib-panel': props.page.theme.panel,
  '--taaib-panel-elevated': props.page.theme.panelElevated,
  '--taaib-panel-soft': props.page.theme.panelSoft,
  '--taaib-border': props.page.theme.border,
  '--taaib-text': props.page.theme.text,
  '--taaib-text-muted': props.page.theme.textMuted,
  '--taaib-accent': props.page.theme.accent,
  '--taaib-accent-strong': props.page.theme.accentStrong,
  '--taaib-accent-soft': props.page.theme.accentSoft,
  '--taaib-teal': props.page.theme.teal,
  '--taaib-radius-lg': props.page.theme.radiusLg,
  '--taaib-radius-md': props.page.theme.radiusMd,
  '--taaib-shadow': props.page.theme.shadow,
}));
</script>

<template>
  <div class="taaib-landing" :style="cssVars">
    <template v-for="section in sections" :key="section.id">
      <HeroSection v-if="section.type === 'hero'" :section="section" />
      <SplitStorySection v-else-if="section.type === 'splitStory'" :section="section" />
      <ModuleGridSection v-else-if="section.type === 'moduleGrid'" :section="section" />
      <ValueBandSection v-else-if="section.type === 'valueBand'" :section="section" />
    </template>
  </div>
</template>

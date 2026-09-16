<script setup lang="ts">
import type { ValueBandSection as ValueBandSectionType } from '../schemas/landingSchemas';
import DynamicIcon from '../components/DynamicIcon.vue';
import { contentApi } from '../services/contentApi';
defineProps<{ section: ValueBandSectionType }>();
</script>

<template>
  <section class="taaib-card taaib-value-band" :id="section.id">
    <div class="taaib-value-main">
      <div class="taaib-kicker"><span></span>{{ section.content.kicker }}</div>
      <h2>{{ section.content.title }}</h2>
      <p>{{ section.content.body }}</p>
    </div>
    <div class="taaib-value-concepts">
      <template v-for="(concept, index) in section.content.concepts.filter(c => c.enabled)" :key="concept.id">
        <div class="taaib-value-concept"><DynamicIcon :name="concept.iconKey" :size="24" /><span>{{ concept.label }}</span></div>
        <b v-if="index < section.content.concepts.filter(c => c.enabled).length - 1" aria-hidden="true">+</b>
      </template>
    </div>
    <div class="taaib-value-callout left"><span v-for="line in section.content.leftCallout" :key="line">{{ line }}</span><i></i></div>
    <div class="taaib-value-callout right" :style="{ backgroundImage: `linear-gradient(90deg, rgba(7,24,38,.15), rgba(7,24,38,.78)), url('${contentApi.mediaUrl(section.content.backgroundImage.src)}')` }">
      <span v-for="line in section.content.rightCallout" :key="line">{{ line }}</span><i></i>
    </div>
  </section>
</template>

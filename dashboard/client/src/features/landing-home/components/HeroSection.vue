<script setup lang="ts">
import type { HeroSection as HeroSectionType } from '../schemas/landingSchemas';
import DynamicIcon from '../components/DynamicIcon.vue';
import { contentApi } from '../services/contentApi';
defineProps<{ section: HeroSectionType }>();
</script>

<template>
  <section class="taaib-card taaib-hero" :id="section.id">
    <div class="taaib-hero-copy">
      <div class="taaib-hero-title-row">
        <span class="taaib-hero-rail" aria-hidden="true"></span>
        <div>
          <h1><span>{{ section.content.titlePrefix }}</span><span class="accent">{{ section.content.titleAccent }}</span></h1>
          <p class="taaib-hero-subtitle">{{ section.content.subtitle }}</p>
        </div>
      </div>
      <p class="taaib-hero-body">{{ section.content.body }}</p>
      <div class="taaib-hero-badges">
        <div v-for="badge in section.content.badges.filter(b => b.enabled)" :key="badge.id" class="taaib-hero-badge">
          <div class="taaib-line-icon"><DynamicIcon :name="badge.iconKey" :size="30" /></div>
          <span>{{ badge.label }}</span>
        </div>
      </div>
    </div>
    <div class="taaib-hero-media" :style="{ backgroundImage: `url('${contentApi.mediaUrl(section.content.image.src)}')`, backgroundPosition: `${section.content.image.focalX}% ${section.content.image.focalY}%` }">
      <div class="taaib-image-vignette"></div>
      <div class="taaib-hero-tagline">
        <span v-for="line in section.content.topRightTagline" :key="line">{{ line }}</span>
      </div>
    </div>
  </section>
</template>

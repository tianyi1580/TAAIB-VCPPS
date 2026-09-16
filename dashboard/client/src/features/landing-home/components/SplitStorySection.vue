<script setup lang="ts">
import type { SplitStorySection as SplitStorySectionType } from '../schemas/landingSchemas';
import DynamicIcon from '../components/DynamicIcon.vue';
import { contentApi } from '../services/contentApi';
import { navigateFromLanding } from '../services/navigationAdapter';
const props = defineProps<{ section: SplitStorySectionType }>();
function go() { return navigateFromLanding(props.section.content.action); }
</script>

<template>
  <section class="taaib-split" :id="section.id">
    <article class="taaib-card taaib-story-card">
      <div class="taaib-kicker"><span></span>{{ section.content.kicker }}</div>
      <div class="taaib-story-grid">
        <div class="taaib-story-copy">
          <h2>{{ section.content.title }}</h2>
          <p>{{ section.content.body }}</p>
          <div class="taaib-benefit-row">
            <div v-for="item in section.content.benefits.filter(b => b.enabled)" :key="item.id" class="taaib-benefit">
              <DynamicIcon :name="item.iconKey" :size="24" />
              <span>{{ item.label }}</span>
            </div>
          </div>
          <button v-if="section.content.action.enabled" type="button" class="taaib-primary-button" @click="go">
            {{ section.content.action.label }} <DynamicIcon name="arrow" :size="18" />
          </button>
        </div>
        <div class="taaib-pillars">
          <div v-for="pillar in section.content.pillars.filter(p => p.enabled)" :key="pillar.id" class="taaib-pillar">
            <div class="taaib-line-icon"><DynamicIcon :name="pillar.iconKey" :size="28" /></div>
            <div><strong>{{ pillar.title }}</strong><span>{{ pillar.subtitle }}</span></div>
          </div>
        </div>
      </div>
    </article>
    <article class="taaib-card taaib-worker-card" :style="{ backgroundImage: `url('${contentApi.mediaUrl(section.content.image.src)}')`, backgroundPosition: `${section.content.image.focalX}% ${section.content.image.focalY}%` }">
      <div class="taaib-worker-overlay"></div>
      <p class="taaib-worker-headline">{{ section.content.imageHeadline }}</p>
      <div class="taaib-worker-tags">
        <span v-for="tag in section.content.imageTags" :key="tag">{{ tag }}</span>
        <i></i>
      </div>
    </article>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ModuleGridSection as ModuleGridSectionType } from '../schemas/landingSchemas';
import DynamicIcon from '../components/DynamicIcon.vue';
import { contentApi } from '../services/contentApi';
import { navigateFromLanding } from '../services/navigationAdapter';
const props = defineProps<{ section: ModuleGridSectionType }>();
const cards = computed(() => [...props.section.content.cards].filter(c => c.enabled).sort((a,b) => a.order-b.order));
function open(card: (typeof cards.value)[number]) { return navigateFromLanding(card.action); }
</script>

<template>
  <section class="taaib-module-grid" :id="section.id" :style="{ '--taaib-module-columns': section.content.columnsDesktop }">
    <article v-for="card in cards" :key="card.id" class="taaib-card taaib-module-card" :style="{ '--card-accent': card.accent }">
      <img class="taaib-module-icon" :src="contentApi.mediaUrl(card.image.src)" :alt="card.image.alt" />
      <div class="taaib-module-copy">
        <h3>{{ card.title }}</h3>
        <span class="taaib-card-rule"></span>
        <p>{{ card.description }}</p>
      </div>
      <button type="button" class="taaib-card-arrow" :class="{ disabled: !card.action.href || card.action.mode === 'none' }" :aria-label="card.action.label" @click="open(card)">
        <DynamicIcon name="arrow" :size="18" />
      </button>
    </article>
  </section>
</template>

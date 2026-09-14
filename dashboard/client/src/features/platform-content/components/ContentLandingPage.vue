<template>
  <div class="space-y-6 content-platform-page" :aria-labelledby="`${page.slug}-title`">
    <div v-if="page.subtitle" class="card cards">
      <h2 :id="`${page.slug}-title`" class="sr-only">{{ page.title }}</h2>
      <p class="text-md font-semibold text-white">{{ page.subtitle }}</p>
    </div>

    <div :class="gridClass">
      <ModuleCard v-for="card in primaryCards" :key="card.id" :card="card" />
    </div>

    <div v-if="centeredRemainder.length" class="flex flex-wrap justify-center gap-6">
      <div
        v-for="card in centeredRemainder"
        :key="card.id"
        class="w-full sm:w-[calc(50%-12px)] lg:w-[calc(25%-18px)] max-w-sm"
      >
        <ModuleCard :card="card" />
      </div>
    </div>

    <section class="card cards">
      <div class="grid grid-cols-1 lg:grid-cols-[auto_1fr_auto] gap-6 items-center">
        <div class="content-summary-icon" aria-hidden="true">
          <img
            v-if="page.summary.iconAsset"
            class="content-summary-icon-asset"
            :src="page.summary.iconAsset"
            alt=""
          />
          <IconRenderer v-else :icon-key="page.summary.iconKey" class="h-12 w-12 text-[#ECBE41]" />
        </div>
        <div class="min-w-0">
          <h2 class="text-xl font-semibold text-[#ECBE41]">{{ page.summary.title }}</h2>
          <p class="mt-2 text-sm text-gray-300 leading-relaxed">{{ page.summary.body }}</p>
        </div>
        <div class="flex flex-col items-stretch lg:items-end gap-2">
          <ContentActionButton :action="page.cta" />
          <p
            v-if="page.cta.requiresSeparateLogin"
            class="text-xs text-gray-400 text-center lg:text-right"
          >
            Separate login required at destination
          </p>
        </div>
      </div>
    </section>

    <footer class="content-platform-footer">
      <span>{{ page.footer.ownerText }}</span>
      <div class="content-platform-footer-right">
        <span>{{ page.footer.versionText }}</span>
        <strong>{{ page.footer.sloganText }}</strong>
      </div>
    </footer>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import ModuleCard from './ModuleCard.vue';
import IconRenderer from './IconRenderer.vue';
import ContentActionButton from './ContentActionButton.vue';

const props = defineProps({
  page: { type: Object, required: true },
  brand: { type: Object, required: true },
});

const orderedCards = computed(() => [...props.page.cards].sort((a, b) => a.order - b.order));
const remainderCount = computed(() => orderedCards.value.length % props.page.layout.columns);
const shouldCenterRemainder = computed(() => props.page.layout.centerLastRow && remainderCount.value > 0);
const primaryCards = computed(() => (shouldCenterRemainder.value
  ? orderedCards.value.slice(0, -remainderCount.value)
  : orderedCards.value));
const centeredRemainder = computed(() => (shouldCenterRemainder.value
  ? orderedCards.value.slice(-remainderCount.value)
  : []));

const gridClass = computed(() => {
  const cols = props.page.layout?.columns || 4;
  const base = 'grid grid-cols-1 sm:grid-cols-2 gap-6';
  if (cols >= 5) return `${base} md:grid-cols-4 lg:grid-cols-5`;
  if (cols === 4) return `${base} md:grid-cols-3 lg:grid-cols-4`;
  if (cols === 3) return `${base} md:grid-cols-3`;
  if (cols === 2) return `${base} md:grid-cols-2`;
  return `${base} md:grid-cols-3 lg:grid-cols-4`;
});
</script>

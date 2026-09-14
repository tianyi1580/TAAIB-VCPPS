<template>
  <section
    class="content-landing content-platform-page"
    :style="pageStyle"
    :aria-labelledby="`${page.slug}-title`"
  >
    <div class="content-landing-inner" :style="{ maxWidth: `${page.layout.maxWidthPx}px` }">
      <header class="content-header">
        <div class="content-brand-block">
          <img v-if="brand?.logoUrl" class="content-brand-logo" :src="brand.logoUrl" :alt="brand.name || 'Tiemac'" />
          <div v-else class="content-brand-fallback">{{ brand?.name || 'Tiemac' }}</div>
        </div>

        <div class="content-heading-block">
          <h1 :id="`${page.slug}-title`">{{ page.title }}</h1>
          <p>{{ page.subtitle }}</p>
        </div>

        <div class="content-slogan-block" aria-label="Product message">
          <span v-for="line in page.headerSloganLines" :key="line">{{ line }}</span>
        </div>
      </header>

      <div class="content-header-rule">
        <span class="content-header-rule-main"></span>
        <span class="content-header-rule-accent"></span>
      </div>
      <p v-if="page.headerMicroSlogan" class="content-micro-slogan">{{ page.headerMicroSlogan }}</p>

      <div class="content-card-layout">
        <div class="content-card-grid" :style="gridStyle">
          <ModuleCard v-for="card in primaryCards" :key="card.id" :card="card" />
        </div>

        <div v-if="centeredRemainder.length" class="content-card-centered-row">
          <ModuleCard
            v-for="card in centeredRemainder"
            :key="card.id"
            class="content-card-centered"
            :card="card"
          />
        </div>
      </div>

      <section class="content-summary-panel">
        <div class="content-summary-icon" aria-hidden="true">
          <img
            v-if="usesSummaryAssetIcon"
            class="content-summary-icon-asset"
            :src="page.summary.iconAsset"
            alt=""
          />
          <IconRenderer
            v-else
            :icon-key="page.summary.iconKey"
            :size="44"
            :stroke-width="1.75"
            class="content-summary-vector-icon"
          />
        </div>
        <div class="content-summary-copy">
          <h2>{{ page.summary.title }}</h2>
          <p>{{ page.summary.body }}</p>
        </div>
        <div class="content-summary-action">
          <ContentActionButton :action="page.cta" />
          <p v-if="page.cta.requiresSeparateLogin" class="content-login-note">
            Separate login required at destination
          </p>
        </div>
      </section>

      <footer class="content-footer">
        <span>{{ page.footer.ownerText }}</span>
        <div class="content-footer-right">
          <span>{{ page.footer.versionText }}</span>
          <i aria-hidden="true"></i>
          <strong>{{ page.footer.sloganText }}</strong>
        </div>
      </footer>
    </div>
  </section>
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

const pageStyle = computed(() => ({
  '--content-primary': props.page.theme.primary,
  '--content-secondary': props.page.theme.secondary,
  '--content-accent': props.page.theme.accent,
  '--content-surface': props.page.theme.surface,
  '--content-surface-alt': props.page.theme.surfaceAlt,
  '--content-border': props.page.theme.border,
  '--content-text': props.page.theme.text,
  '--content-muted': props.page.theme.muted,
}));

const orderedCards = computed(() => [...props.page.cards].sort((a, b) => a.order - b.order));
const remainderCount = computed(() => orderedCards.value.length % props.page.layout.columns);
const shouldCenterRemainder = computed(() => props.page.layout.centerLastRow && remainderCount.value > 0);
const primaryCards = computed(() => (shouldCenterRemainder.value
  ? orderedCards.value.slice(0, -remainderCount.value)
  : orderedCards.value));
const centeredRemainder = computed(() => (shouldCenterRemainder.value
  ? orderedCards.value.slice(-remainderCount.value)
  : []));

const gridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${props.page.layout.columns}, minmax(0, 1fr))`,
}));
const usesSummaryAssetIcon = computed(() =>
  props.page.summary?.iconSource === 'asset' && Boolean(props.page.summary?.iconAsset),
);
</script>

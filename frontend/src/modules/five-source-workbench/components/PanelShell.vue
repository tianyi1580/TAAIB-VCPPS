<script setup lang="ts">
withDefaults(defineProps<{
  title?: string
  subtitle?: string
  eyebrow?: string
  flush?: boolean
  interactive?: boolean
}>(), { flush: false, interactive: false })
</script>

<template>
  <section class="panel-shell" :class="{ 'panel-shell--flush': flush, 'panel-shell--interactive': interactive }">
    <header v-if="title || eyebrow || $slots.actions" class="panel-shell__header">
      <div class="panel-shell__titles">
        <div v-if="eyebrow" class="panel-shell__eyebrow">{{ eyebrow }}</div>
        <h3 v-if="title">{{ title }}</h3>
        <p v-if="subtitle">{{ subtitle }}</p>
      </div>
      <div v-if="$slots.actions" class="panel-shell__actions"><slot name="actions" /></div>
    </header>
    <div class="panel-shell__body"><slot /></div>
  </section>
</template>

<style scoped>
.panel-shell {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--wb-border);
  border-radius: var(--wb-radius-lg);
  background: linear-gradient(180deg, rgba(14, 35, 54, .96), rgba(7, 25, 41, .96));
  box-shadow: var(--wb-shadow-panel), inset 0 1px rgba(255,255,255,.025);
}
.panel-shell::before {
  content: '';
  position: absolute;
  inset: 0 auto auto 0;
  width: 44%;
  height: 1px;
  background: linear-gradient(90deg, rgba(65,214,255,.72), transparent);
}
.panel-shell--interactive:hover { border-color: rgba(69,211,255,.34); }
.panel-shell__header { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; padding: 16px 18px 12px; border-bottom: 1px solid rgba(115, 155, 189, .12); }
.panel-shell__titles { min-width: 0; }
.panel-shell__eyebrow { margin-bottom: 4px; color: var(--wb-cyan); font-size: 9px; font-weight: 800; letter-spacing: .13em; text-transform: uppercase; }
h3 { margin: 0; color: var(--wb-text); font-size: 14px; line-height: 1.2; font-weight: 750; }
p { margin: 4px 0 0; color: var(--wb-text-muted); font-size: 11px; line-height: 1.4; }
.panel-shell__actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.panel-shell__body { padding: 16px 18px 18px; }
.panel-shell--flush .panel-shell__body { padding: 0; }
</style>

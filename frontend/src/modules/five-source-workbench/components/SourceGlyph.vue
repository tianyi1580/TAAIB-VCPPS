<script setup lang="ts">
import type { SourceCode } from '../types'
import { SOURCE_PRESENTATION } from '../utils/sourcePresentation'

const props = defineProps<{ source: SourceCode; size?: number }>()
const p = SOURCE_PRESENTATION[props.source]
</script>

<template>
  <span
    class="source-glyph"
    :style="{ '--source-accent': p.accent, width: `${size ?? 38}px`, height: `${size ?? 38}px` }"
    aria-hidden="true"
  >
    <svg v-if="p.icon === 'cube'" viewBox="0 0 48 48" fill="none">
      <path d="M24 5 40 14v20L24 43 8 34V14L24 5Z" stroke="currentColor" stroke-width="2.6"/>
      <path d="m8 14 16 9 16-9M24 23v20" stroke="currentColor" stroke-width="2.6"/>
      <path d="m16 10 16 9" stroke="currentColor" stroke-width="2" opacity=".55"/>
    </svg>
    <svg v-else-if="p.icon === 'pulse'" viewBox="0 0 48 48" fill="none">
      <path d="M4 26h8l4-13 7 24 6-20 4 9h11" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
    <svg v-else-if="p.icon === 'brain'" viewBox="0 0 48 48" fill="none">
      <path d="M20 9a7 7 0 0 0-11 6 8 8 0 0 0 1 15 7 7 0 0 0 10 9M28 9a7 7 0 0 1 11 6 8 8 0 0 1-1 15 7 7 0 0 1-10 9M20 9v30M28 9v30M14 18c3 0 6 2 6 5M34 18c-3 0-6 2-6 5M13 31c3 0 7-2 7-5M35 31c-3 0-7-2-7-5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
    </svg>
    <svg v-else-if="p.icon === 'document'" viewBox="0 0 48 48" fill="none">
      <path d="M13 5h16l8 8v30H13V5Z" stroke="currentColor" stroke-width="2.5"/>
      <path d="M29 5v9h8M19 22h12M19 28h12M19 34h9" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
    </svg>
    <svg v-else viewBox="0 0 48 48" fill="none">
      <ellipse cx="24" cy="11" rx="15" ry="6" stroke="currentColor" stroke-width="2.5"/>
      <path d="M9 11v11c0 3 7 6 15 6s15-3 15-6V11M9 22v11c0 3 7 6 15 6s15-3 15-6V22" stroke="currentColor" stroke-width="2.5"/>
      <path d="M9 33c0 3 7 6 15 6s15-3 15-6" stroke="currentColor" stroke-width="2.5"/>
    </svg>
    <b>{{ source }}</b>
  </span>
</template>

<style scoped>
.source-glyph {
  display: inline-grid;
  place-items: center;
  position: relative;
  flex: 0 0 auto;
  border-radius: 12px;
  color: var(--source-accent);
  background: color-mix(in srgb, var(--source-accent) 13%, transparent);
  border: 1px solid color-mix(in srgb, var(--source-accent) 34%, transparent);
  box-shadow: inset 0 0 22px color-mix(in srgb, var(--source-accent) 8%, transparent);
}
.source-glyph svg { width: 68%; height: 68%; }
.source-glyph b {
  position: absolute;
  right: -5px;
  bottom: -5px;
  display: grid;
  place-items: center;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 8px;
  font: 800 9px/1 var(--wb-font, Inter, system-ui, sans-serif);
  color: #05111c;
  background: var(--source-accent);
  border: 2px solid #071522;
}
</style>

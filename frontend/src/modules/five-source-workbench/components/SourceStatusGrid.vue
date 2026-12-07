<script setup lang="ts">
import type { EvidenceEnvelope, SourceAvailability, SourceCode, SourceDecision } from '../types'
import { SOURCE_ORDER } from '../utils/sourcePresentation'
import SourceTile from './SourceTile.vue'

const props = defineProps<{
  availability: SourceAvailability[]
  decisions?: SourceDecision[]
  evidence?: EvidenceEnvelope[]
}>()
const emit = defineEmits<{ (e: 'inspect', source: SourceCode): void }>()

function availabilityFor(source: SourceCode) { return props.availability.find(x => x.source === source) }
function decisionFor(source: SourceCode) { return props.decisions?.find(x => x.source === source) }
function evidenceCount(source: SourceCode) { return props.evidence?.filter(x => x.source === source).length ?? 0 }
</script>

<template>
  <div class="source-status-grid">
    <SourceTile
      v-for="source in SOURCE_ORDER"
      :key="source"
      :source="source"
      :availability="availabilityFor(source)"
      :decision="decisionFor(source)"
      :evidence-count="evidenceCount(source)"
      @inspect="emit('inspect', $event)"
    />
  </div>
</template>

<style scoped>
.source-status-grid { display:grid; grid-template-columns: repeat(5, minmax(0,1fr)); gap:9px; }
@media (max-width: 1220px) { .source-status-grid { grid-template-columns: repeat(3, minmax(0,1fr)); } }
@media (max-width: 760px) { .source-status-grid { grid-template-columns: 1fr; } }
</style>

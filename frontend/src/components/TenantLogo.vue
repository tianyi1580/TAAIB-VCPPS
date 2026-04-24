<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  src?: string | null
  tenantName?: string | null
  compact?: boolean
}>(), {
  src: null,
  tenantName: null,
  compact: false,
})

const imageSrc = computed(() => props.src || `${import.meta.env.BASE_URL}default-tenant-profile.png`)

const label = computed(() => {
  if (props.tenantName && props.tenantName.trim()) {
    return props.tenantName.trim()
  }

  return 'Tenant profile'
})
</script>

<template>
  <div
    class="inline-flex shrink-0 items-center justify-center rounded-full border border-amber-100/30 bg-white/[0.06] shadow-[0_10px_24px_-18px_rgba(0,0,0,0.75)]"
    :class="compact ? 'h-11 w-11' : 'h-12 w-12'"
    :title="label"
    aria-label="Tenant profile"
  >
    <img
      :src="imageSrc"
      :alt="label + ' image'"
      class="rounded-full object-cover bg-white ring-1 ring-white/25"
      :class="compact ? 'h-9 w-9' : 'h-10 w-10'"
    >
  </div>
</template>
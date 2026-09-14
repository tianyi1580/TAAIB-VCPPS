<template>
  <button
    class="content-cta"
    :class="{ 'is-disabled': !canNavigate }"
    type="button"
    :disabled="!canNavigate"
    @click="activate"
  >
    <span>{{ action.label }}</span>
    <ExternalLink v-if="action.kind === 'external'" :size="18" aria-hidden="true" />
  </button>
</template>

<script setup>
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { ExternalLink } from 'lucide-vue-next';

const props = defineProps({
  action: { type: Object, required: true }
});

const router = useRouter();
const canNavigate = computed(() => Boolean(props.action.enabled && props.action.target));

function activate() {
  if (!canNavigate.value) return;

  if (props.action.kind === 'internal') {
    router.push(props.action.target);
    return;
  }

  // The ERP/ISG destinations are intentionally treated as separate sites.
  // No local credentials or tokens are forwarded. The destination handles its own login.
  if (props.action.openInNewTab) {
    window.open(props.action.target, '_blank', 'noopener,noreferrer');
  } else {
    window.location.assign(props.action.target);
  }
}
</script>

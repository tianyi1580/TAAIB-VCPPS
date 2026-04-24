import { ref, computed } from 'vue'
import type { ModelingContextContract } from '../types'

const STORAGE_KEY = 'taaib_modeling_context'

// Intentionally avoid auto-resuming dashboard context on boot.
// Startup should always begin from configuration, and users can explicitly resume/start.
const context = ref<ModelingContextContract | null>(null)

export function useModelingContext() {
  const setContext = (ctx: ModelingContextContract) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ctx))
    context.value = ctx
  }

  const clearContext = () => {
    localStorage.removeItem(STORAGE_KEY)
    context.value = null
  }

  return {
    context: computed(() => context.value),
    setContext,
    clearContext,
  }
}

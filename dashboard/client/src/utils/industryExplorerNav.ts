import { ref, type Ref } from 'vue';
import type { IndustryExplorerPayload } from '../types/subscription';

/** Shared Industry Explorer payload so the Tier 1 sidebar updates without a hard reload. */
export const EXPLORER_NAV_UPDATED_EVENT = 'tiemac:industry-explorer-updated';

export const sharedExplorerPayload: Ref<IndustryExplorerPayload | null> = ref(null);

export function setSharedExplorerPayload(payload: IndustryExplorerPayload | null | undefined) {
  sharedExplorerPayload.value = payload || null;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(EXPLORER_NAV_UPDATED_EVENT, { detail: sharedExplorerPayload.value }),
    );
  }
}

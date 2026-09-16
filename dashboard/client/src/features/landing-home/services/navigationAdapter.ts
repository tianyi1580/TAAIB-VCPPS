import type { LandingAction } from '../schemas/landingSchemas';
export type LandingNavigationHandler = (action: LandingAction) => void | Promise<void>;

let handler: LandingNavigationHandler | null = null;

/**
 * Optional integration seam for the host TAAIB Vue application.
 * The existing app can register its own Vue Router handler once at startup:
 *   registerLandingNavigationHandler(action => router.push(action.href))
 * for action.mode === 'internal'.
 */
export function registerLandingNavigationHandler(next: LandingNavigationHandler): void {
  handler = next;
}

export async function navigateFromLanding(action: LandingAction): Promise<void> {
  if (!action.enabled || !action.href || action.mode === 'none') return;
  if (handler) { await handler(action); return; }
  if (action.mode === 'external') window.open(action.href, '_blank', 'noopener,noreferrer');
  else if (action.mode === 'anchor') document.querySelector(action.href)?.scrollIntoView({ behavior: 'smooth' });
  else window.location.assign(action.href);
}

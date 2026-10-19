/** Standalone public pages — never show the authenticated dashboard shell. */
export const PUBLIC_NO_LAYOUT_PATHS = [
  '/subscription/register',
  '/subscription/signup',
  '/subscription/verify-email',
  '/subscription/accept-invitation',
  '/logged-out',
  '/public/starter-use-cases',
  '/embed/starter-use-cases',
] as const;

/** Paths that must not require Keycloak login on initial load. */
export const PUBLIC_NO_AUTH_PATHS = [
  '/subscription/signup',
  '/subscription/verify-email',
  '/subscription/accept-invitation',
  '/public/starter-use-cases',
  '/embed/starter-use-cases',
] as const;

function normalizePath(pathname: string): string {
  const path = (pathname || '/').split('?')[0].split('#')[0];
  if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1);
  return path || '/';
}

export function isPublicNoLayoutPath(pathname: string): boolean {
  const path = normalizePath(pathname);
  return PUBLIC_NO_LAYOUT_PATHS.some(
    (p) => path === p || path.startsWith(`${p}/`)
  );
}

export function isPublicNoAuthPath(pathname: string): boolean {
  const path = normalizePath(pathname);
  return PUBLIC_NO_AUTH_PATHS.some(
    (p) => path === p || path.startsWith(`${p}/`)
  );
}

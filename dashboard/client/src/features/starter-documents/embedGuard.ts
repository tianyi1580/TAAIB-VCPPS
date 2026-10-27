const DEFAULT_ALLOWED = ['https://tiemaccorporation.com']

/**
 * Soft client check when this page is inside an iframe.
 * Hard enforcement still requires nginx CSP frame-ancestors (see Phase F docs).
 */
export function isEmbedParentAllowed(allowedOrigins: string[] = DEFAULT_ALLOWED): boolean {
  if (window.parent === window) return true
  let parentOrigin = ''
  try {
    parentOrigin = document.referrer ? new URL(document.referrer).origin : ''
  } catch {
    parentOrigin = ''
  }
  if (!parentOrigin) {
    // Cross-origin iframe without referrer — allow render; CSP must block bad parents.
    return true
  }
  const allowed = new Set(
    (allowedOrigins.length ? allowedOrigins : DEFAULT_ALLOWED).map((o) => {
      try {
        return new URL(o).origin
      } catch {
        return o
      }
    })
  )
  allowed.add(window.location.origin)
  return allowed.has(parentOrigin)
}

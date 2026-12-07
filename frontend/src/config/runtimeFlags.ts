function readFlag(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined) return defaultValue
  const normalized = value.trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false
  return defaultValue
}

// Single switch for user-facing development fallback behavior.
export const ENABLE_DEV_FALLBACK_DATA = readFlag(
  import.meta.env.VITE_ENABLE_DEV_FALLBACK_DATA,
  Boolean(import.meta.env.DEV)
)

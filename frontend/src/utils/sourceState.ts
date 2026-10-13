const LIVE_SOURCE_HINTS = [
  'live_timescale',
  'timescale',
  'live_influx',
  'live',
  'influx',
  'runtime',
  'run_output',
  'computed',
  'realtime',
  'adapted_runtime',
]

const NON_LIVE_SOURCE_HINTS = [
  'fallback',
  'demo',
  'sample',
  'stub',
  'artifact',
  '.csv',
  '.json',
  ' json',
  ' csv',
]

export function isOperationalLiveSource(source?: string | null): boolean {
  const normalized = (source ?? '').trim().toLowerCase()
  if (!normalized) return false
  if (NON_LIVE_SOURCE_HINTS.some((token) => normalized.includes(token))) return false
  return LIVE_SOURCE_HINTS.some((token) => normalized.includes(token))
}

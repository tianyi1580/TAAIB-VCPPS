export function formatDuration(ms?: number | null): string {
  if (ms == null || Number.isNaN(ms)) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`
}

export function formatAge(seconds?: number | null): string {
  if (seconds == null || Number.isNaN(seconds)) return '—'
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))} sec ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`
  if (seconds < 86400) return `${Math.round(seconds / 3600)} hr ago`
  return `${Math.round(seconds / 86400)} d ago`
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium'
  }).format(date)
}

export function formatPercent(value?: number | null): string {
  if (value == null || Number.isNaN(value)) return '—'
  const normalized = value <= 1 ? value * 100 : value
  return `${normalized.toFixed(normalized < 10 ? 1 : 0)}%`
}

export function humanize(value?: string | null): string {
  if (!value) return '—'
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase())
}

export function truncate(value: string, max = 76): string {
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

export function stringifySafe(value: unknown, space = 2): string {
  try {
    return JSON.stringify(value, null, space)
  } catch {
    return String(value)
  }
}

export interface AnswerStagePresentation {
  line: string
  state: 'done' | 'partial' | 'idle'
  bannerLabel: string
  bannerTone: 'positive' | 'warning' | 'info' | 'muted'
}

export function describeAnswerStage(
  result?: { answer?: { outcome?: string | null } | null } | null
): AnswerStagePresentation {
  if (!result) {
    return { line: 'Await execution', state: 'idle', bannerLabel: 'IDLE', bannerTone: 'muted' }
  }
  const outcome = result.answer?.outcome
  if (outcome === 'answered') {
    return { line: 'Answer available', state: 'done', bannerLabel: 'COMPLETED', bannerTone: 'positive' }
  }
  if (outcome === 'extractive') {
    return { line: 'Source passages shown', state: 'partial', bannerLabel: 'EXTRACTIVE', bannerTone: 'warning' }
  }
  if (outcome === 'clarification') {
    return { line: 'Clarification needed', state: 'partial', bannerLabel: 'CLARIFICATION', bannerTone: 'warning' }
  }
  return { line: 'Answer withheld', state: 'partial', bannerLabel: 'ANSWER WITHHELD', bannerTone: 'warning' }
}

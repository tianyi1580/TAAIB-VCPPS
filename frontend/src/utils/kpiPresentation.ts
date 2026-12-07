import type { KPIStat } from '../types'

const wholeNumberFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
const oneDecimalFormatter = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const twoDecimalFormatter = new Intl.NumberFormat(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })

export function isKpiUnavailable(kpi: KPIStat): boolean {
  return String(kpi.sourceMode ?? '').toLowerCase() === 'unavailable'
}

export function isKpiNoData(kpi: KPIStat): boolean {
  return String(kpi.sourceMode ?? '').toLowerCase() === 'no_data'
}

export function formatKpiValue(kpi: KPIStat): string {
  if (isKpiNoData(kpi)) return 'No data'
  if (isKpiUnavailable(kpi)) return '—'
  const value = Number(kpi.value ?? 0)
  const unit = (kpi.unit ?? '').toLowerCase()
  if (!Number.isFinite(value)) return '0'
  if (unit === 'units/hr' || unit === 'rows/hr') return wholeNumberFormatter.format(Math.round(value))
  if (unit === '%' || unit === 'min') return oneDecimalFormatter.format(value)
  if (Number.isInteger(value)) return wholeNumberFormatter.format(value)
  return twoDecimalFormatter.format(value)
}

export function formatKpiTimestampUtc(ts?: string | null): string {
  const raw = String(ts ?? '').trim()
  if (!raw) return ''
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return raw
  return parsed.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC').replace(/Z$/, ' UTC')
}

export function hasKpiProvenanceMeta(kpi: KPIStat): boolean {
  return Boolean(
    String(kpi.sourceLabel ?? '').trim()
    || String(kpi.windowLabel ?? '').trim()
    || String(kpi.timestampUtc ?? '').trim(),
  )
}

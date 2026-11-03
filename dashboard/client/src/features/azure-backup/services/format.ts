export function formatUtc(value: string | null | undefined): string {
  if (!value) return 'Not available'
  const time = new Date(value)
  return Number.isNaN(time.valueOf()) ? 'Invalid source timestamp' : time.toLocaleString('en-US', { timeZone: 'UTC', month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) + ' UTC'
}
export function formatBytes(value: number | null): string {
  if (value === null) return 'Not reported'
  const u = ['B','KiB','MiB','GiB','TiB']
  let n = value; let i = 0
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++ }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${u[i]}`
}
export function asPercent(used: number | null, total: number | null): number | null {
  return used !== null && total !== null && total > 0 ? Math.min(100, Math.round((used / total) * 100)) : null
}
export function isoAgoMinutes(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? Math.max(0, Math.floor((now - time) / 60000)) : null
}

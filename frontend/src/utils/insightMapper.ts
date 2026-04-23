import type { InsightResponse, InsightViewModel } from '../types'

export function insightResponseToViewModel(r: InsightResponse): InsightViewModel {
  const timeWindow = r.timestampUtc
    ? new Date(r.timestampUtc).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    : '—'
  const isHeuristic = r.modelUsed === 'LIVE_HEURISTIC'
  const rawConfidence = Number(r.confidenceScore ?? 0)
  const confidencePercent = Number.isFinite(rawConfidence)
    ? Math.max(0, Math.min(100, rawConfidence <= 1 ? rawConfidence * 100 : rawConfidence))
    : 0
  const correlatedFactors: string[] = []
  if (r.regime) correlatedFactors.push(`Regime: ${r.regime}`)
  if (r.summary) correlatedFactors.push(r.summary)
  if (!isHeuristic) {
    correlatedFactors.push(`Anomaly score: ${r.anomalyScore.toFixed(2)} (threshold ${r.threshold.toFixed(2)})`)
  } else {
    correlatedFactors.push('Live heuristic estimate is active. Model probability is currently unavailable.')
  }
  return {
    zoneId: r.zoneId,
    zoneName: r.zoneName,
    timeWindow,
    summary: r.summary,
    correlatedFactors,
    patternMatchCount: isHeuristic ? null : undefined,
    confidenceScore: Math.round(confidencePercent),
    evidenceUsed: r.evidenceUsed || [],
    modelUsed: r.modelUsed,
    policyProfile: r.policyProfile,
    anomalyScore: isHeuristic ? null : r.anomalyScore,
    threshold: isHeuristic ? null : r.threshold,
    isHeuristic,
  }
}

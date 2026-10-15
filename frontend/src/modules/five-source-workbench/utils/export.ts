import type { WorkbenchResult } from '../types'

export type ExportKind = 'trace' | 'evidence' | 'decision' | 'complete'

export function buildExportPayload(result: WorkbenchResult, kind: ExportKind): unknown {
  switch (kind) {
    case 'trace':
      return {
        correlation_id: result.correlation_id,
        request_id: result.request_id,
        context: result.context,
        trace: result.trace
      }
    case 'evidence':
      return {
        correlation_id: result.correlation_id,
        context: result.context,
        evidence: result.evidence,
        gaps: result.gaps,
        policy_decisions: result.policy_decisions
      }
    case 'decision':
      return {
        correlation_id: result.correlation_id,
        context: result.context,
        plan: result.plan,
        sufficiency: result.sufficiency
      }
    default:
      return result
  }
}

export function downloadJson(filename: string, payload: unknown): void {
  if (typeof document === 'undefined') return
  const body = JSON.stringify(payload, null, 2)
  const blob = new Blob([body], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export async function copyJson(payload: unknown): Promise<boolean> {
  const body = JSON.stringify(payload, null, 2)
  if (!navigator?.clipboard?.writeText) return false
  await navigator.clipboard.writeText(body)
  return true
}

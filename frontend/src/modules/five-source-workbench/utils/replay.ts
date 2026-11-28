import type { SourceTrace, WorkbenchResult } from '../types'

// Replay records are held in memory by the Agentic service for 24 hours after the answer.
export const REPLAY_RETENTION_TEXT = 'Kept for 24 hours after the answer, in memory only: a service restart removes it.'

/** Turns a failed replay call into a message that says why the record cannot be shown. */
export function replayErrorMessage(message: string): string {
  if (/\b410\b|REPLAY_EXPIRED/.test(message)) {
    return `This replay record has expired. ${REPLAY_RETENTION_TEXT}`
  }
  if (/\b404\b|REPLAY_NOT_FOUND/.test(message)) {
    return 'No replay record with this correlation ID. Check the ID; a record is also gone if it is older than 24 hours or the service restarted since the answer.'
  }
  if (/\b403\b/.test(message)) {
    return 'This record belongs to a tenant or vCPPS you are not authorised for.'
  }
  return message
}

export type ErpAuditState = 'not_used' | 'recorded' | 'not_recorded'

export interface ErpAuditStep {
  action: string
  ok: boolean
  detail: string
}

export interface ErpAuditStatus {
  state: ErpAuditState
  label: string
  summary: string
  steps: ErpAuditStep[]
}

const CALLBACKS = new Set(['rag-audit', 'usage', 'evidence-use'])

function stepDetail(trace: SourceTrace): string {
  if (trace.status === 'success') return trace.safe_message ? `recorded (${trace.safe_message})` : 'recorded'
  return trace.safe_message || trace.error_code || 'failed'
}

/** Whether ERP evidence was used, and whether its rag-audit and usage callbacks were recorded. */
export function erpAuditStatus(result: WorkbenchResult): ErpAuditStatus {
  const decision = result.policy_decisions.find(item => item.policy_id === 'erp-evidence-use')
  const steps = result.trace
    .filter(trace => trace.source === 'E' && CALLBACKS.has(trace.action))
    .map(trace => ({ action: trace.action, ok: trace.status === 'success', detail: stepDetail(trace) }))
  if (!decision && !steps.length) {
    return { state: 'not_used', label: 'NOT USED', steps,
      summary: 'No ERP evidence supported this answer, so no ERP audit was needed.' }
  }
  if (decision?.result === 'allowed' && steps.length && steps.every(step => step.ok)) {
    return { state: 'recorded', label: 'RECORDED', steps,
      summary: 'The ERP accepted the evidence-use audit and usage records for this answer.' }
  }
  return { state: 'not_recorded', label: 'NOT RECORDED', steps,
    summary: 'The ERP did not confirm the evidence-use records, so the answer was withheld.' }
}

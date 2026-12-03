import type { AnswerRecord, LifecycleState, SourceCode, SourceDecision, SourceAvailability } from '../types'

/** A returned refusal object is not a released answer. */
export function answerStage(answer?: AnswerRecord | null): { label: string; state: 'done' | 'partial' | 'idle' } {
  if (!answer) return { label: 'Await execution', state: 'idle' }
  if (answer.outcome === 'answered') return { label: 'Answer available', state: 'done' }
  if (answer.outcome === 'extractive') return { label: 'Extractive answer available', state: 'done' }
  if (answer.outcome === 'clarification') return { label: 'Clarification needed', state: 'partial' }
  return { label: 'Answer withheld', state: 'partial' }
}

export interface SourcePresentation {
  code: SourceCode
  name: string
  shortName: string
  description: string
  accent: string
  softAccent: string
  icon: 'cube' | 'pulse' | 'brain' | 'document' | 'database'
}

export const SOURCE_PRESENTATION: Record<SourceCode, SourcePresentation> = {
  A: {
    code: 'A',
    name: 'AAS',
    shortName: 'AAS',
    description: 'Semantic asset identity',
    accent: '#22c7f2',
    softAccent: 'rgba(34, 199, 242, .16)',
    icon: 'cube'
  },
  T: {
    code: 'T',
    name: 'Telemetry',
    shortName: 'Telemetry',
    description: 'Live / event evidence',
    accent: '#f5bd23',
    softAccent: 'rgba(245, 189, 35, .16)',
    icon: 'pulse'
  },
  D: {
    code: 'D',
    name: 'Descriptive AI + GRASP',
    shortName: 'DAI + GRASP',
    description: 'Analytics + optimization',
    accent: '#b65cff',
    softAccent: 'rgba(182, 92, 255, .16)',
    icon: 'brain'
  },
  R: {
    code: 'R',
    name: 'RAG Documents',
    shortName: 'RAG Docs',
    description: 'Manuals / procedures',
    accent: '#36d399',
    softAccent: 'rgba(54, 211, 153, .16)',
    icon: 'document'
  },
  E: {
    code: 'E',
    name: 'ERP APIs',
    shortName: 'ERP',
    description: 'Business reality',
    accent: '#ff8a32',
    softAccent: 'rgba(255, 138, 50, .16)',
    icon: 'database'
  }
}

export const SOURCE_ORDER: SourceCode[] = ['A', 'T', 'D', 'R', 'E']

const lifecyclePriority: LifecycleState[] = [
  'blocked', 'unavailable', 'partial', 'no_data', 'used', 'returned', 'invoked', 'selected', 'skipped', 'ready', 'unknown'
]

export function resolveLifecycleState(
  availability?: SourceAvailability,
  decision?: SourceDecision
): LifecycleState {
  const candidates: LifecycleState[] = []
  if (availability?.lifecycle_state) candidates.push(availability.lifecycle_state)
  if (decision?.state) candidates.push(decision.state)
  if (decision?.policy_result === 'blocked') candidates.push('blocked')
  if (decision?.contributed) candidates.push('used')
  if (decision?.selected && !decision.contributed) candidates.push('selected')
  if (decision && !decision.selected) candidates.push('skipped')
  if (availability && !availability.available) candidates.push('unavailable')
  if (availability?.available && availability?.eligible === 'eligible') candidates.push('ready')
  for (const state of lifecyclePriority) {
    if (candidates.includes(state)) return state
  }
  return 'unknown'
}

export function lifecycleLabel(value: LifecycleState): string {
  const labels: Record<LifecycleState, string> = {
    unknown: 'UNKNOWN',
    ready: 'READY',
    selected: 'SELECTED',
    invoked: 'INVOKED',
    returned: 'RETURNED',
    used: 'USED',
    skipped: 'SKIPPED',
    blocked: 'BLOCKED',
    unavailable: 'UNAVAILABLE',
    no_data: 'NO DATA',
    partial: 'PARTIAL'
  }
  return labels[value]
}

export function lifecycleTone(value: LifecycleState): 'positive' | 'info' | 'warning' | 'danger' | 'muted' {
  if (['used', 'returned', 'ready'].includes(value)) return 'positive'
  if (['selected', 'invoked'].includes(value)) return 'info'
  if (['partial', 'no_data'].includes(value)) return 'warning'
  if (['blocked', 'unavailable'].includes(value)) return 'danger'
  return 'muted'
}

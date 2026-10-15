import type { SourceCode } from '../types'

export interface WorkbenchDemoFixture {
  name: string
  matrixCaseId: string
  question: string
  expectedSources: SourceCode[]
  reviewerShouldSee: string
}

/**
 * Representative acceptance/demo paths from the Version 2 deck.
 * These are development fixtures only. The deployed Director remains authoritative.
 */
export const WORKBENCH_DEMO_FIXTURES: WorkbenchDemoFixture[] = [
  {
    name: 'Manual lookup',
    matrixCaseId: 'Q001',
    question: 'What is the correct startup procedure for the selected packaging line?',
    expectedSources: ['A', 'R'],
    reviewerShouldSee: 'Documents selected; Telemetry, Descriptive AI/GRASP and ERP skipped with structured rationale.'
  },
  {
    name: 'Current condition',
    matrixCaseId: 'Q006',
    question: 'What is happening right now on the selected line?',
    expectedSources: ['A', 'T'],
    reviewerShouldSee: 'Telemetry selected; other evidence domains remain visibly skipped unless requested.'
  },
  {
    name: 'Root cause',
    matrixCaseId: 'Q093',
    question: 'What sources should be used for a root-cause question?',
    expectedSources: ['A', 'T', 'D', 'R'],
    reviewerShouldSee: 'Plant signals, analytics and governed documents support the explanation; ERP stays out unless business impact is requested.'
  },
  {
    name: 'Business consequence',
    matrixCaseId: 'Q010',
    question: 'Is current plant operation putting business commitments at risk?',
    expectedSources: ['A', 'T', 'D', 'E'],
    reviewerShouldSee: 'ERP is selected because customer/order/business commitments are explicitly requested.'
  },
  {
    name: 'High-stakes approval',
    matrixCaseId: 'Q099',
    question: 'Can this AI recommendation be approved for execution?',
    expectedSources: ['A', 'T', 'D', 'R', 'E'],
    reviewerShouldSee: 'All five evidence domains are considered and policy/gaps/replay stay visible.'
  }
]

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { useWorkbench } from '../src/modules/five-source-workbench/composables/useWorkbench.ts'
import { answerStage, resolveLifecycleState, lifecycleLabel } from '../src/modules/five-source-workbench/utils/sourcePresentation.ts'

test('answer flow distinguishes a returned refusal from a released answer', () => {
  assert.deepEqual(answerStage(), { label: 'Await execution', state: 'idle' })
  assert.equal(answerStage({ outcome: 'answered', text: 'Cited answer [1].' }).state, 'done')
  assert.equal(answerStage({ outcome: 'extractive', text: 'Quoted passage [1].' }).label, 'Extractive answer available')
  for (const outcome of ['no_evidence', 'error', undefined]) {
    assert.deepEqual(answerStage({ outcome, text: 'An answer was withheld.' }), { label: 'Answer withheld', state: 'partial' })
  }
})

const context = { tenant_id: 'tenant-a', vcpps_id: 'line-a' }
function transaction(source, state, code, severity = 'error', outcome = 'no_evidence') {
  return { correlation_id: 'synthetic-failure', context, availability: [{ source, configured: true, available: true, lifecycle_state: 'ready' }],
    plan: { decisions: [{ source, selected: true, state, contributed: false, policy_result: state === 'blocked' ? 'blocked' : 'allowed' }] },
    gaps: [{ code, source, required: true, severity, message: 'Source failure is visible.' }],
    evidence: [], trace: [], answer: { outcome, text: outcome === 'no_evidence' ? 'No answer was released.' : 'Scoped passage [1].' } }
}
async function display(data) {
  const wb = useWorkbench({ execute: async () => data })
  wb.setContext(context); wb.question.value = 'What evidence is available?'
  await wb.run()
  return wb
}

for (const source of ['A', 'T', 'D', 'R', 'E']) {
  test(`${source} source failure remains unavailable despite a prior ready health probe`, async () => {
    const data = transaction(source, 'unavailable', 'SOURCE_CALL_FAILED')
    const wb = await display(data)
    const state = resolveLifecycleState(wb.availability.value[0], wb.decisions.value[0])
    assert.equal(state, 'unavailable')
    assert.equal(lifecycleLabel(state), 'UNAVAILABLE')
    assert.equal(wb.blockingGaps.value[0].code, 'SOURCE_CALL_FAILED')
    assert.equal(wb.result.value.answer.outcome, 'no_evidence')
  })
}

test('policy denial remains BLOCKED and no-data remains NO DATA', async () => {
  for (const [state, code, label] of [['blocked', 'SOURCE_BLOCKED', 'BLOCKED'], ['no_data', 'SOURCE_NO_DATA', 'NO DATA']]) {
    const wb = await display(transaction('E', state, code))
    assert.equal(lifecycleLabel(resolveLifecycleState(wb.availability.value[0], wb.decisions.value[0])), label)
    assert.equal(wb.blockingGaps.value[0].code, code)
  }
})

test('incomplete corpus warning stays visible without hiding the permitted answer', async () => {
  const wb = await display(transaction('R', 'partial', 'R_CORPUS_INCOMPLETE', 'warning', 'answered'))
  assert.equal(wb.blockingGaps.value.length, 0)
  assert.equal(wb.partialGaps.value[0].code, 'R_CORPUS_INCOMPLETE')
  assert.equal(resolveLifecycleState(wb.availability.value[0], wb.decisions.value[0]), 'partial')
  assert.equal(wb.result.value.answer.outcome, 'answered')
})

test('scoped extractive fallback keeps its model warning and citations', async () => {
  const data = transaction('R', 'returned', 'LLM_UNAVAILABLE', 'warning', 'extractive')
  data.gaps[0].source = null; data.gaps[0].required = false
  data.answer.cited_evidence_ids = ['permitted-passage']
  const wb = await display(data)
  assert.equal(wb.partialGaps.value[0].code, 'LLM_UNAVAILABLE')
  assert.equal(wb.result.value.answer.outcome, 'extractive')
  assert.deepEqual(wb.result.value.answer.cited_evidence_ids, ['permitted-passage'])
})

test('internal outage clears a previous transaction and exposes an error without fallback evidence', async () => {
  let failed = false
  const wb = useWorkbench({ execute: async () => {
    if (failed) throw new Error('Workbench API 503: CONTEXT_CHECK_UNAVAILABLE')
    return transaction('R', 'returned', 'INFORMATION', 'warning', 'answered')
  } })
  wb.setContext(context); wb.question.value = 'What evidence is available?'
  await wb.run(); assert.ok(wb.result.value)
  failed = true; await wb.run()
  assert.equal(wb.result.value, null)
  assert.match(wb.error.value, /503.*CONTEXT_CHECK_UNAVAILABLE/)
})

// Optional local integration check using actual synthetic API responses from the Python runner.
if (process.env.SOURCE_FAILURE_RESPONSES) {
  const records = JSON.parse(readFileSync(process.env.SOURCE_FAILURE_RESPONSES, 'utf8'))
  test('actual failure-run API records retain their gaps and outcomes in the Workbench', async () => {
    assert.ok(records.length > 0)
    for (const { response } of records) {
      const wb = await display(response)
      assert.equal(wb.error.value, null)
      assert.equal(wb.result.value.answer.outcome, response.answer.outcome)
      assert.deepEqual(wb.blockingGaps.value.map(g => g.code), response.gaps.filter(g => g.required && ['error', 'critical'].includes(g.severity)).map(g => g.code))
      assert.deepEqual(wb.partialGaps.value.map(g => g.code), response.gaps.filter(g => !(g.required && ['error', 'critical'].includes(g.severity))).map(g => g.code))
    }
  })
}

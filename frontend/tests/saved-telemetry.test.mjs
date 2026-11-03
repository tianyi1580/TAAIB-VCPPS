import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { useGenAi } from '../src/composables/useGenAi.ts'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })
const context = { tenantId: 'tenant-a', plantId: 'line-a', telemetryRunId: 'run-a',
  timeRangeStartUtc: '2026-01-01T10:00:00Z', timeRangeEndUtc: '2026-01-01T11:00:00Z',
  machineIds: ['browser-zone'], telemetryData: { actual_value: 999 }, modelOutputs: { forecast: 999 } }
const source = { context: { run_id: 'run-a', time_window: { start: context.timeRangeStartUtc, end: context.timeRangeEndUtc } },
  items: [{ id: 'series-a', signal_id: 'temperature', machine_id: 'M1', signal_type: 'sensor', points: 10,
    min: 0, max: 2, mean: 1, observed_at: context.timeRangeEndUtc }] }
const result = { success: true, job_id: 'job-a', correlation_id: 'job-a', source_evidence: source,
  source_gaps: ['TELEMETRY_UNIT_UNKNOWN'], output: { what_happened: 'Observed mean 1; units unknown.', likely_causes: [],
    confidence: 0.4, assumptions: [], next_checks: [], cited_evidence_ids: ['series-a'],
    technical_details: { run_id: 'run-a' } } }
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })

test('saved-window request carries exact scope and excludes browser-built evidence', async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/agentic/explain')
    const body = JSON.parse(options.body)
    assert.equal(body.telemetry_run_id, 'run-a')
    assert.equal(body.tenant_id, 'tenant-a')
    assert.equal(body.time_range_start_utc, context.timeRangeStartUtc)
    assert.equal(body.time_range_end_utc, context.timeRangeEndUtc)
    assert.deepEqual(body.machine_ids, [])
    assert.equal(body.telemetry_data, null)
    assert.equal(body.model_outputs, null)
    return json(result)
  }
  const ai = useGenAi()
  await ai.explainViaAgentic('What is happening now?', context)
  assert.equal(ai.error.value, null)
  assert.deepEqual(ai.savedTelemetryEvidence.value, source)
  assert.equal(ai.savedTelemetryCorrelation.value, 'job-a')
  assert.equal(ai.explainResult.value.evidenceUsed[0].id, 'series-a')
  assert.equal(ai.explainResult.value.evidenceUsed[0].type, 'telemetry')
})

test('refusal keeps source observations and gaps visible without a released answer', async () => {
  globalThis.fetch = async () => json({ ...result, success: false,
    source_gaps: ['STALE_TELEMETRY'], error: 'Saved observations are stale.', output: { output_type: 'refusal' } })
  const ai = useGenAi()
  await ai.explainViaAgentic('What is happening now?', context)
  assert.equal(ai.explainResult.value, null)
  assert.deepEqual(ai.savedTelemetryEvidence.value, source)
  assert.deepEqual(ai.savedTelemetryGaps.value, ['STALE_TELEMETRY'])
  assert.match(ai.error.value, /stale/)
})

test('scope change clears observations and rejects an old in-flight result', async () => {
  let finish
  globalThis.fetch = async () => new Promise(resolve => { finish = resolve })
  const ai = useGenAi()
  const pending = ai.explainViaAgentic('What is happening now?', context)
  ai.clearGenAiState()
  finish(json(result))
  await pending
  assert.equal(ai.savedTelemetryEvidence.value, null)
  assert.equal(ai.explainResult.value, null)
  assert.equal(ai.savedTelemetryCorrelation.value, null)
})

test('a later authorization failure clears previous source evidence and exposes the safe error', async () => {
  globalThis.fetch = async () => json(result)
  const ai = useGenAi()
  await ai.explainViaAgentic('What is happening now?', context)
  globalThis.fetch = async () => json({ detail: 'SAVED_TELEMETRY_HTTP_403' }, 403)
  await ai.explainViaAgentic('What is happening now?', { ...context, plantId: 'line-b' })
  assert.equal(ai.savedTelemetryEvidence.value, null)
  assert.equal(ai.explainResult.value, null)
  assert.match(ai.error.value, /SAVED_TELEMETRY_HTTP_403/)
})

test('legacy requests without a saved telemetry run preserve the existing payload', async () => {
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    assert.equal(body.telemetry_run_id, null)
    assert.deepEqual(body.telemetry_data, { actual_value: 999 })
    assert.deepEqual(body.machine_ids, ['browser-zone'])
    return json({ success: true, output: result.output })
  }
  const ai = useGenAi()
  await ai.explainViaAgentic('Explain this signal.', { ...context, telemetryRunId: undefined })
  assert.ok(ai.explainResult.value)
  assert.equal(ai.savedTelemetryEvidence.value, null)
})

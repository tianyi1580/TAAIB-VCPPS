import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { useGenAi } from '../src/composables/useGenAi.ts'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })
const context = { tenantId: 'tenant-a', vcppsId: 'line-a', assetId: 'machine-a' }
const evidence = { doc_id: 'manual-a', doc_type: 'document', title: 'Startup manual', snippet: 'Check the guard.', approval_status: 'approved' }
const answer = { rag_triggered: true, explanation: 'Check the guard.', telemetry: [], mongo_evidence: [evidence],
  aas_injected: null, director: { rag_needed: true, strategy: 'ws-d-retrieve', scope: 'tenant-a' } }
const json = (data, status = 200) => new Response(JSON.stringify(data), { status,
  headers: { 'content-type': 'application/json' } })

test('legacy question carries selected vCPPS as plantId and renders returned evidence', async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/rag/query')
    const body = JSON.parse(options.body)
    assert.equal(body.plantId, context.vcppsId)
    assert.equal(body.tenantId, context.tenantId)
    assert.equal(body.assetId, context.assetId)
    assert.equal(body.query, 'How do I start safely?')
    return json(answer)
  }
  const ai = useGenAi()
  await ai.explain('How do I start safely?', context)
  assert.equal(ai.error.value, null)
  assert.equal(ai.explainResult.value.explanation, answer.explanation)
  assert.equal(ai.explainResult.value.evidenceUsed[0].id, 'manual-a')
  assert.equal(ai.isLoading.value, false)
})

for (const status of [400, 401, 403, 502, 503]) {
  test(`HTTP ${status} clears the previous answer without substituting evidence`, async () => {
    const ai = useGenAi()
    globalThis.fetch = async () => json(answer)
    await ai.explain('Startup procedure?', context)
    assert.ok(ai.explainResult.value)
    globalThis.fetch = async () => json({ detail: { code: 'CONTEXT_UNAUTHORIZED' } }, status)
    await ai.explain('Startup procedure?', { ...context, vcppsId: 'line-b' })
    assert.equal(ai.explainResult.value, null)
    assert.match(ai.error.value, new RegExp(`RAG API ${status}`))
    assert.equal(ai.isLoading.value, false)
    assert.equal(ai.activeAction.value, null)
  })
}

test('network failure leaves no fabricated answer and the next valid query recovers', async () => {
  globalThis.fetch = async () => { throw new TypeError('Network unavailable') }
  const ai = useGenAi()
  await ai.explain('Startup procedure?', context)
  assert.equal(ai.explainResult.value, null)
  assert.match(ai.error.value, /Network unavailable/)
  globalThis.fetch = async () => json(answer)
  await ai.explain('Startup procedure?', context)
  assert.equal(ai.error.value, null)
  assert.equal(ai.explainResult.value.explanation, answer.explanation)
})

test('late denial from the previous context cannot clear the current answer', async () => {
  let finish
  globalThis.fetch = async () => new Promise(resolve => { finish = resolve })
  const ai = useGenAi()
  const previous = ai.explain('Startup procedure?', context)
  ai.clearGenAiState()
  globalThis.fetch = async () => json(answer)
  await ai.explain('Startup procedure?', { ...context, vcppsId: 'line-b' })
  finish(json({ detail: 'Denied' }, 403))
  await previous
  assert.equal(ai.error.value, null)
  assert.equal(ai.explainResult.value.explanation, answer.explanation)
})

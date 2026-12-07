import test from 'node:test'
import assert from 'node:assert/strict'
import { nextTick } from 'vue'
import { hostContext } from '../src/modules/five-source-workbench/integration/hostContext.ts'
import { useWorkbench } from '../src/modules/five-source-workbench/composables/useWorkbench.ts'
import { WorkbenchApi } from '../src/modules/five-source-workbench/services/api.ts'
import { usePlatformSession } from '../src/composables/usePlatformSession.ts'

const session = { authenticated: true, tenantId: 'tenant-a', tenantSource: 'vcpps_api_subscription_tenant', userId: 'operator-a' }
const workflow = { tenantId: 'tenant-a', vcppsId: 'line-a', runId: 'run-a', streamId: 'stream-a', horizon: 'shift', skuMode: 'all', sku: '', selectedDescriptiveModels: ['forecasting'], modelingGoals: ['forecasting'], timeRangeStartUtc: '2026-10-24T10:00:00Z', timeRangeEndUtc: '2026-10-24T12:00:00Z' }
const scope = { tenant_id: 'tenant-a', vcpps_id: 'line-a', run_id: 'run-a', time_window: { start: workflow.timeRangeStartUtc, end: workflow.timeRangeEndUtc } }
const response = (context = scope) => ({ correlation_id: 'corr-a', request_id: 'request-a', context, availability: [], evidence: [], gaps: [], policy_decisions: [], plan: { decisions: [] }, answer: { text: 'Recorded answer' } })
function fakeApi(overrides = {}) {
  return new Proxy(overrides, { get: (target, name) => target[name] ?? (() => { throw new Error(`Unexpected API call: ${String(name)}`) }) })
}

test('host context uses the session tenant and workflow window without guessed AAS/module/actor values', () => {
  const value = hostContext(session, workflow)
  assert.equal(value.blockedReason, null)
  assert.deepEqual(value.context, scope)
  assert.deepEqual(value.actor, { user_id: 'operator-a', display_name: undefined, roles: [] })
})

test('session loss, untrusted tenant headers and cross-tenant workflow block execution', () => {
  for (const [identity, context] of [[null, workflow], [{ ...session, authenticated: false }, workflow], [{ ...session, tenantSource: 'trusted_header' }, workflow], [session, { ...workflow, tenantId: 'tenant-b' }], [session, null]]) {
    assert.ok(hostContext(identity, context).blockedReason)
  }
})

test('workflow needs a saved run, model/goals/scope/SKU choices and a valid time window', () => {
  for (const patch of [{ runId: '' }, { vcppsId: '' }, { selectedDescriptiveModels: [] }, { modelingGoals: [] }, { streamId: '' }, { horizon: '' }, { skuMode: 'single' }, { timeRangeStartUtc: 'bad' }, { timeRangeEndUtc: workflow.timeRangeStartUtc }]) {
    assert.ok(hostContext(session, { ...workflow, ...patch }).blockedReason, JSON.stringify(patch))
  }
})

test('blocked context makes no query, health, readiness, replay or policy calls', async () => {
  const wb = useWorkbench(fakeApi())
  wb.setContext(scope)
  wb.setBlockedReason('Workflow incomplete')
  wb.question.value = 'Why?'
  for (const action of [() => wb.run(), () => wb.previewPlan(), () => wb.refreshHealth(), () => wb.testSource('R'), () => wb.loadReplay('corr-a'), () => wb.loadPolicies()]) assert.equal(await action(), undefined)
  assert.equal(wb.result.value, null)
})

test('switching vCPPS clears evidence and drops a late response from the previous context', async () => {
  let complete
  const wb = useWorkbench(fakeApi({ execute: () => new Promise(resolve => { complete = resolve }) }))
  wb.setContext({ ...scope, aas_path: '/old/asset' })
  wb.question.value = 'Why?'
  const pending = wb.run()
  wb.setContext({ tenant_id: 'tenant-b', vcpps_id: 'line-b' })
  complete(response())
  assert.equal(await pending, undefined)
  assert.equal(wb.result.value, null)
  assert.equal(wb.context.aas_path, undefined)
  assert.deepEqual(wb.availability.value, [])
})

test('session invalidation discards inflight evidence and keeps the gate blocked', async () => {
  let complete
  const wb = useWorkbench(fakeApi({ execute: () => new Promise(resolve => { complete = resolve }) }))
  wb.setContext(scope)
  wb.question.value = 'Why?'
  const pending = wb.run()
  wb.setBlockedReason('Session expired')
  complete(response())
  await pending
  assert.equal(wb.result.value, null)
  assert.equal(wb.contextReady.value, false)
})

test('failed execution clears the previous successful answer and exposes the live error', async () => {
  let fail = false
  const wb = useWorkbench(fakeApi({ execute: async () => { if (fail) throw new Error('Workbench API 503: R unavailable'); return response() } }))
  wb.setContext(scope)
  wb.question.value = 'Why?'
  await wb.run()
  assert.ok(wb.result.value)
  fail = true
  await wb.run()
  assert.equal(wb.result.value, null)
  assert.match(wb.error.value, /503.*R unavailable/)
})

test('replay displays a stored transaction without changing the host selected scope', async () => {
  const stored = response({ tenant_id: 'tenant-a', vcpps_id: 'line-other' })
  const wb = useWorkbench(fakeApi({ replay: async () => stored }))
  wb.setContext(scope)
  await wb.loadReplay('corr-a')
  assert.equal(wb.result.value.context.vcpps_id, 'line-other')
  assert.equal(wb.context.vcpps_id, 'line-a')
})

test('policy mutation remains blocked before an API call', async () => {
  const wb = useWorkbench(fakeApi())
  wb.setContext(scope)
  await wb.savePolicy({ source: 'R' })
  assert.match(wb.error.value, /Policy editing is disabled/)
})

test('structured service errors preserve gap code and correlation ID without demo data', async () => {
  const api = new WorkbenchApi({ fetchImpl: async () => new Response(JSON.stringify({ detail: { code: 'CONTEXT_UNAUTHORIZED', correlation_id: 'corr-denied' } }), { status: 403, headers: { 'content-type': 'application/json' } }) })
  await assert.rejects(api.execute('Why?', scope), /403.*CONTEXT_UNAUTHORIZED.*corr-denied/)
})

test('the default fetch is called with the global object, not the API client', async () => {
  const original = globalThis.fetch
  globalThis.fetch = function (url) {
    // Browsers throw "Illegal invocation" when fetch runs with any other receiver.
    if (this !== globalThis && this !== undefined) throw new TypeError('Illegal invocation')
    return Promise.resolve(new Response(JSON.stringify({ status: 'ok', url }), { status: 200, headers: { 'content-type': 'application/json' } }))
  }
  try {
    const api = new WorkbenchApi({ baseUrl: '/intelligence/rag/workbench' })
    await assert.doesNotReject(() => api.health({ tenant_id: 'tenant-a', vcpps_id: 'line-01' }))
  } finally {
    globalThis.fetch = original
  }
})

test('network errors propagate through the live API', async () => {
  const api = new WorkbenchApi({ fetchImpl: async () => { throw new Error('Network offline') } })
  await assert.rejects(api.health(scope), /Network offline/)
})

test('session reader shares one request and clears the verified session on refresh failure', async () => {
  const original = globalThis.fetch
  let calls = 0
  let complete
  globalThis.fetch = () => { calls++; return new Promise(resolve => { complete = resolve }) }
  try {
    const shared = usePlatformSession()
    const first = shared.refreshSession()
    const second = usePlatformSession().refreshSession()
    complete(new Response(JSON.stringify(session)))
    await Promise.all([first, second])
    assert.equal(calls, 1)
    assert.equal(shared.session.value.tenantId, 'tenant-a')
    globalThis.fetch = async () => new Response('', { status: 401 })
    await assert.rejects(shared.refreshSession(), /401/)
    assert.equal(shared.session.value, null)
  } finally { globalThis.fetch = original }
})


test('a new workflow run or model selection invalidates evidence even for the same vCPPS/window', async () => {
  const wb = useWorkbench(fakeApi({ execute: async () => response() }))
  const first = hostContext(session, workflow)
  const next = hostContext(session, { ...workflow, runId: 'run-b', selectedDescriptiveModels: ['anomaly_detection'] })
  wb.setContext(first.context, first.workflowKey)
  wb.question.value = 'Why?'
  await wb.run()
  assert.ok(wb.result.value)
  wb.setContext(next.context, next.workflowKey)
  assert.equal(wb.result.value, null)
  assert.deepEqual(wb.context, { ...scope, run_id: 'run-b' })
})

test('a scope that becomes ready reloads source readiness; a blocked scope makes no call', async () => {
  const calls = []
  const wb = useWorkbench(fakeApi({ health: async context => { calls.push(context.vcpps_id); return [{ source: 'R', state: context.vcpps_id }] } }), { reloadOnScopeChange: true })
  wb.setContext(scope)
  await nextTick()
  assert.deepEqual(calls, ['line-a'])
  await Promise.resolve()
  assert.equal(wb.availability.value[0].state, 'line-a')
  wb.setBlockedReason('Session expired')
  await nextTick()
  assert.deepEqual(calls, ['line-a'])
  assert.deepEqual(wb.availability.value, [])
  wb.setBlockedReason(null)
  wb.setContext({ ...scope, vcpps_id: 'line-b' })
  await nextTick()
  assert.deepEqual(calls, ['line-a', 'line-b'])
})

test('a request left over from the previous scope neither blocks nor answers the new scope', async () => {
  const pending = []
  const wb = useWorkbench(fakeApi({ health: context => new Promise(resolve => pending.push({ context, resolve })) }))
  wb.setContext(scope)
  const old = wb.refreshHealth()
  assert.equal(await wb.refreshHealth(), undefined)
  assert.equal(pending.length, 1)
  wb.setContext({ ...scope, vcpps_id: 'line-b' })
  assert.equal(wb.loading.value, false)
  const next = wb.refreshHealth()
  assert.equal(pending.length, 2)
  assert.equal(wb.loading.value, true)
  pending[1].resolve([{ source: 'R', state: 'line-b' }])
  await next
  pending[0].resolve([{ source: 'R', state: 'line-a' }])
  assert.equal(await old, undefined)
  assert.equal(wb.availability.value[0].state, 'line-b')
  assert.equal(wb.loading.value, false)
})

test('the document register is read for the selected vCPPS only; tenant is never sent by the browser', async () => {
  const calls = []
  const api = new WorkbenchApi({ baseUrl: '/intelligence/rag/workbench', fetchImpl: async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ vcpps_id: 'line-a', documents: [{ doc_id: 'doc-1', status: 'indexed', searchable: true }] }), { status: 200, headers: { 'content-type': 'application/json' } }) } })
  const documents = await api.listDocuments(scope)
  assert.deepEqual(documents.map(x => x.doc_id), ['doc-1'])
  assert.equal(calls[0].url, '/intelligence/rag/documents?vcpps_id=line-a')
  assert.ok(!calls[0].url.includes('tenant'))
  assert.equal(calls[0].init.body, undefined)
})

test('source health passes the selected tenant_id, vcpps_id and run_id', async () => {
  const calls = []
  const api = new WorkbenchApi({ baseUrl: '/intelligence/rag/workbench', fetchImpl: async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify([{ source: 'D', state: 'connected' }]), { status: 200, headers: { 'content-type': 'application/json' } }) } })
  const availability = await api.health(scope)
  assert.equal(availability[0].source, 'D')
  assert.equal(calls[0].url, '/intelligence/rag/workbench/sources/health?tenant_id=tenant-a&vcpps_id=line-a&run_id=run-a')
})

test('citation links open the stored PDF at the cited page and are only built for document IDs', () => {
  const api = new WorkbenchApi({ baseUrl: '/intelligence/rag/workbench' })
  assert.equal(api.documentFileUrl('doc-1', 'line a', 4), '/intelligence/rag/documents/doc-1/file?vcpps_id=line+a#page=4')
  assert.equal(api.documentFileUrl('doc-1', 'line-a'), '/intelligence/rag/documents/doc-1/file?vcpps_id=line-a')
  assert.equal(api.documentFileUrl('doc-1', 'line-a', 0), '/intelligence/rag/documents/doc-1/file?vcpps_id=line-a')
  for (const bad of ['', 'Operating manual', '../x', 'a/b', 'javascript:alert(1)//', 'x?y']) assert.equal(api.documentFileUrl(bad, 'line-a', 1), null, bad)
  assert.equal(api.documentFileUrl('doc-1', ' ', 1), null)
})

test('a failed document register stays with its panel and a scope change clears the list', async () => {
  let fail = false
  const wb = useWorkbench(fakeApi({ listDocuments: async context => { if (fail) throw new Error('Workbench API 503: DOCUMENTS_UNAVAILABLE'); return [{ doc_id: `doc-${context.vcpps_id}`, status: 'indexed', searchable: true }] } }))
  wb.setContext(scope)
  await wb.loadDocuments()
  assert.deepEqual(wb.documents.value.map(x => x.doc_id), ['doc-line-a'])
  fail = true
  await wb.loadDocuments()
  assert.equal(wb.documents.value, null)
  assert.match(wb.documentsError.value, /DOCUMENTS_UNAVAILABLE/)
  assert.equal(wb.error.value, null)
  wb.setContext({ tenant_id: 'tenant-a', vcpps_id: 'line-b' })
  assert.equal(wb.documents.value, null)
  assert.equal(wb.documentsError.value, null)
  wb.setBlockedReason('Workflow incomplete')
  assert.equal(await wb.loadDocuments(), undefined)
})

test('unbound policy administration is shown in the governance panel, not as a Workbench error', async () => {
  let bound = false
  const wb = useWorkbench(fakeApi({ listPolicies: async () => { if (!bound) throw new Error('Workbench API 501: Admin authorization is not bound.'); return [{ source: 'R', enabled: true }] } }))
  wb.setContext(scope)
  await wb.loadPolicies()
  assert.deepEqual(wb.policies.value, [])
  assert.match(wb.policiesError.value, /not bound/)
  assert.equal(wb.error.value, null)
  bound = true
  await wb.loadPolicies()
  assert.deepEqual(wb.policies.value.map(x => x.source), ['R'])
  assert.equal(wb.policiesError.value, null)
  wb.setContext({ tenant_id: 'tenant-a', vcpps_id: 'line-b' })
  assert.equal(wb.policiesError.value, null)
})

test('evidence view stays usable by keyboard: no focus outline is removed and the expander reports its state', async () => {
  const { readFileSync, readdirSync } = await import('node:fs')
  const root = new URL('../src/modules/five-source-workbench/', import.meta.url)
  const read = name => readFileSync(new URL(name, root), 'utf8')
  const components = readdirSync(new URL('components/', root)).filter(name => name.endsWith('.vue')).map(name => `components/${name}`)
  for (const name of [...components, 'FiveSourceWorkbench.vue', 'styles/workbench.css']) {
    assert.doesNotMatch(read(name), /outline:\s*(0|none)\b/, `${name} removes the focus outline`)
    assert.doesNotMatch(read(name), /<(div|span|article|li|tr)\b[^>]*@click/, `${name} has a click handler on an element the keyboard cannot reach`)
  }
  assert.match(read('styles/workbench.css'), /:focus-visible/)
  const inspector = read('components/EvidenceInspector.vue')
  assert.match(inspector, /class="evidence-card__summary"[^>]*:aria-expanded=/)
  assert.match(inspector, /type="search"[^>]*aria-label=/)
  assert.match(read('components/ReplayAuditPanel.vue'), /<label for="workbench-replay-id">/)
})

test('the approve action is offered only for a Tenant Admin resolved by the platform', () => {
  assert.deepEqual(hostContext({ ...session, role: 'Admin' }, workflow).actor.roles, ['Admin'])
  for (const identity of [session, { ...session, role: 'admin' }, { ...session, role: 'Admin', tenantSource: 'token_claim' }]) {
    assert.deepEqual(hostContext(identity, workflow).actor.roles, [], JSON.stringify(identity))
  }
})

test('document approval sends only the decision; the server picks the user', async () => {
  const calls = []
  const api = new WorkbenchApi({ baseUrl: '/intelligence/rag/workbench', fetchImpl: async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ doc_id: 'doc-1', vcpps_id: 'line a', correlation_id: 'c', approval: { approvedForAi: true }, document: null, search_updated: true, index_updated: true }), { status: 200, headers: { 'content-type': 'application/json' } }) } })
  await api.setDocumentApproval('doc-1', 'line a', true)
  assert.equal(calls[0].url, '/intelligence/rag/documents/doc-1/ai-approval?vcpps_id=line+a')
  assert.equal(calls[0].init.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].init.body), { approvedForAi: true })
})

test('approval outcome stays in the Documents panel and reloads the register', async () => {
  let listed = 0
  const wb = useWorkbench(fakeApi({
    setDocumentApproval: async () => ({ approval: { approvedForAi: false }, document: null, search_updated: false, index_updated: false }),
    listDocuments: async () => { listed += 1; return [] },
  }))
  wb.setContext(scope)
  await wb.setDocumentApproval('doc-1', false)
  assert.equal(wb.approvalMessage.value.tone, 'warning')
  assert.match(wb.approvalMessage.value.text, /next document sync/)
  assert.equal(listed, 1)
  assert.equal(wb.error.value, null)

  const refused = useWorkbench(fakeApi({
    setDocumentApproval: async () => { throw new Error('Workbench API 403: {"code":"APPROVAL_FORBIDDEN","message":"Only a Tenant Admin can approve documents for AI use."}') },
  }))
  refused.setContext(scope)
  await refused.setDocumentApproval('doc-1', true)
  assert.deepEqual(refused.approvalMessage.value, { tone: 'danger', text: 'Not changed. Only a Tenant Admin can approve documents for AI use.' })
  assert.equal(refused.error.value, null)
})

test('a replay that expired or was never recorded says why, instead of a bare status code', async () => {
  const { replayErrorMessage } = await import('../src/modules/five-source-workbench/utils/replay.ts')
  for (const [failure, expected] of [
    ['Workbench API 410: REPLAY_EXPIRED', /has expired.*24 hours.*restart/],
    ['Workbench API 404: REPLAY_NOT_FOUND', /No replay record with this correlation ID/],
    ['Workbench API 403: CONTEXT_UNAUTHORIZED', /not authorised/],
  ]) {
    const wb = useWorkbench(fakeApi({ replay: async () => { throw new Error(failure) } }))
    wb.setContext(scope)
    assert.equal(await wb.loadReplay('corr-a'), undefined)
    assert.match(wb.error.value, expected, failure)
    assert.equal(wb.result.value, null)
  }
  assert.equal(replayErrorMessage('Workbench API 503: AGENTIC_WORKBENCH_UNAVAILABLE'), 'Workbench API 503: AGENTIC_WORKBENCH_UNAVAILABLE')
})

test('the ERP audit status shows whether evidence use was recorded, step by step', async () => {
  const { erpAuditStatus } = await import('../src/modules/five-source-workbench/utils/replay.ts')
  const trace = (action, status, extra = {}) => ({ trace_id: action, correlation_id: 'corr-a', source: 'E', action, status, started_at: '2026-11-28T00:00:00Z', ...extra })
  const policy = result => ({ policy_id: 'erp-evidence-use', source: 'E', result, reason_code: '', message: '', redacted_fields: [] })
  assert.equal(erpAuditStatus({ ...response(), trace: [trace('invoke', 'success')] }).state, 'not_used')
  const recorded = erpAuditStatus({ ...response(), policy_decisions: [policy('allowed')],
    trace: [trace('invoke', 'success'), trace('rag-audit', 'success', { safe_message: '2 attempts' }), trace('usage', 'success', { safe_message: '1 attempt' })] })
  assert.equal(recorded.state, 'recorded')
  assert.deepEqual(recorded.steps.map(step => step.detail), ['recorded (2 attempts)', 'recorded (1 attempt)'])
  const failed = erpAuditStatus({ ...response(), policy_decisions: [policy('blocked')],
    trace: [trace('rag-audit', 'success'), trace('usage', 'error', { error_code: 'ERP_UNAVAILABLE', safe_message: 'ERP_UNAVAILABLE; 3 attempts' })] })
  assert.equal(failed.state, 'not_recorded')
  assert.deepEqual(failed.steps.map(step => [step.action, step.ok]), [['rag-audit', true], ['usage', false]])
  assert.match(failed.steps[1].detail, /3 attempts/)
  const { readFileSync } = await import('node:fs')
  const panel = readFileSync(new URL('../src/modules/five-source-workbench/components/ReplayAuditPanel.vue', import.meta.url), 'utf8')
  assert.match(panel, /ERP diagnostics log/)
  assert.match(panel, /Replayable until/)
})

test('US3 throughput KPI cards format no-data windows and surface unit, window, source and timestamp provenance', async () => {
  const { readFileSync } = await import('node:fs')
  const { formatKpiValue, formatKpiTimestampUtc, hasKpiProvenanceMeta, isKpiNoData, isKpiUnavailable } = await import('../src/utils/kpiPresentation.ts')

  const emptyThroughput = {
    id: 'throughput',
    label: 'Throughput',
    value: 0,
    unit: 'units/hr',
    deltaValue: 0,
    deltaLabel: 'No data in selected time window',
    status: 'neutral',
    sourceMode: 'no_data',
    sourceLabel: 'No machine observations in window',
    windowLabel: '2026-12-01 00:00 – 2026-12-01 04:00 UTC (4h)',
    timestampUtc: null,
  }
  assert.equal(isKpiNoData(emptyThroughput), true)
  assert.equal(isKpiUnavailable(emptyThroughput), false)
  assert.equal(formatKpiValue(emptyThroughput), 'No data')
  assert.equal(hasKpiProvenanceMeta(emptyThroughput), true)

  const measuredThroughput = {
    id: 'throughput',
    label: 'Throughput',
    value: 180.4,
    unit: 'units/hr',
    deltaValue: 0,
    deltaLabel: 'Measured (MongoDB vcpps_states (produced_units))',
    status: 'neutral',
    sourceMode: 'measured',
    sourceLabel: 'MongoDB vcpps_states (produced_units)',
    windowLabel: '2026-12-02 20:00 – 2026-12-02 22:00 UTC (2h)',
    timestampUtc: '2026-12-02T21:55:00Z',
  }
  assert.equal(formatKpiValue(measuredThroughput), '180')
  assert.equal(formatKpiTimestampUtc(measuredThroughput.timestampUtc), '2026-12-02 21:55:00 UTC')

  const kpiSfc = readFileSync(new URL('../src/components/KPICards.vue', import.meta.url), 'utf8')
  assert.match(kpiSfc, /Source:<\/span>\s*\{\{\s*kpi\.sourceLabel\s*\}\}/)
  assert.match(kpiSfc, /Window:<\/span>\s*\{\{\s*kpi\.windowLabel\s*\}\}/)
  assert.match(kpiSfc, /As of:<\/span>\s*\{\{\s*formatKpiTimestampUtc\(kpi\.timestampUtc\)\s*\}\}/)
})

test('OrchestrationFlow distinguishes withheld refusals from released answers and U-03 JSON exports stay scoped', async () => {
  const { describeAnswerStage } = await import('../src/modules/five-source-workbench/utils/format.ts')
  const { buildExportPayload } = await import('../src/modules/five-source-workbench/utils/export.ts')

  assert.deepEqual(describeAnswerStage(null), {
    line: 'Await execution',
    state: 'idle',
    bannerLabel: 'IDLE',
    bannerTone: 'muted',
  })
  assert.deepEqual(describeAnswerStage({ answer: { outcome: 'answered' } }), {
    line: 'Answer available',
    state: 'done',
    bannerLabel: 'COMPLETED',
    bannerTone: 'positive',
  })
  assert.deepEqual(describeAnswerStage({ answer: { outcome: 'no_evidence' } }), {
    line: 'Answer withheld',
    state: 'partial',
    bannerLabel: 'ANSWER WITHHELD',
    bannerTone: 'warning',
  })
  assert.deepEqual(describeAnswerStage({ answer: { outcome: 'extractive' } }), {
    line: 'Source passages shown',
    state: 'partial',
    bannerLabel: 'EXTRACTIVE',
    bannerTone: 'warning',
  })

  const sampleResult = {
    correlation_id: 'corr-export-1',
    request_id: 'req-export-1',
    context: { tenant_id: 'tenant-a', vcpps_id: 'line-01' },
    availability: [],
    plan: { intent_class: 'manual_lookup', decisions: [] },
    trace: [{ trace_id: 't1', correlation_id: 'corr-export-1', source: 'A', action: 'resolve', status: 'ok', started_at: '2026-12-03T00:00:00Z' }],
    evidence: [],
    policy_decisions: [],
    gaps: [{ code: 'SOURCE_UNAVAILABLE', message: 'ERP disabled', required: true, severity: 'error' }],
    sufficiency: 'insufficient',
    answer: { outcome: 'no_evidence', text: 'An answer was withheld.' },
  }
  const evidenceExport = buildExportPayload(sampleResult, 'evidence')
  assert.equal(evidenceExport.correlation_id, 'corr-export-1')
  assert.equal(evidenceExport.gaps[0].code, 'SOURCE_UNAVAILABLE')
  assert.equal('trace' in evidenceExport, false)
})

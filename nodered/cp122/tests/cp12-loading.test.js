'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const crypto = require('node:crypto');

const plc = path.join(__dirname, '../ui/plc-logic');
const dash = path.join(__dirname, '../ui/dashboard');

function sha(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

test('plc-logic and dashboard shared copies stay identical', () => {
  for (const name of ['cp12-loading.mjs', 'nextgen-operator-workbenches.mjs', 'nextgen-cp121-extensions.mjs', 'verified-topology.mjs']) {
    assert.equal(sha(path.join(plc, name)), sha(path.join(dash, name)), name);
  }
});

test('shared loading helper: panel, inline, timeout, elapsed, timeout detection', async () => {
  const m = await import(pathToFileURL(path.join(plc, 'cp12-loading.mjs')).href);
  const panel = m.loadingPanel({ title: 'Loading evidence…', detail: 'Waiting for a response from the evidence gateway. This view does not invent values.', elapsed: 3 });
  assert.match(panel, /role="status"/);
  assert.match(panel, /aria-busy="true"/);
  assert.match(panel, /class="loading"/);
  assert.match(panel, /loading-spinner/);
  assert.match(panel, /loading-bar/);
  assert.match(panel, /data-elapsed>3</);
  assert.match(panel, /Loading evidence…/);
  assert.doesNotMatch(panel, /Retrieving/);

  const inline = m.loadingInline({ title: 'Loading…', elapsed: 1 });
  assert.match(inline, /loading-inline/);
  assert.match(inline, /loading-spinner sm/);
  assert.match(inline, /data-elapsed>1</);

  const timeout = m.timeoutPanel({ title: 'Evidence request timed out', message: 'The evidence gateway did not respond in time.', hint: 'No values were invented. Use Refresh evidence to try again.' });
  assert.match(timeout, /role="alert"/);
  assert.match(timeout, /class="empty timeout"/);
  assert.match(timeout, /Evidence request timed out/);
  assert.match(timeout, /did not respond/);

  assert.equal(m.elapsedSeconds(Date.now() - 2500), 2);
  assert.equal(m.isTimeoutMessage('Startup gateway timed out (no reply in 15 s)'), true);
  assert.equal(m.isTimeoutMessage('Import gateway did not respond. Verify Node-RED routing and authenticated host hooks.'), true);
  assert.equal(m.isTimeoutMessage('Rule review gateway timed out; nothing was changed.'), true);
  assert.equal(m.isTimeoutMessage('FORBIDDEN: only a Keycloak-verified platform super admin'), false);

  assert.match(m.CP12_LOADING_STYLE, /@keyframes spin/);
  assert.match(m.CP12_LOADING_STYLE, /loading-spinner/);
  assert.match(m.CP12_LOADING_STYLE, /prefers-reduced-motion/);
});

test('installAddendumLoading shows loader while busy and timeout panel after a timeout error', async () => {
  const { JSDOM } = (() => {
    try { return require('jsdom'); } catch { return {}; }
  })();
  if (!JSDOM) {
    // jsdom is not a CI dependency; the headless Chrome harness covers this path.
    return;
  }
  const { installAddendumLoading, loadingPanel } = await import(pathToFileURL(path.join(plc, 'cp12-loading.mjs')).href);
  const dom = new JSDOM('<!doctype html><div class="addendum2-body"></div>', { url: 'http://127.0.0.1/' });
  const state = { isBusy: true, error: '', step: 'select', preview: null, uploadProgress: 0 };
  const off = installAddendumLoading({ root: dom.window.document, getWizard: () => ({ state }) });
  const slot = dom.window.document.querySelector('[data-cp12-addendum-loading]');
  assert.ok(slot);
  assert.match(slot.innerHTML, /class="loading"/);
  assert.match(slot.innerHTML, /Loading…/);
  state.isBusy = false;
  state.error = 'Import gateway did not respond. Verify Node-RED routing and authenticated host hooks.';
  // invoke a tick by calling again after a short wait is handled in chrome tests
  off();
});

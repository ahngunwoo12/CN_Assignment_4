import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { LabEngine } from '../engine.mjs';
import { startServer } from '../server.mjs';

test('HTTP app serves its UI, validates changes, protects mutations and exports experiments', { timeout: 12000 }, async t => {
  const engine = new LabEngine({ config: { mode: 'model', running: false } });
  const app = await startServer({ port: 0, engine });
  t.after(() => app.close());
  const post = (route, value, extra = {}) => fetch(app.url + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: app.url, ...extra },
    body: JSON.stringify(value)
  });

  await t.test('static UI and state are available without opening protocol sockets in model mode', async () => {
    const ui = await fetch(app.url);
    assert.equal(ui.status, 200);
    assert.match(ui.headers.get('content-type'), /text\/html/);
    assert.match(await ui.text(), /Packet Lab/);
    assert.equal(ui.headers.get('cache-control'), 'no-store');
    assert.match(ui.headers.get('content-security-policy'), /default-src 'self'/);
    const health = await (await fetch(app.url + '/health')).json();
    assert.deepEqual(health, { ok: true, mode: 'model' });
    const state = await (await fetch(app.url + '/api/state')).json();
    assert.equal(state.connection.tcp, 'model');
    assert.equal(state.connection.udp, 'model');
    assert.equal(state.connection.tcpPort, null);
    assert.equal(state.connection.udpPort, null);
    assert.equal(state.running, false);
    const head = await fetch(app.url, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  });

  await t.test('same-origin settings and pointer input succeed', async () => {
    const response = await post('/api/config', { delayMs: 120, jitterMs: 40, lossPct: 15, auto: false });
    assert.equal(response.status, 200);
    const state = await response.json();
    assert.equal(state.config.delayMs, 120);
    assert.equal(state.config.lossPct, 15);
    const input = await post('/api/input', { x: .2, y: .8 });
    assert.equal(input.status, 200);
    assert.deepEqual(await input.json(), { x: .2, y: .8 });
  });

  await t.test('the browser translation module is served as JavaScript', async () => {
    const response = await fetch(app.url + '/i18n.js');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /(?:text|application)\/javascript/);
    const source = await response.text();
    assert.match(source, /export function initializeI18n/);
    assert.match(source, /export function setLanguage/);
    assert.doesNotMatch(source, /^\s*<!doctype/i);
  });

  await t.test('invalid config, malformed JSON and incorrect content type are rejected', async () => {
    for (const patch of [{ mode: 'raw' }, { lossPct: 101 }, { running: 'true' }, { unsupported: 1 }]) {
      const response = await post('/api/config', patch);
      assert.equal(response.status, 400);
      assert.equal(typeof (await response.json()).error, 'string');
    }
    const malformed = await fetch(app.url + '/api/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad'
    });
    assert.equal(malformed.status, 400);
    const wrongType = await fetch(app.url + '/api/config', { method: 'POST', body: '{}' });
    assert.equal(wrongType.status, 415);
    assert.equal(engine.snapshot().config.lossPct, 15);
  });

  await t.test('foreign origins and unrecognized Host values cannot mutate the app', async () => {
    const response = await post('/api/config', { lossPct: 99 }, { Origin: 'https://example.com' });
    assert.equal(response.status, 403);
    assert.equal(engine.snapshot().config.lossPct, 15);
    // Node's fetch normalizes Host; use the HTTP API to send the actual header.
    const forgedHostStatus = await new Promise((resolve, reject) => {
      const url = new URL(app.url);
      const request = http.get({
        hostname: url.hostname,
        port: url.port,
        path: '/api/state',
        headers: { Host: 'evil.example' }
      }, response => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      });
      request.on('error', reject);
    });
    assert.equal(forgedHostStatus, 403);
  });

  await t.test('reset creates a new epoch, CSV is explicit, and unknown routes return 404', async () => {
    const previousId = engine.runId;
    const reset = await post('/api/reset', {});
    assert.equal(reset.status, 200);
    assert.notEqual((await reset.json()).runId, previousId);
    const csv = await fetch(app.url + '/api/export.csv');
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.match(csv.headers.get('content-disposition'), /packet-lab-model\.csv/);
    assert.match(await csv.text(), /mode=model/);
    assert.equal((await fetch(app.url + '/does-not-exist')).status, 404);
  });
});

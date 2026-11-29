import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { LabEngine, validateConfig } from '../engine.mjs';
import { decodeFrame } from '../protocol.mjs';

const sample = (engine, seq, at = 1000) => ({ seq, at, x: seq / 100, y: .5, runId: engine.runId });

async function waitFor(predicate, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, 'condition was not met before the timeout');
    await delay(20);
  }
}

test('configuration rejects invalid values and accepts documented limits', () => {
  for (const invalid of [null, [], 'socket', { mode: 'internet' }, { unknown: true },
    { running: 1 }, { auto: 'yes' }, { delayMs: -1 }, { delayMs: 251 },
    { jitterMs: 151 }, { lossPct: 101 }, { lossPct: NaN }, { delayMs: Infinity }]) {
    assert.throws(() => validateConfig(invalid));
  }
  const limits = { mode: 'model', running: false, auto: true, delayMs: 250, jitterMs: 150, lossPct: 100 };
  assert.deepEqual(validateConfig(limits), limits);
});

test('manual positions are clamped and invalid updates do not change configuration', async t => {
  const engine = new LabEngine({ config: { mode: 'model', running: false } });
  t.after(() => engine.close());
  assert.deepEqual(engine.input({ x: -2, y: 4 }), { x: .05, y: .95 });
  assert.throws(() => engine.input({ x: NaN, y: .5 }), TypeError);
  await assert.rejects(engine.configure({ lossPct: -10 }));
  assert.equal(engine.snapshot().config.lossPct, 0);
});

test('TCP backpressure keeps the unsent frames in FIFO order without resending accepted data', async t => {
  const engine = new LabEngine({ config: { running: false } });
  t.after(() => { engine.tcpClient = null; return engine.close(); });
  const written = [];
  engine.tcpClient = {
    destroyed: false,
    write(frame) { written.push(decodeFrame(frame).seq); return written.length !== 1; }
  };
  engine.tcpQueue = [sample(engine, 1), sample(engine, 2), sample(engine, 3)];
  engine._flushTcp();
  assert.deepEqual(written, [1]);
  assert.equal(engine.tcp.sent, 1);
  assert.deepEqual(engine.tcpQueue.map(value => value.seq), [2, 3]);
  engine._flushTcp();
  assert.deepEqual(written, [1]);
  // The actual socket's drain callback clears this same backpressure flag.
  engine.tcpBlocked = false;
  engine._flushTcp();
  assert.deepEqual(written, [1, 2, 3]);
  assert.equal(engine.tcp.sent, 3);
  assert.equal(engine.tcpQueue.length, 0);
});

function runVirtualExperiment(seed) {
  const engine = new LabEngine({ seed, config: { mode: 'model', running: false, delayMs: 80, jitterMs: 75, lossPct: 35 } });
  const received = { tcp: [], udp: [] };
  const receive = engine._receive.bind(engine);
  engine._receive = (protocol, value, at, bytes) => {
    received[protocol].push(value.seq);
    receive(protocol, value, at, bytes);
  };
  // A virtual clock makes loss/recovery tests deterministic and avoids long sleeps.
  for (let seq = 1; seq <= 80; seq++) engine._sendModel(sample(engine, seq), 1000);
  for (let now = 1000; now <= 10000; now += 10) engine._deliverModel(now);
  const state = engine.snapshot();
  return { engine, state, received };
}

test('the educational model is seeded, recovers ordered TCP and leaves UDP loss unrecovered', async t => {
  const first = runVirtualExperiment(77);
  const second = runVirtualExperiment(77);
  t.after(async () => { await first.engine.close(); await second.engine.close(); });
  assert.deepEqual(first.received, second.received);
  assert.deepEqual(first.received.tcp, Array.from({ length: 80 }, (_, index) => index + 1));
  assert.ok(first.state.tcp.retransmissions > 0);
  assert.equal(first.state.tcp.missing, 0);
  assert.ok(first.state.udp.missing > 0 && first.state.udp.missing < 80);
  assert.equal(first.state.udp.received + first.state.udp.missing, 80);
  assert.ok(first.state.udp.staleIgnored > 0);
  assert.equal(first.state.connection.tcpPort, null);
  assert.equal(first.state.connection.udpPort, null);
  assert.match(first.state.measurement, /Educational model/);
});

test('100% modeled loss withholds TCP until recovery and never retransmits UDP', async t => {
  const engine = new LabEngine({ config: { mode: 'model', running: false, delayMs: 0, lossPct: 100 } });
  t.after(() => engine.close());
  for (let seq = 1; seq <= 4; seq++) engine._sendModel(sample(engine, seq), 1000);
  engine._deliverModel(1000);
  assert.equal(engine.snapshot().tcp.received, 0);
  assert.equal(engine.snapshot().tcp.retransmissions, 4);
  assert.equal(engine.snapshot().udp.missing, 4);
  await engine.configure({ lossPct: 0 });
  engine._deliverModel(2000);
  assert.equal(engine.snapshot().tcp.received, 4);
  assert.equal(engine.snapshot().tcp.seq, 4);
  assert.equal(engine.snapshot().udp.received, 0);
  assert.equal(engine.snapshot().udp.retransmissions, 0);
});

test('reset removes model pending packets and ignores messages from the previous run', async t => {
  const engine = new LabEngine({ config: { mode: 'model', running: false, delayMs: 250 } });
  t.after(() => engine.close());
  const old = sample(engine, 1);
  engine._sendModel(old, 1000);
  const previousId = engine.runId;
  await engine.reset();
  assert.notEqual(engine.runId, previousId);
  engine._deliverModel(5000);
  engine._receive('tcp', old, 5000);
  engine._receive('udp', old, 5000);
  const state = engine.snapshot();
  assert.equal(state.tcp.received, 0);
  assert.equal(state.udp.received, 0);
  assert.equal(state.seq, 0);
  assert.equal(engine.modelTcpPending.length, 0);
  assert.equal(engine.modelUdpPending.length, 0);
});

test('CSV labels the experiment mode and explains the queue-inclusive age metric', async t => {
  const engine = new LabEngine({ config: { mode: 'model', running: false } });
  t.after(() => engine.close());
  engine._tick();
  const csv = engine.exportCsv();
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /mode=model/);
  assert.match(csv, /not network RTT/);
  assert.match(csv, /elapsed_ms,mode,delay_ms,jitter_ms,loss_pct,tcp_state_age_ms,udp_state_age_ms/);
  assert.ok(csv.split('\r\n').length > 6);
});

test('actual localhost TCP and UDP deliver a clean baseline and close their workers', { timeout: 12000 }, async t => {
  const engine = new LabEngine({ config: { mode: 'socket', running: true, delayMs: 0 } });
  t.after(() => engine.close());
  await engine.start();
  await waitFor(() => engine.snapshot().tcp.received >= 6 && engine.snapshot().udp.received >= 6);
  await engine.configure({ running: false });
  await waitFor(() => {
    const state = engine.snapshot();
    return state.tcp.received === state.seq && state.udp.received === state.seq;
  });
  const state = engine.snapshot();
  assert.equal(state.mode, 'socket');
  assert.ok(state.connection.tcpPort > 0);
  assert.ok(state.connection.udpPort > 0);
  assert.ok(state.connection.recvBufferBytes > 0);
  assert.equal(state.tcp.missing, 0);
  assert.equal(state.udp.missing, 0);
  assert.equal(state.tcp.sendErrors, 0);
  assert.equal(state.udp.sendErrors, 0);
  assert.equal(state.tcp.retransmissions, null);
  await engine.close();
  assert.equal(engine.workers.length, 0);
  assert.equal(engine.timer, null);
  assert.equal(engine.snapshot().connection.tcp, 'closed');
});

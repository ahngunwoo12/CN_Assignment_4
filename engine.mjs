import net from 'node:net';
import dgram from 'node:dgram';
import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { FRAME_BYTES, SAMPLE_HZ, encodeFrame, seededRandom } from './protocol.mjs';

const MAX_QUEUE = 4096;
const DEFAULT_CONFIG = Object.freeze({
  mode: 'socket', running: true, auto: true, delayMs: 0, jitterMs: 0, lossPct: 0
});

function emptyStats() {
  return {
    x: .5, y: .5, seq: 0, sent: 0, received: 0, missing: 0,
    bytesSent: 0, bytesReceived: 0, sendErrors: 0, staleIgnored: 0,
    retransmissions: null, sampleAt: null, receivedAt: null
  };
}

export function validateConfig(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('Settings must be a JSON object.');
  const allowed = new Set(Object.keys(DEFAULT_CONFIG));
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.has(key)) throw new TypeError(`Unknown setting: ${key}`);
    if (key === 'mode' && !['socket', 'model'].includes(value)) throw new TypeError('Invalid experiment mode.');
    if (['running', 'auto'].includes(key) && typeof value !== 'boolean') throw new TypeError(`${key} must be a boolean.`);
    const limits = { delayMs: 250, jitterMs: 150, lossPct: 100 };
    if (key in limits && (!Number.isFinite(value) || value < 0 || value > limits[key])) {
      throw new RangeError(`${key} must be between 0 and ${limits[key]}.`);
    }
  }
  return patch;
}

export class LabEngine {
  constructor(options = {}) {
    this.config = { ...DEFAULT_CONFIG, ...validateConfig(options.config ?? {}) };
    this.seed = options.seed ?? 20261124;
    this.workers = [];
    this.closed = false;
    this.resetting = false;
    this.eventId = 0;
    this._clearRun();
  }

  _clearRun() {
    this.runId = randomUUID();
    this.startedAt = Date.now();
    this.seq = 0;
    this.target = { x: .5, y: .5, seq: 0, at: Date.now() };
    this.manualTarget = { x: .5, y: .5 };
    this.tcp = emptyStats();
    this.udp = emptyStats();
    this.connection = { tcp: 'closed', udp: 'closed', tcpPort: null, udpPort: null, recvBufferBytes: null };
    this.tcpQueue = [];
    this.tcpBlocked = false;
    this.modelTcpPending = [];
    this.modelTcpComplete = new Map();
    this.modelUdpPending = [];
    this.expectedTcpSeq = 1;
    this.random = seededRandom(this.seed);
    this.events = [];
    this.history = [];
    this.lastHistoryAt = 0;
    if (this.config.mode === 'model') {
      this.tcp.retransmissions = 0;
      this.udp.retransmissions = 0;
      this.connection.tcp = 'model';
      this.connection.udp = 'model';
    }
  }

  async start() {
    if (this.timer) return;
    if (this.config.mode === 'socket') await this._openSockets();
    this._event('SYSTEM', 'info', this.config.mode === 'socket'
      ? 'Actual local TCP/UDP sockets connected.' : 'Educational network model started.',
      null, this.config.mode === 'socket' ? 'system.connected' : 'system.startedModel');
    this.timer = setInterval(() => this._tick(), 1000 / SAMPLE_HZ);
  }

  async _openSockets() {
    const runId = this.runId;
    this.sharedControls = new SharedArrayBuffer(8);
    this.controls = new Int32Array(this.sharedControls);
    Atomics.store(this.controls, 0, Math.round(this.config.delayMs));
    this.connection.tcp = 'connecting';
    this.connection.udp = 'connecting';
    const ready = protocol => new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./receiver.mjs', import.meta.url), {
        workerData: { protocol, controls: this.sharedControls }
      });
      this.workers.push(worker);
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error(`${protocol} receiver startup timed out.`)); }
      }, 8000);
      worker.on('message', message => {
        if (this.runId !== runId || this.closed) return;
        if (message.type === 'ready') {
          clearTimeout(timeout);
          settled = true;
          resolve(message);
        } else if (message.type === 'receive') {
          this._receive(protocol, message.sample, message.receivedAt, message.bytes);
        } else if (message.type === 'error') {
          if (!settled) { clearTimeout(timeout); settled = true; reject(new Error(message.message)); }
          this._event(protocol.toUpperCase(), 'error', message.message);
        }
      });
      worker.on('error', error => {
        clearTimeout(timeout);
        if (!settled) { settled = true; reject(error); }
        if (this.runId === runId) this._event(protocol.toUpperCase(), 'error', error.message);
      });
      worker.on('exit', () => {
        clearTimeout(timeout);
        if (!settled) { settled = true; reject(new Error(`${protocol} receiver exited.`)); }
        if (this.runId === runId && !this.resetting) this.connection[protocol] = 'closed';
      });
    });
    try {
      const [tcpReady, udpReady] = await Promise.all([ready('tcp'), ready('udp')]);
      if (runId !== this.runId || this.closed) return;
      this.connection.tcpPort = tcpReady.port;
      this.connection.udpPort = udpReady.port;
      this.connection.recvBufferBytes = udpReady.recvBufferBytes;
      this.tcpClient = net.createConnection({ host: '127.0.0.1', port: tcpReady.port });
      this.tcpClient.setNoDelay(true);
      this.tcpClient.on('error', error => {
        if (this.runId !== runId) return;
        this.connection.tcp = 'closed';
        this._event('TCP', 'error', error.message);
      });
      this.tcpClient.on('close', () => { if (this.runId === runId) this.connection.tcp = 'closed'; });
      this.tcpClient.on('drain', () => {
        if (this.runId !== runId) return;
        this.tcpBlocked = false;
        this._flushTcp();
      });
      await new Promise((resolve, reject) => {
        this.tcpClient.once('connect', resolve);
        this.tcpClient.once('error', reject);
      });
      this.connection.tcp = 'connected';
      this.udpClient = dgram.createSocket('udp4');
      this.udpClient.on('error', error => {
        if (this.runId !== runId) return;
        this.udp.sendErrors++;
        this._event('UDP', 'error', error.message);
      });
      await new Promise((resolve, reject) => {
        this.udpClient.once('error', reject);
        this.udpClient.bind(0, '127.0.0.1', resolve);
      });
      this.connection.udp = 'ready';
    } catch (error) {
      await this._stopSockets();
      throw error;
    }
  }

  async _stopSockets() {
    if (this.controls) {
      Atomics.store(this.controls, 1, 1);
      Atomics.notify(this.controls, 1);
    }
    this.tcpClient?.destroy();
    if (this.udpClient) {
      try { this.udpClient.close(); } catch { /* Already closed. */ }
    }
    this.tcpClient = null;
    this.udpClient = null;
    await Promise.all(this.workers.map(worker => worker.terminate()));
    this.workers = [];
    this.connection.tcp = 'closed';
    this.connection.udp = 'closed';
  }

  async reset() {
    this.resetting = true;
    try {
      await this._stopSockets();
      this._clearRun();
      if (this.config.mode === 'socket') await this._openSockets();
      this._event('SYSTEM', 'info', 'New experiment started. Statistics and queues cleared.', null, 'system.reset');
    } finally { this.resetting = false; }
    return this.snapshot();
  }

  async configure(patch) {
    validateConfig(patch);
    const modeChanged = patch.mode !== undefined && patch.mode !== this.config.mode;
    if (this.config.auto && patch.auto === false) {
      this.manualTarget = { x: this.target.x, y: this.target.y };
    }
    this.config = { ...this.config, ...patch };
    if (this.controls) Atomics.store(this.controls, 0, Math.round(this.config.delayMs));
    if (modeChanged) return this.reset();
    if ('delayMs' in patch || 'lossPct' in patch || 'jitterMs' in patch) {
      this._event('SYSTEM', 'info', this.config.mode === 'socket'
        ? `Actual receiver interval: ${this.config.delayMs} ms`
        : `Model: delay ${this.config.delayMs} ms / jitter ±${this.config.jitterMs} ms / loss ${this.config.lossPct}%`,
        null, this.config.mode === 'socket' ? 'system.delay' : 'system.modelConfig',
        { delayMs: this.config.delayMs, jitterMs: this.config.jitterMs, lossPct: this.config.lossPct });
    }
    return this.snapshot();
  }

  input(position) {
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new TypeError('Valid finite x and y coordinates are required.');
    this.manualTarget = { x: Math.max(.05, Math.min(.95, position.x)), y: Math.max(.05, Math.min(.95, position.y)) };
    return this.manualTarget;
  }

  _event(protocol, type, text, seq = null, code = 'packet.error', params = {}) {
    if (code === 'packet.error' && !params.message) params = { ...params, message: text };
    this.events.unshift({ id: ++this.eventId, time: Date.now(), protocol, type, text, seq, code, params });
    if (this.events.length > 80) this.events.length = 80;
  }

  _tick() {
    if (this.closed || this.resetting) return;
    const now = Date.now();
    if (this.config.running) {
      const queueSize = this.config.mode === 'socket' ? this.tcpQueue.length : this.modelTcpPending.length + this.modelTcpComplete.size;
      if (queueSize >= MAX_QUEUE) {
        this.config.running = false;
        this._event('SYSTEM', 'info', 'Sending paused to protect the queue. Wait for receiving or reset.', null, 'system.queuePaused');
      } else {
        const t = this.seq / SAMPLE_HZ;
        const position = this.config.auto
          ? { x: .5 + .34 * Math.cos(t * .95), y: .5 + .30 * Math.sin(t * 1.9) }
          : this.manualTarget;
        const sample = { ...position, seq: ++this.seq, at: now, runId: this.runId };
        this.target = { ...sample };
        if (this.config.mode === 'socket') this._sendSocket(sample);
        else this._sendModel(sample, now);
      }
    }
    if (this.config.mode === 'model') this._deliverModel(now);
    if (now - this.lastHistoryAt >= 100) {
      this.lastHistoryAt = now;
      this.history.push({
        t: now - this.startedAt,
        mode: this.config.mode, delayMs: this.config.delayMs,
        jitterMs: this.config.jitterMs, lossPct: this.config.lossPct,
        tcpAge: this.tcp.sampleAt === null ? null : Math.max(0, now - this.tcp.sampleAt),
        udpAge: this.udp.sampleAt === null ? null : Math.max(0, now - this.udp.sampleAt),
        udpMissing: this.udp.missing, tcpReceived: this.tcp.received, udpReceived: this.udp.received
      });
      if (this.history.length > 600) this.history.shift();
    }
  }

  _sendSocket(sample) {
    if (this.connection.tcp !== 'connected' || this.connection.udp !== 'ready') {
      this.config.running = false;
      this._event('SYSTEM', 'error', 'Sending stopped because a transport disconnected. Reset the experiment.', null, 'system.disconnected');
      return;
    }
    this.tcpQueue.push(sample);
    this._flushTcp();
    const frame = encodeFrame(sample);
    const runId = this.runId;
    this.udpClient.send(frame, this.connection.udpPort, '127.0.0.1', error => {
      if (this.runId !== runId || this.closed) return;
      if (error) { this.udp.sendErrors++; this._event('UDP', 'error', `Send error: ${error.message}`); }
      else { this.udp.sent++; this.udp.bytesSent += FRAME_BYTES; }
    });
  }

  _flushTcp() {
    while (!this.tcpBlocked && this.tcpQueue.length && this.tcpClient && !this.tcpClient.destroyed) {
      const sample = this.tcpQueue.shift();
      try {
        const accepted = this.tcpClient.write(encodeFrame(sample));
        this.tcp.sent++;
        this.tcp.bytesSent += FRAME_BYTES;
        if (!accepted) this.tcpBlocked = true;
      } catch (error) { this.tcp.sendErrors++; this._event('TCP', 'error', error.message); break; }
    }
  }

  _receive(protocol, sample, receivedAt, bytes = FRAME_BYTES) {
    if (sample.runId !== this.runId || this.closed) return;
    const stats = this[protocol];
    stats.received++;
    stats.bytesReceived += bytes;
    if (this.config.mode === 'socket' && sample.seq > stats.seq) {
      const gap = sample.seq - stats.seq - 1;
      if (gap > 0) {
        stats.missing += gap;
        this._event(protocol.toUpperCase(), 'gap', `${gap} sequence gap(s) observed at #${sample.seq}`, sample.seq, 'packet.gap', { gap });
      }
    }
    if (sample.seq > stats.seq) {
      stats.x = sample.x; stats.y = sample.y; stats.seq = sample.seq;
      stats.sampleAt = sample.at; stats.receivedAt = receivedAt;
    } else { stats.staleIgnored++; }
    if (sample.seq === 1 || sample.seq % 15 === 0) {
      this._event(protocol.toUpperCase(), 'receive', `#${sample.seq} received / delivery ${Math.max(0, receivedAt - sample.at)} ms`, sample.seq, 'packet.receive', { deliveryMs: Math.max(0, receivedAt - sample.at) });
    }
  }

  _modelDelay() {
    return Math.max(0, this.config.delayMs + (this.random() * 2 - 1) * this.config.jitterMs);
  }

  _sendModel(sample, now) {
    this.tcp.sent++; this.udp.sent++;
    this.tcp.bytesSent += FRAME_BYTES; this.udp.bytesSent += FRAME_BYTES;
    this.modelTcpPending.push({ sample, due: now + this._modelDelay(), attempts: 0 });
    if (this.random() * 100 < this.config.lossPct) {
      this.udp.missing++;
      if (this.udp.missing === 1 || this.udp.missing % 5 === 0) this._event('UDP', 'gap', `Model dropped #${sample.seq} / no retry`, sample.seq, 'packet.modelDrop');
    } else {
      this.modelUdpPending.push({ sample, due: now + this._modelDelay() });
    }
  }

  _deliverModel(now) {
    const pendingUdp = [];
    // Sorting permits jitter to change arrival order. The UDP app displays
    // only the newest sequence; receiving an old packet does not move it back.
    this.modelUdpPending.sort((a, b) => a.due - b.due);
    for (const packet of this.modelUdpPending) {
      if (packet.due <= now) this._receive('udp', packet.sample, now);
      else pendingUdp.push(packet);
    }
    this.modelUdpPending = pendingUdp;
    const pendingTcp = [];
    for (const packet of this.modelTcpPending) {
      if (packet.due > now) { pendingTcp.push(packet); continue; }
      if (this.random() * 100 < this.config.lossPct) {
        this.tcp.retransmissions++;
        packet.attempts++;
        packet.due = now + Math.max(100, this.config.delayMs * 2) + this._modelDelay();
        pendingTcp.push(packet);
        if (this.tcp.retransmissions === 1 || this.tcp.retransmissions % 10 === 0) {
          this._event('TCP', 'retransmit', `Model waiting to retry #${packet.sample.seq}`, packet.sample.seq, 'packet.retry');
        }
      } else { this.modelTcpComplete.set(packet.sample.seq, packet.sample); }
    }
    this.modelTcpPending = pendingTcp;
    while (this.modelTcpComplete.has(this.expectedTcpSeq)) {
      const sample = this.modelTcpComplete.get(this.expectedTcpSeq);
      this.modelTcpComplete.delete(this.expectedTcpSeq++);
      this._receive('tcp', sample, now);
    }
  }

  snapshot() {
    const now = Date.now();
    const stats = protocol => {
      const value = this[protocol];
      return {
        ...value,
        ageMs: value.sampleAt === null ? null : Math.max(0, now - value.sampleAt),
        deliveryMs: value.sampleAt === null ? null : Math.max(0, value.receivedAt - value.sampleAt),
        deliveryPct: value.sent ? Math.min(100, value.received / value.sent * 100) : 0,
        queue: protocol === 'tcp' ? Math.max(0, this.seq - value.received) : 0,
        senderQueue: protocol === 'tcp' ? this.tcpQueue.length : 0
      };
    };
    return {
      version: 1, runId: this.runId, mode: this.config.mode,
      running: this.config.running, auto: this.config.auto,
      seq: this.seq, uptimeMs: now - this.startedAt,
      config: { ...this.config }, target: { ...this.target },
      connection: { ...this.connection },
      tcp: stats('tcp'), udp: stats('udp'),
      events: this.events.slice(0, 40), history: this.history.slice(),
      frameBytes: FRAME_BYTES, sampleHz: SAMPLE_HZ,
      measurement: this.config.mode === 'socket'
        ? 'Actual loopback sockets. Delay controls the receiving application interval. UDP gaps are observed sequence gaps. TCP packet retransmissions are not measured.'
        : 'Educational model. Simplified delay, loss, retries and ordered delivery; not an implementation of real OS TCP congestion control.'
    };
  }

  exportCsv() {
    const state = this.snapshot();
    const lines = [
      '# Packet Lab experiment',
      `# mode=${state.mode},run_id=${state.runId}`,
      `# delay_ms=${this.config.delayMs},jitter_ms=${this.config.jitterMs},loss_pct=${this.config.lossPct}`,
      '# age_ms is state age including application queues, not network RTT',
      'elapsed_ms,mode,delay_ms,jitter_ms,loss_pct,tcp_state_age_ms,udp_state_age_ms,udp_missing,tcp_received,udp_received'
    ];
    for (const row of this.history) lines.push([row.t, row.mode, row.delayMs, row.jitterMs, row.lossPct, row.tcpAge ?? '', row.udpAge ?? '', row.udpMissing, row.tcpReceived, row.udpReceived].join(','));
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  async close() {
    this.closed = true;
    clearInterval(this.timer);
    this.timer = null;
    await this._stopSockets();
  }
}

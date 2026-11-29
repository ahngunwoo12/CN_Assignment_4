import { initializeI18n, t, getLanguage, setLanguage, hasTranslation, formatNumber } from './i18n.js';

initializeI18n();
const $ = (id) => document.getElementById(id);
const fmt = (value) => formatNumber(value);
const colors = { source: '#b5acff', tcp: '#69edbd', udp: '#ffae73' };
const canvasViews = ['source', 'tcp', 'udp'].map((key) => ({ key, canvas: $(`${key}Canvas`), trail: [], seq: -1 }));
let state = null;
let online = false;
let connectionAttempted = false;
let lastRun = null;
let lastEventSignature = '';
let posting = false;
let configQueue = Promise.resolve();
let toastTimer;
let activeToast = null;
let inputTimer;
let pointerActive = false;
let manualTarget = { x: 0.5, y: 0.5 };
let sliderEditing = false;
const pressedKeys = new Set();
const presets = {
  normal: { mode: 'socket', delayMs: 0, jitterMs: 0, lossPct: 0 },
  bottleneck: { mode: 'socket', delayMs: 120, jitterMs: 0, lossPct: 0 },
  loss: { mode: 'model', delayMs: 80, jitterMs: 40, lossPct: 15 },
};

function toast(key, params = {}) {
  activeToast = { key, params };
  $('toast').textContent = t(key, params);
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3200);
}

function toastError(error) {
  if (error.name === 'AbortError') toast('error.timeout');
  else toast(error.translationKey || 'error.detail', error.translationParams || { message: error.message });
}

async function request(path, body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', signal: controller.signal });
    if (!response.ok) {
      let detail = '';
      try { detail = (await response.json()).error || ''; } catch {}
      const error = new Error(detail || t('error.http', { status: response.status }));
      error.translationKey = detail ? 'error.detail' : 'error.http';
      error.translationParams = detail ? { message: detail } : { status: response.status };
      throw error;
    }
    return await response.json();
  } finally { clearTimeout(timeout); }
}

function setConnection(connected) {
  connectionAttempted = true;
  online = connected;
  $('connectionBadge').classList.toggle('connected', connected);
  $('connectionBadge').classList.toggle('offline', !connected);
  document.body.classList.toggle('offline-overlay', !connected);
  $('connectionText').textContent = t(connected ? (state?.mode === 'model' ? 'status.modelConnected' : 'status.localConnected') : 'status.offline');
  $('playButton').disabled = !connected || posting;
  if (!connected) {
    $('modeTag').textContent = t('status.disconnected');
    $('tcpConnection').textContent = t('status.disconnected');
    $('udpConnection').textContent = t('status.disconnected');
  }
}

function applyState(next) {
  if (!next || !next.config || !next.target || !next.tcp || !next.udp) return;
  const changedRun = lastRun !== next.runId;
  if (changedRun) {
    for (const view of canvasViews) { view.trail.length = 0; view.seq = -1; }
    lastEventSignature = '';
    lastRun = next.runId;
  }
  state = next;
  setConnection(true);
  const model = next.mode === 'model';
  const cfg = next.config;
  $('modeTag').textContent = t(model ? 'status.modelMode' : 'status.realMode');
  $('modeTag').classList.toggle('model', model);
  $('playIcon').textContent = next.running ? 'Ⅱ' : '▶';
  $('playText').textContent = t(next.running ? 'control.pause' : 'control.resume');
  $('playButton').setAttribute('aria-label', t(next.running ? 'control.pauseAria' : 'control.resumeAria'));
  const elapsed = Number.isFinite(next.uptimeMs) ? Math.max(0, Math.floor(next.uptimeMs / 1000)) : null;
  $('elapsedTime').textContent = elapsed === null ? '—' : `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;
  $('elapsedTime').setAttribute('aria-label', t('status.elapsed', { minutes: elapsed === null ? '—' : fmt(Math.floor(elapsed / 60)), seconds: elapsed === null ? '—' : fmt(elapsed % 60) }));
  $('sourceSequence').textContent = sequence(next.target.seq ?? next.seq);
  $('inputMode').textContent = t(next.auto ? 'stage.auto' : 'stage.manual');
  $('inputHint').classList.toggle('hidden', next.auto);
  $('autoToggle').checked = !!next.auto;
  $('delayLabel').textContent = t(model ? 'control.oneWayDelay' : 'control.receiverInterval');
  $('modeDescription').textContent = t(model ? 'control.modelDescription' : 'control.socketDescription');
  $('controlFootnote').textContent = t(model ? 'control.modelFootnote' : 'control.socketFootnote');
  for (const id of ['jitterSlider', 'lossSlider']) $(id).disabled = !model;
  $('jitterControl').classList.toggle('disabled', !model);
  $('lossControl').classList.toggle('disabled', !model);
  if (!sliderEditing) {
    $('delaySlider').value = cfg.delayMs;
    $('jitterSlider').value = cfg.jitterMs;
    $('lossSlider').value = cfg.lossPct;
    updateSliderLabels();
  }
  for (const button of document.querySelectorAll('[data-mode]')) {
    const selected = button.dataset.mode === next.mode;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  for (const button of document.querySelectorAll('[data-preset]')) {
    const preset = presets[button.dataset.preset];
    const active = Object.entries(preset).every(([key, value]) => cfg[key] === value);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  for (const protocol of ['tcp', 'udp']) {
    const data = next[protocol];
    $(`${protocol}Sequence`).textContent = sequence(data.seq);
    $(`${protocol}Waiting`).classList.toggle('hidden', data.received > 0);
    $(`${protocol}Age`).textContent = data.received > 0 && Number.isFinite(data.ageMs) ? fmt(Math.round(data.ageMs)) : '—';
    $(`${protocol}Received`).textContent = `${fmt(data.received)} / ${fmt(data.sent)}`;
    $(`${protocol}Missing`).textContent = fmt(data.missing);
  }
  $('tcpQueue').textContent = fmt(next.tcp.queue);
  $('udpBytes').textContent = formatBytes(next.udp.bytesReceived);
  $('tcpMissingLabel').textContent = t('metric.sequenceGaps');
  $('udpMissingLabel').textContent = t(model ? 'metric.modelLoss' : 'metric.sequenceGaps');
  $('tcpConnection').textContent = t(model ? 'status.modelShort' : next.connection?.tcp === 'connected' ? 'status.socketLive' : ['closed', 'disconnected'].includes(next.connection?.tcp) ? 'status.disconnected' : 'status.connecting');
  $('udpConnection').textContent = t(model ? 'status.modelShort' : next.connection?.udp === 'ready' ? 'status.socketLive' : ['closed', 'disconnected'].includes(next.connection?.udp) ? 'status.disconnected' : 'status.connecting');
  $('socketDetails').textContent = model ? t('footer.model') : t('footer.socket', { tcpPort: next.connection?.tcpPort ?? '—', udpPort: next.connection?.udpPort ?? '—', bufferBytes: fmt(next.connection?.recvBufferBytes) });
  manualTarget = { x: next.target.x, y: next.target.y };
  const signature = `${getLanguage()}:${next.runId}:${next.events?.[0]?.id}:${next.events?.length}`;
  if (signature !== lastEventSignature) { renderEvents(next.events || []); lastEventSignature = signature; }
  updateInsight(next);
}

function sequence(value) { return Number.isFinite(value) ? `#${String(Math.max(0, value)).padStart(5, '0')}` : '#—'; }
function formatBytes(value) { return !Number.isFinite(value) ? '—' : value >= 1048576 ? `${formatNumber(value / 1048576, 1)} MiB` : `${fmt(Math.round(value / 1024))} KiB`; }

function eventText(event) {
  const params = Object.fromEntries(Object.entries(event.params || {}).map(([key, value]) => [key, typeof value === 'number' ? formatNumber(value, 1) : value]));
  if (event.code && hasTranslation(event.code)) return t(event.code, params);
  // Old or unknown log entries still get a localized summary rather than leaking old UI copy.
  const fallback = { receive: 'event.receiveUnknown', gap: 'event.gapUnknown', retransmit: 'packet.retry', drop: 'packet.modelDrop', error: 'packet.error' };
  return t(fallback[event.type] || 'event.info', { ...params, message: params.message || event.text || 'Unknown error' });
}

function renderEvents(events) {
  $('eventCount').textContent = t('event.count', { count: fmt(events.length) });
  const list = $('eventList');
  list.replaceChildren();
  const visible = events.slice(0, 12);
  if (!visible.length) { const empty = document.createElement('p'); empty.className = 'empty-log'; empty.textContent = t('event.empty'); list.append(empty); return; }
  for (const event of visible) {
    const row = document.createElement('div');
    row.className = `event-row ${['gap', 'retransmit'].includes(event.type) ? event.type : ''}`;
    const tag = document.createElement('span');
    tag.className = `event-protocol ${event.protocol === 'TCP' ? 'tcp' : event.protocol === 'UDP' ? 'udp' : ''}`;
    tag.textContent = event.protocol === 'SYSTEM' ? t('event.system') : event.protocol;
    const copy = document.createElement('span'); copy.className = 'event-copy';
    if (Number.isFinite(event.seq) && event.seq > 0) { const number = document.createElement('span'); number.className = 'event-seq'; number.textContent = sequence(event.seq); copy.append(number); }
    let text = eventText(event);
    if (Number.isFinite(event.seq) && event.seq > 0) {
      const prefix = text.match(/^#(\d+)\s*/);
      if (prefix && Number(prefix[1]) === event.seq) text = text.slice(prefix[0].length);
    }
    copy.append(document.createTextNode(text));
    row.append(tag, copy); list.append(row);
  }
}

function updateInsight(next) {
  if (next.mode === 'model') {
    $('insightTitle').textContent = t('insight.modelTitle');
    $('insightText').textContent = t('insight.modelText');
  } else if (next.config.delayMs > 0) {
    $('insightTitle').textContent = t('insight.bottleneckTitle');
    $('insightText').textContent = t('insight.bottleneckText');
  } else {
    $('insightTitle').textContent = t('insight.healthyTitle');
    $('insightText').textContent = t('insight.healthyText');
  }
}

async function poll() {
  try { applyState(await request('/api/state')); }
  catch { setConnection(false); }
  setTimeout(poll, online ? 100 : 1200);
}

function setBusy(busy) { posting = busy; $('playButton').disabled = busy || !online; $('resetButton').disabled = busy; }
function updateConfig(changes, reset = false) {
  configQueue = configQueue.catch(() => {}).then(async () => {
    setBusy(true);
    try {
      applyState(await request('/api/config', changes));
      if (reset) applyState(await request('/api/reset', {}));
    } catch (error) { toastError(error); }
    finally { setBusy(false); }
  });
  return configQueue;
}

$('playButton').addEventListener('click', () => { if (state) updateConfig({ running: !state.running }); });
$('resetButton').addEventListener('click', () => {
  configQueue = configQueue.catch(() => {}).then(async () => {
    setBusy(true);
    try { applyState(await request('/api/reset', {})); toast('toast.reset'); }
    catch (error) { toastError(error); }
    finally { setBusy(false); }
  });
});
for (const button of document.querySelectorAll('[data-preset]')) button.addEventListener('click', () => updateConfig({ ...presets[button.dataset.preset], running: true }, true));
for (const button of document.querySelectorAll('[data-mode]')) button.addEventListener('click', () => { if (state?.mode !== button.dataset.mode) updateConfig({ mode: button.dataset.mode }); });
$('autoToggle').addEventListener('change', (event) => updateConfig({ auto: event.target.checked }));
$('exportButton').addEventListener('click', () => {
  if (!online) { toast('error.offline'); return; }
  const anchor = document.createElement('a'); anchor.href = '/api/export.csv'; anchor.download = 'packet-lab-results.csv'; document.body.append(anchor); anchor.click(); anchor.remove();
});

function updateSliderLabels() {
  for (const [slider, output, unit] of [['delaySlider', 'delayValue', 'ms'], ['jitterSlider', 'jitterValue', 'ms'], ['lossSlider', 'lossValue', '%']]) {
    const node = $(slider);
    $(output).replaceChildren(document.createTextNode(`${node.value} `));
    const suffix = document.createElement('span'); suffix.textContent = unit; $(output).append(suffix);
    node.style.setProperty('--range-fill', `${(Number(node.value) / Number(node.max)) * 100}%`);
    node.setAttribute('aria-valuetext', t(unit === '%' ? 'unit.percent' : 'unit.milliseconds', { value: fmt(Number(node.value)) }));
  }
}
for (const [id, key] of [['delaySlider', 'delayMs'], ['jitterSlider', 'jitterMs'], ['lossSlider', 'lossPct']]) {
  $(id).addEventListener('input', () => { sliderEditing = true; updateSliderLabels(); });
  $(id).addEventListener('change', async () => { await updateConfig({ [key]: Number($(id).value) }); sliderEditing = false; if (state) applyState(state); });
  $(id).addEventListener('blur', () => { sliderEditing = false; });
}

function pointerPosition(event) {
  const rect = $('sourceCanvas').getBoundingClientRect();
  const padding = 24;
  return { x: Math.max(0.04, Math.min(0.96, (event.clientX - rect.left - padding) / (rect.width - padding * 2))), y: Math.max(0.04, Math.min(0.96, (event.clientY - rect.top - padding) / (rect.height - padding * 2))) };
}
let lastInputAt = 0;
let inputSending = false;
let pendingInput = null;
function sendInput(target) {
  if (!online || !state || state.auto) return;
  pendingInput = target;
  clearTimeout(inputTimer);
  const wait = Math.max(0, 50 - (performance.now() - lastInputAt));
  inputTimer = setTimeout(flushInput, wait);
}
async function flushInput() {
  if (!pendingInput || inputSending) return;
  const target = pendingInput; pendingInput = null; inputSending = true; lastInputAt = performance.now();
  try { await request('/api/input', target); } catch {}
  finally { inputSending = false; if (pendingInput) inputTimer = setTimeout(flushInput, Math.max(0, 50 - (performance.now() - lastInputAt))); }
}
$('sourceCanvas').addEventListener('pointerdown', async (event) => {
  if (!online) return;
  event.preventDefault(); $('sourceCanvas').focus(); pointerActive = true;
  $('sourceCanvas').setPointerCapture(event.pointerId);
  if (state?.auto) { $('autoToggle').checked = false; await updateConfig({ auto: false }); }
  if (pointerActive) { manualTarget = pointerPosition(event); sendInput(manualTarget); }
});
$('sourceCanvas').addEventListener('pointermove', (event) => { if (pointerActive) { manualTarget = pointerPosition(event); sendInput(manualTarget); } });
for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) $('sourceCanvas').addEventListener(eventName, () => { pointerActive = false; });
const keyCodes = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);
window.addEventListener('keydown', (event) => {
  if (!keyCodes.has(event.code) || !online || !state) return;
  const element = document.activeElement;
  if (['INPUT', 'BUTTON', 'A', 'TEXTAREA', 'SELECT'].includes(element?.tagName)) return;
  event.preventDefault();
  if (state.auto) { updateConfig({ auto: false }); $('autoToggle').checked = false; }
  pressedKeys.add(event.code);
});
window.addEventListener('keyup', (event) => pressedKeys.delete(event.code));
window.addEventListener('blur', () => { pressedKeys.clear(); pointerActive = false; });

function setupCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(rect.width * dpr), height = Math.round(rect.height * dpr);
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width: rect.width, height: rect.height };
}

function drawStage(view) {
  const { ctx, width, height } = setupCanvas(view.canvas);
  ctx.clearRect(0, 0, width, height);
  const pad = 24, usableWidth = width - pad * 2, usableHeight = height - pad * 2;
  const point = (p) => ({ x: pad + (p.x ?? .5) * usableWidth, y: pad + (p.y ?? .5) * usableHeight });
  ctx.strokeStyle = '#253246'; ctx.lineWidth = .6;
  for (let x = 0; x < width; x += 25) { ctx.beginPath(); ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, height); ctx.stroke(); }
  for (let y = 0; y < height; y += 25) { ctx.beginPath(); ctx.moveTo(0, y + .5); ctx.lineTo(width, y + .5); ctx.stroke(); }
  ctx.fillStyle = '#0d151f75'; ctx.fillRect(0, 0, width, height);
  // A quiet reference orbit makes the three identical coordinate spaces readable.
  ctx.save(); ctx.strokeStyle = '#52617635'; ctx.setLineDash([3, 6]); ctx.lineWidth = 1;
  ctx.beginPath(); ctx.ellipse(width / 2, height / 2, usableWidth * .37, usableHeight * .35, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  if (!state) {
    ctx.fillStyle = '#57667c'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(t(connectionAttempted && !online ? 'canvas.offline' : 'canvas.connecting'), width / 2, height / 2); return;
  }
  const data = view.key === 'source' ? state.target : state[view.key];
  const sequenceValue = data.seq ?? state.seq;
  const hasData = view.key === 'source' || data.received > 0;
  if (hasData && view.seq !== sequenceValue) {
    view.trail.push({ x: data.x, y: data.y });
    if (view.trail.length > 42) view.trail.shift();
    view.seq = sequenceValue;
  }
  const color = colors[view.key];
  if (view.trail.length > 1) {
    for (let index = 1; index < view.trail.length; index++) {
      const a = point(view.trail[index - 1]), b = point(view.trail[index]);
      ctx.globalAlpha = (index / view.trail.length) * .6; ctx.strokeStyle = color; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  if (view.key !== 'source') {
    const original = point(state.target);
    ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = '#a3aec080'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(original.x, original.y, 11, 0, Math.PI * 2); ctx.stroke();
    if (hasData) { const received = point(data); ctx.strokeStyle = '#8493aa35'; ctx.beginPath(); ctx.moveTo(original.x, original.y); ctx.lineTo(received.x, received.y); ctx.stroke(); }
    ctx.restore();
  }
  if (!hasData) return;
  const p = point(data);
  const halo = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, 32); halo.addColorStop(0, `${color}35`); halo.addColorStop(1, `${color}00`);
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(p.x, p.y, 32, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = `${color}60`; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(p.x, p.y, 14, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = color; ctx.shadowBlur = 16; ctx.shadowColor = `${color}90`; ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
  ctx.fillStyle = '#11221d'; ctx.beginPath(); ctx.arc(p.x - 2.5, p.y - 1, 1, 0, Math.PI * 2); ctx.arc(p.x + 2.5, p.y - 1, 1, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#11221d'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.arc(p.x, p.y + 1, 2.5, .1 * Math.PI, .9 * Math.PI); ctx.stroke();
  if (!online) { ctx.fillStyle = '#0b111999'; ctx.fillRect(0, 0, width, height); }
}

function drawChart() {
  const { ctx, width, height } = setupCanvas($('historyCanvas'));
  ctx.clearRect(0, 0, width, height);
  const history = state?.history || [];
  const left = 30, right = width - 4, top = 10, bottom = height - 7;
  const observations = history.flatMap((item) => [item.tcpAge, item.udpAge]).filter(Number.isFinite);
  const maximum = Math.max(100, ...observations);
  const scale = Math.ceil(maximum / (maximum > 1000 ? 1000 : maximum > 250 ? 250 : 50)) * (maximum > 1000 ? 1000 : maximum > 250 ? 250 : 50);
  ctx.font = '10px Consolas, monospace'; ctx.textAlign = 'right';
  for (let tick = 0; tick <= 3; tick++) {
    const y = top + ((bottom - top) * tick / 3);
    ctx.strokeStyle = '#263343'; ctx.lineWidth = .6; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
    ctx.fillStyle = '#6e8198'; ctx.fillText(fmt(Math.round(scale * (1 - tick / 3))), left - 7, y + 3);
  }
  if (history.length < 2 || !observations.length) {
    $('chartWindow').textContent = t('chart.recent');
    ctx.textAlign = 'center'; ctx.fillStyle = '#65778f'; ctx.font = '11px sans-serif'; ctx.fillText(t('chart.waiting'), (left + right) / 2, (top + bottom) / 2); return;
  }
  const earliest = Number(history[0].t || 0), latest = Number(history.at(-1).t || 0);
  const duration = Math.max(1, latest - earliest);
  $('chartWindow').textContent = t('chart.window', { seconds: fmt(Math.max(1, Math.round(duration / 1000))) });
  for (const key of ['tcp', 'udp']) {
    ctx.strokeStyle = colors[key]; ctx.lineWidth = 1.7; ctx.lineJoin = 'round'; ctx.beginPath();
    let drawing = false;
    history.forEach((item) => {
      const value = item[`${key}Age`];
      if (!Number.isFinite(value)) { drawing = false; return; }
      const x = left + ((Number(item.t || 0) - earliest) / duration) * (right - left);
      const y = bottom - Math.min(1, value / scale) * (bottom - top);
      if (drawing) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      drawing = true;
    });
    ctx.stroke();
  }
}

let previousFrame = performance.now();
let lastChartFrame = 0;
function animate(now) {
  const delta = Math.min(50, now - previousFrame) / 1000;
  previousFrame = now;
  if (pressedKeys.size && state && !state.auto && online) {
    const xDirection = Number(pressedKeys.has('ArrowRight') || pressedKeys.has('KeyD')) - Number(pressedKeys.has('ArrowLeft') || pressedKeys.has('KeyA'));
    const yDirection = Number(pressedKeys.has('ArrowDown') || pressedKeys.has('KeyS')) - Number(pressedKeys.has('ArrowUp') || pressedKeys.has('KeyW'));
    manualTarget = { x: Math.max(.04, Math.min(.96, manualTarget.x + xDirection * delta * .55)), y: Math.max(.04, Math.min(.96, manualTarget.y + yDirection * delta * .55)) };
    sendInput(manualTarget);
  }
  for (const view of canvasViews) drawStage(view);
  if (now - lastChartFrame > 90) { drawChart(); lastChartFrame = now; }
  requestAnimationFrame(animate);
}
for (const button of document.querySelectorAll('[data-language]')) button.addEventListener('click', () => setLanguage(button.dataset.language));
window.addEventListener('packetlab:languagechange', () => {
  lastEventSignature = '';
  const wasOnline = online;
  if (state) applyState(state);
  else $('eventCount').textContent = t('event.count', { count: fmt(0) });
  if (!wasOnline && connectionAttempted) setConnection(false);
  if (activeToast && $('toast').classList.contains('show')) $('toast').textContent = t(activeToast.key, activeToast.params);
  updateSliderLabels();
  drawChart();
});
$('eventCount').textContent = t('event.count', { count: fmt(0) });
updateSliderLabels();
poll();
requestAnimationFrame(animate);

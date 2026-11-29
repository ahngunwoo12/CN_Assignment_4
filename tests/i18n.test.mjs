import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { LabEngine } from '../engine.mjs';

const sourceUrl = new URL('../public/i18n.js', import.meta.url);
const source = await readFile(sourceUrl, 'utf8');
let instance = 0;
const freshModule = () => import(`${sourceUrl.href}?test=${++instance}`);

function installBrowser(t, { saved = null, search = '', blockedStorage = false } = {}) {
  const names = ['window', 'document', 'localStorage', 'CustomEvent'];
  const descriptors = Object.fromEntries(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  t.after(() => {
    for (const name of names) {
      if (descriptors[name]) Object.defineProperty(globalThis, name, descriptors[name]);
      else delete globalThis[name];
    }
  });
  const values = new Map(saved === null ? [] : [['packetlab.language', saved]]);
  const dispatched = [];
  const attributes = () => ({
    values: {},
    setAttribute(name, value) { this.values[name] = value; },
    getAttribute(name) { return this.values[name]; }
  });
  const text = { dataset: { i18n: 'hero.title' }, textContent: '' };
  const aria = attributes();
  aria.values['data-i18n-aria-label'] = 'control.resetAria';
  const title = attributes();
  title.values['data-i18n-title'] = 'control.reset';
  const buttons = ['en', 'ko'].map(language => ({
    ...attributes(), dataset: { language },
    classList: { selected: false, toggle(name, value) { if (name === 'selected') this.selected = value; } }
  }));
  const meta = attributes();
  const document = {
    documentElement: { lang: '' }, title: '',
    querySelector(selector) { return selector === 'meta[name="description"]' ? meta : null; },
    querySelectorAll(selector) {
      return ({ '[data-i18n]': [text], '[data-i18n-aria-label]': [aria], '[data-i18n-title]': [title], '[data-language]': buttons })[selector] || [];
    }
  };
  const window = {
    location: { href: `http://127.0.0.1:8787/${search}`, search },
    history: {
      state: { preserved: true },
      replaceState(state, unused, next) {
        this.state = state;
        window.location.href = String(next);
        window.location.search = new URL(next).search;
      }
    },
    dispatchEvent(event) { dispatched.push(event); }
  };
  const localStorage = {
    getItem(key) { if (blockedStorage) throw new Error('Storage blocked'); return values.get(key) ?? null; },
    setItem(key, value) { if (blockedStorage) throw new Error('Storage blocked'); values.set(key, String(value)); }
  };
  class CustomEvent {
    constructor(type, options) { this.type = type; this.detail = options.detail; }
  }
  for (const [name, value] of Object.entries({ window, document, localStorage, CustomEvent })) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  return { window, document, values, dispatched, text, aria, title, buttons, meta };
}

test('translation dictionaries have matching keys, placeholders and complete English copy', async () => {
  // Evaluate the side-effect-free dictionary module in an isolated realm so
  // this contract test can inspect private dictionaries without production exports.
  const dictionaries = vm.runInNewContext(source.replace(/^export\s+/gm, '') + '\nmessages;');
  const englishKeys = Object.keys(dictionaries.en).sort();
  assert.ok(englishKeys.length > 100);
  assert.deepEqual(Object.keys(dictionaries.ko).sort(), englishKeys);
  const placeholders = value => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  for (const key of englishKeys) {
    assert.equal(typeof dictionaries.en[key], 'string', key);
    assert.ok(dictionaries.en[key].trim(), `empty English translation: ${key}`);
    assert.ok(dictionaries.ko[key].trim(), `empty Korean translation: ${key}`);
    assert.doesNotMatch(dictionaries.en[key], /[가-힣]/, `Korean leaked into English translation: ${key}`);
    assert.deepEqual(placeholders(dictionaries.ko[key]), placeholders(dictionaries.en[key]), key);
  }
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const [, key] of html.matchAll(/data-i18n(?:-(?:aria-label|title))?="([^"]+)"/g)) {
    assert.ok(Object.hasOwn(dictionaries.en, key), `HTML refers to an unknown translation: ${key}`);
  }
});

test('i18n safely imports without browser globals and uses English by default', async () => {
  const i18n = await freshModule();
  assert.equal(i18n.getLanguage(), 'en');
  assert.equal(i18n.t('control.reset'), 'Reset');
  assert.equal(i18n.t('unrecognized.key'), 'unrecognized.key');
  assert.equal(i18n.formatNumber(null), '—');
  assert.equal(i18n.formatNumber(NaN), '—');
  assert.equal(i18n.t('system.delay', { delayMs: 120 }), 'Receiver interval set to 120 ms.');
});

test('i18n defaults to English independently of browser locale', async t => {
  const browser = installBrowser(t);
  const i18n = await freshModule();
  assert.equal(i18n.initializeI18n(), 'en');
  assert.equal(browser.document.documentElement.lang, 'en');
  assert.equal(browser.text.textContent, 'Same motion,');
  assert.equal(browser.dispatched.length, 0);
  assert.equal(browser.values.has('packetlab.language'), false);
});

test('i18n query choice overrides saved language without overwriting the saved choice', async t => {
  const browser = installBrowser(t, { saved: 'ko', search: '?lang=en&experiment=1' });
  const i18n = await freshModule();
  assert.equal(i18n.initializeI18n(), 'en');
  assert.equal(browser.values.get('packetlab.language'), 'ko');
  browser.window.location.search = '?lang=unsupported';
  assert.equal(i18n.initializeI18n(), 'ko');
  browser.values.set('packetlab.language', 'unsupported');
  assert.equal(i18n.initializeI18n(), 'en');
});

test('i18n language switching persists, updates URL and translates visible/accessibility text', async t => {
  const browser = installBrowser(t, { search: '?lang=en&experiment=1' });
  const i18n = await freshModule();
  i18n.initializeI18n();
  i18n.setLanguage('ko');
  assert.equal(i18n.getLanguage(), 'ko');
  assert.equal(browser.values.get('packetlab.language'), 'ko');
  const url = new URL(browser.window.location.href);
  assert.equal(url.searchParams.get('lang'), 'ko');
  assert.equal(url.searchParams.get('experiment'), '1');
  assert.deepEqual(browser.window.history.state, { preserved: true });
  assert.equal(browser.document.documentElement.lang, 'ko');
  assert.match(browser.document.title, /통신 실험실/);
  assert.equal(browser.text.textContent, '같은 움직임,');
  assert.equal(browser.aria.values['aria-label'], '실험 초기화');
  assert.equal(browser.title.values.title, '초기화');
  assert.equal(browser.meta.values.content, i18n.t('meta.description'));
  assert.equal(browser.buttons[0].classList.selected, false);
  assert.equal(browser.buttons[0].values['aria-pressed'], 'false');
  assert.equal(browser.buttons[1].classList.selected, true);
  assert.equal(browser.buttons[1].values['aria-pressed'], 'true');
  assert.equal(browser.dispatched.at(-1).type, 'packetlab:languagechange');
  assert.deepEqual(browser.dispatched.at(-1).detail, { language: 'ko' });
  const count = browser.dispatched.length;
  i18n.setLanguage('unsupported');
  assert.equal(i18n.getLanguage(), 'ko');
  assert.equal(browser.dispatched.length, count);
});

test('i18n remains usable when browser storage is blocked', async t => {
  installBrowser(t, { search: '?lang=ko', blockedStorage: true });
  const i18n = await freshModule();
  assert.equal(i18n.initializeI18n(), 'ko');
  assert.doesNotThrow(() => i18n.setLanguage('en'));
  assert.equal(i18n.getLanguage(), 'en');
});

test('structured engine events carry translatable codes and parameters in both languages', async t => {
  const i18n = await freshModule();
  const model = new LabEngine({ config: { mode: 'model', running: false } });
  const sockets = new LabEngine({ config: { mode: 'socket', running: false } });
  t.after(async () => { await model.close(); await sockets.close(); });
  await model.start();
  await model.configure({ delayMs: 0, jitterMs: 0, lossPct: 100 });
  const sample = seq => ({ seq, at: 1000, x: .5, y: .5, runId: model.runId });
  model._sendModel(sample(1), 1000);
  model._deliverModel(1000);
  await model.configure({ lossPct: 0 });
  model._deliverModel(2000);
  const events = [...model.snapshot().events];
  await model.reset();
  events.push(...model.snapshot().events);
  await sockets.configure({ delayMs: 120 });
  const realSample = seq => ({ seq, at: 1000, x: .5, y: .5, runId: sockets.runId });
  sockets._receive('udp', realSample(1), 1010);
  sockets._receive('udp', realSample(4), 1020);
  sockets._sendSocket(realSample(5));
  sockets.config.running = true;
  sockets.tcpQueue = Array(4096).fill(null);
  sockets._tick();
  sockets._event('TCP', 'error', 'Test socket error');
  events.push(...sockets.snapshot().events);
  const codes = new Set(events.map(event => event.code));
  for (const code of ['system.startedModel', 'system.modelConfig', 'system.reset', 'system.delay',
    'system.disconnected', 'system.queuePaused', 'packet.receive', 'packet.gap', 'packet.retry',
    'packet.modelDrop', 'packet.error']) assert.ok(codes.has(code), `event not exercised: ${code}`);
  for (const language of ['en', 'ko']) {
    i18n.setLanguage(language, { persist: false, notify: false });
    for (const event of events) {
      assert.ok(i18n.hasTranslation(event.code), `unknown event code: ${event.code}`);
      const translated = i18n.t(event.code, event.params);
      assert.notEqual(translated, event.code);
      assert.doesNotMatch(translated, /\{\w+\}/);
      assert.doesNotMatch(translated, /—/, `missing interpolation parameter: ${event.code}`);
      if (language === 'en') assert.doesNotMatch(translated, /[가-힣]/);
    }
  }
  const receive = events.find(event => event.code === 'packet.receive');
  assert.equal(typeof receive.params.deliveryMs, 'number');
  assert.equal(events.find(event => event.code === 'packet.gap').params.gap, 2);
  assert.equal(events.find(event => event.code === 'packet.error').params.message, 'Test socket error');
});

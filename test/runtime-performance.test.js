const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { isIP } = require('node:net');
const test = require('node:test');
const vm = require('node:vm');
const { DEFAULT_URL } = require('../lib/navigation');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const sidebar = fs.readFileSync(path.join(root, 'ui/sidebar.js'), 'utf8');
function section(source, start, end) {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, start);
  return source.slice(first, last);
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const turn = () => new Promise(setImmediate);

function cookieHarness() {
  let saves = 0, schedules = 0;
  const cookies = new EventEmitter();
  cookies.get = async () => [{ name: 'session', value: 'synthetic', domain: '.dmm.com' }];
  const context = vm.createContext({
    authCookieSession: null, currentConfig: { session: { cookies: [] } },
    gameView: { webContents: { isDestroyed: () => false, session: { cookies } } },
    store: { save() { saves++; } }, debugLog() {}, scheduleSessionFlush() { schedules++; },
  });
  vm.runInContext(section(main, 'function onAuthCookieChanged(', 'function scheduleSessionFlush(') +
    section(main, 'function isDmmCookie(', 'async function restoreAuthCookies('), context);
  return { context, cookies, get saves() { return saves; }, get schedules() { return schedules; } };
}

test('registers one cookie listener across window recreation and filters unrelated changes', () => {
  const h = cookieHarness(), session = h.context.gameView.webContents.session;
  for (let i = 0; i < 20; i++) h.context.observeAuthCookies(session);
  assert.equal(h.cookies.listenerCount('changed'), 1);
  h.cookies.emit('changed', {}, { domain: '.example.test' });
  assert.equal(h.schedules, 0);
  h.cookies.emit('changed', {}, { domain: '.accounts.dmm.com' }, 'explicit', true);
  assert.equal(h.schedules, 1);
  const replacement = { cookies: new EventEmitter() };
  h.context.observeAuthCookies(replacement);
  assert.equal(h.cookies.listenerCount('changed'), 0);
  assert.equal(replacement.cookies.listenerCount('changed'), 1);
});

test('writes changed cookies once, ignores ordering and saves removal', async () => {
  const h = cookieHarness();
  const values = [
    { name: 'one', value: 'synthetic', domain: '.dmm.com' },
    { name: 'two', value: 'synthetic', domain: '.dmm.co.jp' },
  ];
  h.cookies.get = async () => values;
  for (let i = 0; i < 60; i++) {
    values.reverse();
    await h.context.persistAuthCookies();
  }
  assert.equal(h.saves, 1);
  values[0].value = 'changed';
  await h.context.persistAuthCookies(); assert.equal(h.saves, 2);
  h.cookies.get = async () => [];
  await h.context.persistAuthCookies(); assert.equal(h.saves, 3);
});

test('retries cookie persistence after a failed write and discards a closed-view query', async () => {
  const h = cookieHarness(), save = h.context.store.save;
  h.context.store.save = () => { throw new Error('fixture EACCES'); };
  await assert.rejects(h.context.persistAuthCookies(), /EACCES/);
  assert.equal(h.context.currentConfig.session.cookies.length, 0);
  h.context.store.save = save;
  await h.context.persistAuthCookies(); assert.equal(h.saves, 1);
  const gate = deferred(); h.cookies.get = () => gate.promise;
  const pending = h.context.persistAuthCookies();
  h.context.gameView = null;
  gate.resolve([]); await pending;
  assert.equal(h.saves, 1);
});

function networkHarness(fetch, now = () => performance.now()) {
  const timers = new Set();
  const { targets, timeout } = vm.runInNewContext(
    section(main, 'const NETWORK_REQUEST_TIMEOUT_MS =', 'const ALLOWED_HOST_PARTS =') +
    '({targets: NETWORK_TARGETS, timeout: NETWORK_REQUEST_TIMEOUT_MS})', { DEFAULT_URL }
  );
  const context = vm.createContext({
    NETWORK_TARGETS: { ...targets, a: { label: 'a', url: 'https://fixture.invalid/a' }, b: { label: 'b', url: 'https://fixture.invalid/b' } },
    NETWORK_REQUEST_TIMEOUT_MS: timeout,
    networkProbeTasks: new Map(), networkStatusTask: null, CHROME_UA: 'fixture',
    fetchThroughGameSession: fetch, AbortController, AbortSignal, performance: { now }, isIP,
    setTimeout(callback) { timers.add(callback); return callback; }, clearTimeout(timer) { timers.delete(timer); },
  });
  vm.runInContext(section(main, 'function pingTarget(', 'function getPublicClickerState('), context);
  return { context, timers };
}

test('shares pending probes, cancels unused bodies and permits a new probe after completion', async () => {
  const gate = deferred(), signals = []; let calls = 0, cancelled = 0;
  const h = networkHarness(async (_url, options) => {
    calls++; signals.push(options.signal); await gate.promise;
    return { status: 200, body: { async cancel() { cancelled++; } } };
  });
  const pending = Array.from({ length: 20 }, () => h.context.pingTarget('a'));
  assert.equal(calls, 1); assert.ok(pending.every(p => p === pending[0]));
  const other = h.context.pingTarget('b'); assert.equal(calls, 2);
  gate.resolve();
  assert.ok((await Promise.all([...pending, other])).every(result => result.ok));
  assert.equal(cancelled, 2); assert.ok(signals.every(signal => signal.aborted));
  assert.equal(h.context.networkProbeTasks.size, 0); assert.equal(h.timers.size, 0);
  await h.context.pingTarget('a'); assert.equal(calls, 3);
});

test('releases failed probes and keeps a successful result if body cancellation fails', async () => {
  let failing = true;
  const h = networkHarness(async () => {
    if (failing) throw new Error('fixture connection failure');
    return { status: 206, body: { async cancel() { throw new Error('fixture cleanup failure'); } } };
  });
  assert.equal((await h.context.pingTarget('a')).ok, false);
  assert.equal(h.context.networkProbeTasks.size, 0);
  failing = false;
  assert.equal((await h.context.pingTarget('a')).ok, true);
  assert.equal(h.timers.size, 0);
});

test('shares the IP and region lookup triggered by repeated connection-test clicks', async () => {
  const gate = deferred(); let calls = 0;
  const h = networkHarness(async url => {
    calls++; await gate.promise;
    assert.equal(url, 'https://ipwho.is/');
    return { ok: true, json: async () => ({ success: true, ip: '192.0.2.1', country_code: 'JP', connection: { org: 'Fixture Network' } }) };
  });
  const pending = Array.from({ length: 10 }, () => h.context.getNetworkStatus());
  assert.equal(calls, 1);
  gate.resolve();
  const results = await Promise.all(pending);
  assert.ok(results.every(result => result.ip === '192.0.2.1' && result.countryCode === 'JP' && result.provider === 'Fixture Network'));
  assert.equal(calls, 1); assert.equal(h.context.networkStatusTask, null);
});

test('recovers exit IP and region together when the primary lookup cannot connect', async () => {
  const addresses = [];
  const h = networkHarness(async url => {
    addresses.push(url);
    if (url === 'https://ipwho.is/') throw new Error('net::ERR_CONNECTION_CLOSED');
    return { ok: true, json: async () => ({
      ip: '192.0.2.1', country: 'JP', city: 'Tokyo', asn: { organization: 'Fixture Network' },
    }) };
  });
  const result = await h.context.getNetworkStatus();
  assert.deepEqual(addresses, ['https://ipwho.is/', 'https://api.country.is/?fields=city,asn']);
  assert.equal(result.ip, '192.0.2.1');
  assert.equal(result.countryCode, 'JP');
  assert.equal(result.city, 'Tokyo');
  assert.equal(result.provider, 'Fixture Network');
});

test('rejects array addresses and keeps a valid backup IP with no recognized country', async () => {
  const addresses = [];
  const h = networkHarness(async url => {
    addresses.push(url);
    return { ok: true, json: async () => url === 'https://ipwho.is/'
      ? { success: true, ip: ['192.0.2.1'], country_code: 'JP' }
      : { ip: '198.51.100.2', country: 'T1' } };
  });
  const result = await h.context.getNetworkStatus();
  assert.deepEqual(addresses, ['https://ipwho.is/', 'https://api.country.is/?fields=city,asn']);
  assert.equal(result.ip, '198.51.100.2');
  assert.equal(result.countryCode, '');
  assert.equal(result.error, '');
});

test('shares the region deadline across both providers and reserves time for IP-only fallback', async () => {
  const deadlines = [], requests = [];
  const first = deferred(), second = deferred();
  const h = networkHarness((url, { signal }) => {
    requests.push({ url, signal });
    if (requests.length === 3) return Promise.resolve({ ok: true, json: async () => ({ ip: '192.0.2.1' }) });
    const waiting = requests.length === 1 ? first : second;
    signal.addEventListener('abort', () => waiting.reject(signal.reason), { once: true });
    return waiting.promise;
  });
  h.context.AbortSignal = { any: AbortSignal.any, timeout(delay) {
    const controller = new AbortController();
    deadlines.push({ controller, delay });
    return controller.signal;
  } };
  const pending = h.context.getNetworkStatus();
  assert.deepEqual(deadlines.map(item => item.delay), [5000, 3000]);
  deadlines[1].controller.abort();
  await turn();
  assert.equal(requests[1].signal, deadlines[0].controller.signal);
  deadlines[0].controller.abort();
  assert.equal((await pending).ip, '192.0.2.1');
  assert.deepEqual(deadlines.map(item => item.delay), [5000, 3000, 5000]);
  assert.equal(requests[2].url, 'https://api.ipify.org?format=json');
  assert.equal(requests[2].signal, deadlines[2].controller.signal);
});

test('probes a small Proton resource instead of requesting a range of its compressed homepage', async () => {
  const h = networkHarness(async (url, options) => {
    assert.equal(url, 'https://proton.me/favicon.ico');
    assert.equal(options.headers.Range, 'bytes=0-0');
    return { status: 206 };
  });
  assert.equal((await h.context.pingTarget('proton')).ok, true);
});

test('prioritizes the DMM game host and measures the responding attempt', async () => {
  const addresses = [], signals = [];
  let time = 0;
  const h = networkHarness(async (url, { signal }) => {
    addresses.push(url); signals.push(signal);
    if (addresses.length === 1) { time += 2000; throw new Error('first attempt failed'); }
    assert.equal(h.timers.size, 1);
    time += 125;
    return { status: 206 };
  }, () => time);
  const result = await h.context.pingTarget('dmm');
  assert.deepEqual(addresses, [DEFAULT_URL, 'https://accounts.dmm.com/favicon.ico']);
  assert.equal(signals[0], signals[1]);
  assert.equal(result.ms, 125);
  assert.equal(result.ok, true);
});

test('keeps HTTP errors visible and stops all fallback attempts at the target timeout', async () => {
  for (const status of [403, 503]) {
    const addresses = [];
    const h = networkHarness(async url => { addresses.push(url); return { status }; });
    const result = await h.context.pingTarget('dmm');
    assert.equal(result.ok, false);
    assert.equal(result.status, status);
    assert.equal(addresses.length, 1);
  }
  let elapsed = 0, calls = 0;
  const h = networkHarness(async (_url, { signal }) => {
    calls++;
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  }, () => elapsed);
  h.context.setTimeout = (abort, delay) => {
    assert.equal(delay, 5000);
    h.timers.add(abort);
    return abort;
  };
  const pending = h.context.pingTarget('dmm');
  elapsed = 5000;
  [...h.timers][0]();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.timedOut, true);
  assert.equal(result.ms, 5000);
  assert.equal(calls, 1);
  assert.equal(h.timers.size, 0);
});

function uiHarness() {
  const nodes = new Map(), calls = [];
  function node(id) {
    if (!nodes.has(id)) {
      const classes = new Set(id === 'page-game' ? ['active'] : []);
      let text = '';
      nodes.set(id, {
        id, writes: 0, disabled: false, dataset: {}, matches: () => false, getAnimations: () => [],
        get textContent() { return text; }, set textContent(value) { text = value; this.writes++; },
        classList: { contains: k => classes.has(k), remove: k => classes.delete(k),
          toggle(k, value) { if (value) classes.add(k); else classes.delete(k); } },
        setAttribute() {},
      });
    }
    return nodes.get(id);
  }
  const document = { visibilityState: 'visible', body: node('body'),
    querySelector(selector) {
      if (selector === '.page.active') return this.querySelectorAll('.page').find(page => page.classList.contains('active'));
      if (selector === '.sidebar-content') return node('sidebar-content');
      assert.fail(selector);
    },
    querySelectorAll(selector) { return selector === '.page' ? ['game', 'vault', 'settings'].map(p => node('page-' + p)) : []; } };
  const context = vm.createContext({
    document, byId: node, sidebarScrolling: false, pingTasks: {}, networkStatus: null, networkStatusTask: null,
    pingFields: { a: node('ping-a'), b: node('ping-b'), c: node('ping-c'), d: node('ping-d') },
    t: key => key, errorText: error => error.message, formatBytes: String,
    scrollLevelRequest: null, scrollModePending: false, updateScrollMode() {},
    applyCustomUrlState() {}, updateScrollControl() {}, refreshVault() {}, syncVaultPolling() {}, setRuntime() {},
    api: { invoke(channel) { calls.push(channel); return Promise.resolve({ title: 'fixture', diskBytes: 123, audioMuted: true }); } },
  });
  vm.runInContext([
    section(sidebar, '  function showPage(', '  function waitForSidebarTransition('),
    section(sidebar, '  function syncMuteState(', '  function applyCustomUrlState('),
    section(sidebar, '  function refreshBrowserState(', '  function renderGameNews('),
    section(sidebar, '  function runPing(', '  function updateScrollControl('),
    section(sidebar, '  function renderCache(', '  function renderClicker('),
  ].join('\n'), context);
  return { context, node, document, calls };
}

test('browser polling preserves an active drag and pending scroll save, then resynchronizes', async () => {
  const h = uiHarness();
  const slider = h.node('scroll-level');
  slider.value = '2';
  h.context.updateScrollControl = level => { slider.value = String(level); };
  slider.matches = selector => selector === ':active';
  await h.context.refreshBrowserState(true);
  assert.equal(slider.value, '2');
  slider.matches = () => false;
  h.context.scrollLevelRequest = Promise.resolve();
  await h.context.refreshBrowserState(true);
  assert.equal(slider.value, '2');
  h.context.scrollLevelRequest = null;
  await h.context.refreshBrowserState(true);
  assert.equal(slider.value, '5');
});

test('suppresses hidden cache queries and DOM writes while keeping titlebar and mute state current', async () => {
  const h = uiHarness(); h.context.applySidebarState(true, false);
  for (let i = 0; i < 240; i++) await h.context.refreshCache(false, true);
  for (let i = 0; i < 30; i++) await h.context.refreshBrowserState(true);
  assert.equal(h.calls.filter(c => c === 'cache:stats').length, 0);
  assert.equal(h.node('page-title').writes, 0); assert.equal(h.node('zoom-value').writes, 0);
  assert.equal(h.node('top-status').textContent, 'gameSession'); assert.equal(h.node('top-status').writes, 1);
  assert.equal(h.node('mute-label').textContent, 'muted'); assert.equal(h.node('mute-label').writes, 1);
  h.context.applySidebarState(false, false); await turn();
  assert.equal(h.calls.filter(c => c === 'cache:stats').length, 1);
  assert.equal(h.node('cache-disk').textContent, '123'); assert.equal(h.node('page-title').textContent, 'fixture');
});

test('keeps stable game and cache labels intact and still renders changed values', async () => {
  const h = uiHarness();
  for (let i = 0; i < 3; i++) {
    await h.context.refreshBrowserState(true);
    await h.context.refreshCache(false, true);
  }
  for (const id of ['page-title', 'page-url', 'zoom-value', 'cache-disk', 'mute-label']) {
    assert.equal(h.node(id).writes, 1, id);
  }
  h.context.api.invoke = async () => ({ title: 'changed', zoomFactor: 1.1, diskBytes: 456 });
  await h.context.refreshBrowserState(true);
  await h.context.refreshCache(false, true);
  assert.equal(h.node('page-title').textContent, 'changed');
  assert.equal(h.node('zoom-value').textContent, '110%');
  assert.equal(h.node('cache-disk').textContent, '456');
  assert.equal(h.node('mute-label').textContent, 'unmuted');
});

test('refreshes cache when returning to the game tab and suppresses a result after hiding', async () => {
  const h = uiHarness(); h.context.showPage('settings');
  await h.context.refreshCache(false); assert.equal(h.calls.length, 0);
  h.context.showPage('game'); await turn(); assert.ok(h.calls.includes('cache:stats'));
  const writes = h.node('cache-disk').writes, gate = deferred();
  h.context.api.invoke = () => gate.promise;
  const pending = h.context.refreshCache(true);
  h.document.visibilityState = 'hidden'; gate.resolve({ diskBytes: 999 }); await pending;
  assert.equal(h.node('cache-disk').writes, writes);
});

function pollingHarness() {
  const h = uiHarness(), events = new Map(), timers = new Map();
  h.context.sidebarTransitionTask = null;
  let next = 0;
  h.context.api.on = (event, callback) => events.set(event, callback);
  h.document.addEventListener = (event, callback) => events.set(event, callback);
  h.context.setInterval = (callback, ms) => { timers.set(++next, { callback, ms }); return next; };
  h.context.clearInterval = id => timers.delete(id);
  vm.runInContext(section(sidebar, '  function isMiniWindowMode(',
    '  setTimeout(function () { Object.keys(pingFields)'), h.context);
  h.calls.length = 0;
  return { ...h, timers, emit: (event, payload) => events.get(event)(payload) };
}

test('sidebar transitions count hidden time without restarting running or unrelated animations', () => {
  const h = pollingHarness();
  const Transition = h.context.CSSTransition = class {
    constructor(selector, startTime = null) {
      this.effect = { target: { matches: selectors => selectors.split(', ').includes(selector) } };
      this.startTime = startTime;
    }
  };
  const pending = ['#sidebar', '.sidebar-content', '.sidebar-toggle-glyph', '.game-actions',
    '#unit-scroll-buttons', '.volume-control'].map(selector => new Transition(selector));
  const started = new Transition('#sidebar', 25), unrelated = new Transition('.tab');
  const other = { startTime: null, effect: pending[0].effect };
  let reads = 0;
  h.document.timeline = { currentTime: 100 };
  h.document.getAnimations = () => { reads++; return [...pending, started, unrelated, other]; };
  h.emit('window:visibility', false);
  h.context.sidebarTransitionTask = Promise.resolve();
  h.emit('window:visibility', true);
  assert.equal(reads, 0);
  h.emit('window:visibility', false);
  assert.equal(reads, 1);
  assert.ok(pending.every(animation => animation.startTime === 100));
  assert.equal(started.startTime, 25);
  assert.equal(unrelated.startTime, null);
  assert.equal(other.startTime, null);
  assert.equal(h.timers.size, 0);
});

test('refreshes visible controls and cache on reveal only in the regular layout', async () => {
  const h = pollingHarness();
  const onVisibility = () => h.emit('visibilitychange');
  h.document.visibilityState = 'hidden'; onVisibility();
  assert.equal(h.calls.length, 0);
  h.document.visibilityState = 'visible';
  h.document.body.classList.toggle('mini-window-page', true);
  onVisibility(); await turn();
  assert.equal(h.calls.length, 0);
  h.document.body.classList.toggle('mini-window-page', false);
  onVisibility(); await turn();
  assert.deepEqual(h.calls, ['browser:state', 'cache:stats']);
});

test('a vault reveal refreshes once after both native and document visibility return', () => {
  for (const nativeHideFirst of [false, true]) for (const nativeShowFirst of [false, true]) {
    const h = pollingHarness();
    const refreshes = [];
    h.context.refreshVault = periodic => refreshes.push(!!periodic);
    h.node('vault-edit').classList.toggle('hidden', true);
    h.context.showPage('vault');
    assert.deepEqual(refreshes.splice(0), [false]);
    const native = visible => h.emit('window:visibility', visible);
    const dom = visible => {
      h.document.visibilityState = visible ? 'visible' : 'hidden';
      h.emit('visibilitychange');
    };
    for (const change of nativeHideFirst ? [native, dom] : [dom, native]) {
      change(false);
      assert.equal(h.timers.size, 0);
    }
    const [first, second] = nativeShowFirst ? [native, dom] : [dom, native];
    first(true);
    assert.equal(h.timers.size, 0);
    assert.deepEqual(refreshes, []);
    second(true);
    dom(true);
    native(true);
    assert.deepEqual(refreshes, [false]);
    assert.deepEqual([...h.timers.values()].map(t => t.ms).sort((a, b) => a - b), [1000, 2000, 15000]);
  }
});

test('the first restored frame shows sidebar text without finishing unrelated or foreground animations', () => {
  for (const nativeFirst of [false, true]) {
    const h = pollingHarness(), finished = [];
    const page = h.node('page-game');
    const entry = { animationName: 'page-in', finish() { finished.push('page'); } };
    const opacity = { transitionProperty: 'opacity', finish() { finished.push('opacity'); } };
    const unrelated = { animationName: 'reload-turn', transitionProperty: 'transform', finish: assert.fail };
    page.getAnimations = () => finished.includes('page') ? [unrelated] : [entry, unrelated];
    h.node('sidebar-content').getAnimations = () => finished.includes('opacity') ? [unrelated] : [opacity, unrelated];
    h.emit('window:visibility', true);
    assert.deepEqual(finished, []);
    h.document.visibilityState = 'hidden';
    h.emit('visibilitychange');
    h.emit('window:visibility', false);
    if (nativeFirst) h.emit('window:visibility', true);
    assert.deepEqual(finished, []);
    h.document.visibilityState = 'visible';
    h.emit('visibilitychange');
    assert.deepEqual(finished, ['page', 'opacity']);
    if (!nativeFirst) h.emit('window:visibility', true);
    assert.deepEqual(finished, ['page', 'opacity']);
    assert.equal(h.timers.size, 2);
  }
});

test('a delayed native restore or focus resumes the sidebar once without reviving a hidden window', async () => {
  const h = pollingHarness();
  h.context.IS_MAC = false;
  h.context.setImmediate = setImmediate;
  let minimized = true;
  const window = Object.assign(new EventEmitter(), {
    isVisible: () => true, isMinimized: () => minimized, isDestroyed: () => false,
    webContents: Object.assign(new EventEmitter(), { isDestroyed: () => false, send: h.emit }),
  });
  vm.runInContext(section(main, 'function trackWindowVisibility(', 'function createWindow('), h.context);
  h.context.trackWindowVisibility(window);
  window.webContents.emit('did-finish-load');
  window.emit('restore');
  minimized = false;
  await turn();
  assert.deepEqual(h.calls.splice(0), ['browser:state', 'cache:stats']);
  window.emit('focus');
  window.emit('show');
  assert.equal(h.calls.length, 0);
  minimized = true;
  window.emit('minimize');
  window.emit('restore');
  window.emit('minimize');
  await turn();
  assert.equal(h.timers.size, 0);
  minimized = false;
  window.emit('focus');
  assert.deepEqual(h.calls, ['browser:state', 'cache:stats']);
  assert.equal(h.timers.size, 2);
});

test('native hide and minimize stop sidebar polling even if the page reports visible', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = pollingHarness();
  Object.assign(h.context, { IS_MAC: true, setTimeout, clearTimeout });
  const window = new EventEmitter();
  const throttling = [];
  let visible = false, minimized = false;
  window.isVisible = () => visible;
  window.isMinimized = () => minimized;
  window.isDestroyed = () => false;
  window.webContents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, send: h.emit,
    setBackgroundThrottling: value => throttling.push(value),
  });
  vm.runInContext(section(main, 'function trackWindowVisibility(', 'function createWindow('), h.context);
  h.context.trackWindowVisibility(window);
  window.webContents.emit('did-finish-load');
  assert.deepEqual(throttling, [false]);
  assert.equal(h.timers.size, 0);
  visible = true;
  window.emit('show');
  window.emit('restore');
  h.emit('visibilitychange');
  assert.deepEqual(h.calls.splice(0), ['browser:state', 'cache:stats']);
  assert.deepEqual([...h.timers.values()].map(t => t.ms), [2000, 15000]);
  for (let i = 1; i <= 60; i++) {
    for (const timer of h.timers.values()) if ((i * 1000) % timer.ms === 0) timer.callback();
  }
  await turn();
  assert.equal(h.calls.filter(key => key === 'browser:state').length, 30);
  assert.equal(h.calls.filter(key => key === 'cache:stats').length, 4);
  h.calls.length = 0;
  minimized = true; window.emit('minimize');
  assert.equal(h.timers.size, 0);
  h.document.visibilityState = 'hidden'; h.emit('visibilitychange');
  minimized = false; window.emit('restore');
  assert.equal(h.timers.size, 0);
  h.document.visibilityState = 'visible'; h.emit('visibilitychange');
  assert.deepEqual(h.calls.splice(0), ['browser:state', 'cache:stats']);
  visible = false; window.emit('hide');
  t.mock.timers.tick(500);
  h.emit('visibilitychange');
  assert.equal(h.timers.size, 0);
  h.document.body.classList.toggle('mini-window-page', true);
  visible = true; window.emit('show');
  assert.equal(h.timers.size, 0);
  h.document.body.classList.toggle('mini-window-page', false);
  h.emit('window:mini:state', null);
  assert.deepEqual(h.calls, ['browser:state', 'cache:stats']);
  assert.equal(h.timers.size, 2);
  assert.deepEqual(throttling, [false]);
  window.webContents.emit('did-finish-load');
  assert.deepEqual(throttling, [false, false]);
});

test('macOS refreshes the minimized shell once without restarting sidebar queries', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = pollingHarness(), throttling = [];
  Object.assign(h.context, { IS_MAC: true, setTimeout, clearTimeout });
  let minimized = false;
  const window = Object.assign(new EventEmitter(), {
    isVisible: () => !minimized, isMinimized: () => minimized, isDestroyed: () => false,
    webContents: Object.assign(new EventEmitter(), {
      isDestroyed: () => false, send: h.emit,
      setBackgroundThrottling(value) {
        throttling.push(value);
        h.document.visibilityState = value ? 'hidden' : 'visible';
        h.emit('visibilitychange');
      },
    }),
  });
  vm.runInContext(section(main, 'function trackWindowVisibility(', 'function createWindow('), h.context);
  h.context.trackWindowVisibility(window);
  window.webContents.emit('did-finish-load');
  h.calls.length = 0;
  minimized = true;
  window.emit('minimize');
  window.emit('hide');
  t.mock.timers.tick(249);
  assert.deepEqual(throttling, [false]);
  t.mock.timers.tick(1);
  assert.deepEqual(throttling, [false, true, false]);
  t.mock.timers.tick(5000);
  assert.deepEqual(throttling.splice(0), [false, true, false]);
  assert.equal(h.timers.size, 0);
  assert.deepEqual(h.calls, []);

  minimized = false;
  window.emit('restore');
  window.emit('show');
  assert.deepEqual(h.calls, ['browser:state', 'cache:stats']);

  // A quick restore and second minimize must not inherit the first deadline.
  minimized = true;
  window.emit('minimize');
  t.mock.timers.tick(100);
  minimized = false;
  window.emit('restore');
  minimized = true;
  window.emit('minimize');
  t.mock.timers.tick(150);
  assert.deepEqual(throttling, []);
  t.mock.timers.tick(100);
  assert.deepEqual(throttling.splice(0), [true, false]);

  minimized = false;
  window.emit('restore');
  minimized = true;
  window.emit('minimize');
  window.emit('closed');
  t.mock.timers.tick(500);
  assert.deepEqual(throttling, []);
});

test('coalesces repeated UI probe clicks before IPC and allows retries after rejection', async () => {
  const h = uiHarness(), gate = deferred();
  h.context.api.invoke = channel => { h.calls.push(channel); return gate.promise; };
  const pending = [];
  for (let i = 0; i < 10; i++) {
    for (const target of ['a', 'b', 'c', 'd']) pending.push(h.context.runPing(target));
    pending.push(h.context.refreshNetworkStatus(false));
  }
  assert.equal(h.calls.filter(c => c === 'network:ping').length, 4);
  assert.equal(h.calls.filter(c => c === 'network:status').length, 1);
  gate.reject(new Error('fixture network failure')); await Promise.all(pending);
  assert.equal(Object.keys(h.context.pingTasks).length, 0); assert.equal(h.context.networkStatusTask, null);
  await h.context.runPing('a'); assert.equal(h.calls.filter(c => c === 'network:ping').length, 5);
});

test('shows a localized network failure and recovers the displayed IP on retry', async () => {
  const h = uiHarness();
  const feedback = [];
  h.context.setRuntime = (message, failed) => feedback.push([message, failed]);
  h.context.api.invoke = async () => ({ ip: '', error: 'net::ERR_TUNNEL_CONNECTION_FAILED' });
  await h.context.refreshNetworkStatus(true);
  assert.equal(h.node('network-ip').textContent, 'networkFailed');
  assert.equal(h.node('network-region').textContent, 'unknownRegion');
  assert.deepEqual(feedback.at(-1), ['networkFailed', true]);

  h.context.api.invoke = async () => ({ ip: '2001:db8::42' });
  await h.context.refreshNetworkStatus(true);
  assert.equal(h.node('network-ip').textContent, '2001:db8::42');
  assert.equal(h.node('network-region').textContent, 'unknownRegion');
  assert.deepEqual(feedback.at(-1), ['networkRefreshed', false]);
});

test('distinguishes HTTP failures, localized timeouts and successful retests', async () => {
  const h = uiHarness();
  const field = h.node('ping-a');
  for (const [response, label, style] of [
    [{ ok: false, status: 403, ms: 126 }, 'HTTP 403', 'failed'],
    [{ ok: false, status: 503, ms: 143 }, 'HTTP 503', 'failed'],
    [{ ok: false, timedOut: true, status: 0 }, 'pingTimeout', 'failed'],
    [{ ok: false, status: 0 }, 'pingFailed', 'failed'],
    [{ ok: true, status: 206, ms: 85 }, '85 ms', 'ok'],
  ]) {
    h.context.api.invoke = async () => response;
    await h.context.runPing('a');
    assert.equal(field.textContent, label);
    assert.equal(field.className, 'ping-value ' + style);
    assert.equal(field.dataset.i18n, label.startsWith('ping') ? label : undefined);
  }
});

function logHarness(options = {}) {
  const files = new Map(), counts = { stat: 0, append: 0, rename: 0 };
  const timers = new Map(), consoleLines = [];
  if (options.initial) files.set('/virtual/debug.log', options.initial);
  const context = vm.createContext({
    DEBUG_LOG: '/virtual/debug.log', debugLogTask: Promise.resolve(), debugLogSize: null,
    Buffer, Date, URL, console: { log(...parts) { consoleLines.push(parts.join(' ')); } },
    setTimeout(callback, delay) { timers.set(callback, delay); return callback; },
    clearTimeout(timer) { timers.delete(timer); },
    fs: { promises: {
      async stat(file) { counts.stat++; return { size: Buffer.byteLength(files.get(file) || '') }; },
      async appendFile(file, line) {
        counts.append++; if (options.beforeWrite) await options.beforeWrite(line, counts.append);
        files.set(file, (files.get(file) || '') + line);
      },
      async rename(from, to) { counts.rename++; files.set(to, files.get(from)); files.delete(from); },
    } },
  });
  vm.runInContext(section(main, 'function debugLog(', 'function loadGameNewsDiskCache('), context);
  return { context, counts, files, timers, consoleLines };
}

test('removes URL credentials, query strings and fragments from file and console logs', async () => {
  const h = logHarness();
  h.context.debugLog('game-frame-adapter', {
    href: 'https://fixture-user:fixture-password@osapi.dmm.com/gadgets/ifr?st=fixture-session#rpctoken=fixture-rpc',
    nested: { url: 'https://example.test/path?token=fixture-other' },
  });
  h.context.debugLog('failed at https://example.test/login?code=fixture-code#fixture-hash');
  await h.context.flushDebugLog();
  for (const output of [h.files.get('/virtual/debug.log'), h.consoleLines.join('\n')]) {
    assert.match(output, /https:\/\/osapi\.dmm\.com\/gadgets\/ifr/);
    assert.match(output, /https:\/\/example\.test\/path/);
    for (const secret of ['fixture-user', 'fixture-password', 'fixture-session', 'fixture-rpc', 'fixture-other', 'fixture-code', 'fixture-hash']) {
      assert.equal(output.includes(secret), false, secret);
    }
  }
});

test('writes logs asynchronously in order with a single initial file-size query', async () => {
  const gate = deferred(), h = logHarness({ beforeWrite: () => gate.promise });
  for (let i = 0; i < 100; i++) h.context.debugLog('fixture-' + i);
  assert.equal(h.counts.append, 0);
  let flushed = false; const pending = h.context.flushDebugLog().then(() => { flushed = true; });
  await turn(); assert.equal(h.counts.append, 1); assert.equal(flushed, false);
  gate.resolve(); await pending;
  const lines = h.files.get('/virtual/debug.log').trim().split('\n');
  assert.equal(lines.length, 100); assert.equal(h.counts.stat, 1);
  lines.forEach((line, i) => assert.ok(line.endsWith('fixture-' + i)));
  assert.equal(h.timers.size, 0);
});

test('does not extend the shutdown wait to include newly queued logs', async () => {
  const first = deferred(), later = deferred();
  const h = logHarness({ beforeWrite(_line, count) { return count === 1 ? first.promise : later.promise; } });
  h.context.debugLog('before-shutdown'); await turn();
  const pending = h.context.flushDebugLog();
  for (let i = 0; i < 20; i++) h.context.debugLog('after-shutdown-' + i);
  first.resolve(); await pending;
  assert.equal(h.files.get('/virtual/debug.log').trim().split('\n').length, 1);
  assert.equal(h.timers.size, 0);
  later.resolve(); await h.context.debugLogTask;
});

test('limits the log wait to two seconds even when the filesystem never responds', async () => {
  const h = logHarness({ beforeWrite() { return new Promise(() => {}); } });
  h.context.debugLog('stalled'); await turn();
  let finished = false;
  const pending = h.context.flushDebugLog().then(() => { finished = true; });
  await turn(); assert.equal(finished, false);
  const [[expire, delay]] = [...h.timers];
  assert.equal(delay, 2000);
  expire(); await pending;
  assert.equal(finished, true); assert.equal(h.timers.size, 0);
});

test('rotates logs before the next queued write and recovers after write failure', async () => {
  const h = logHarness({ initial: 'x'.repeat(2 * 1024 * 1024 + 1) });
  h.context.debugLog('new'); await h.context.flushDebugLog();
  assert.equal(h.counts.rename, 1); assert.ok(h.files.get('/virtual/debug.log').endsWith('new\n'));
  assert.equal(h.files.get('/virtual/debug.log.1').length, 2 * 1024 * 1024 + 1);
  const recover = logHarness({ beforeWrite(_line, count) { if (count === 1) throw new Error('fixture EIO'); } });
  recover.context.debugLog('failed'); recover.context.debugLog('recovered');
  await recover.context.flushDebugLog();
  assert.ok(recover.files.get('/virtual/debug.log').endsWith('recovered\n'));
});

test('flushes the real asynchronous file API into an isolated log before completion', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mtaigis-debug-log-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'debug.log');
  const context = vm.createContext({
    DEBUG_LOG: file, debugLogTask: Promise.resolve(), debugLogSize: null,
    Buffer, Date, fs, setTimeout, clearTimeout, console: { log() {} },
  });
  vm.runInContext(section(main, 'function debugLog(', 'function loadGameNewsDiskCache('), context);
  for (let i = 0; i < 20; i++) context.debugLog('fixture-' + i);
  await context.flushDebugLog();
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(lines.length, 20);
  lines.forEach((line, i) => assert.ok(line.endsWith('fixture-' + i)));
});

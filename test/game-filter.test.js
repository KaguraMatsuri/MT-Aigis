const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { DEFAULT_URL, isAdaptedPage } = require('../lib/navigation');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const containerSource = fs.readFileSync(path.join(root, 'resources/game-container-focus.js'), 'utf8');
const scrollSource = fs.readFileSync(path.join(root, 'resources/game-scroll.js'), 'utf8');

function section(start, end) {
  const first = main.indexOf(start), last = main.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return main.slice(first, last);
}

function container(url = 'https://osapi.dmm.com/gadgets/ifr') {
  const pending = [], widths = [], watched = new Map();
  let observe, scans = 0;
  function node(id) {
    const attributes = new Map(), styles = new Map();
    return {
      id, nodeType: 1, children: [], parentElement: null,
      style: {
        setProperty(key, value) {
          if (id === 'aigis' && key === 'width') widths.push(value);
          styles.set(key, value);
        },
        getPropertyValue(key) { return styles.get(key) || ''; },
      },
      hasAttribute(key) { return attributes.has(key); },
      getAttribute(key) { return attributes.get(key) || ''; },
      setAttribute(key, value) { attributes.set(key, value); },
    };
  }
  const html = node('html'), body = node('body'), wrapper = node('wrapper');
  const header = node('header'), footer = node('footer'), frame = node('aigis');
  const canvas = node('canvas'), dialog = node('aigis-input-dialog-div'), audio = node('audio'), communication = node('main_frame');
  frame.src = 'https://drc1bk94f7rq8.cloudfront.net/00/html/aigis_all.html';
  Object.defineProperty(frame, 'contentDocument', { get() { assert.fail('filtering the parent must not rewrite the game document'); } });
  body.parentElement = html; html.children = [body];
  wrapper.parentElement = body; footer.parentElement = body; body.children = [wrapper, footer];
  header.parentElement = wrapper; frame.parentElement = wrapper; wrapper.children = [header, frame];
  const frames = [frame];
  const context = vm.createContext({
    window: {}, location: { href: url }, URL, Node: { ELEMENT_NODE: 1 },
    document: { documentElement: html, body, querySelectorAll() { scans++; return frames; }, addEventListener() {} },
    MutationObserver: class {
      constructor(callback) { observe = callback; }
      observe(target, options) { watched.set(target, options); }
      disconnect() { watched.clear(); }
    },
    requestAnimationFrame(callback) { pending.push(callback); },
  });
  return {
    context, html, body, wrapper, header, footer, frame, frames, node, widths, gameNodes: [canvas, dialog, audio, communication],
    get scans() { return scans; },
    mutate(records) {
      const changes = records.filter(({ target = wrapper }) => {
        for (let parent = target; parent; parent = parent.parentElement) {
          const options = watched.get(parent);
          if (options?.childList && (target === parent || options.subtree)) return true;
        }
        return false;
      });
      if (changes.length) observe(changes);
    },
    flush() { for (const callback of pending.splice(0)) callback(); },
  };
}

function native(entryUrl = DEFAULT_URL) {
  const presentations = [], containerUpdates = [], visibility = [];
  const mainFrame = { url: entryUrl, framesInSubtree: [] };
  const view = {
    webContents: { mainFrame, getURL() { return mainFrame.url; }, isDestroyed() { return false; } },
    setVisible(value) { visibility.push(value); },
  };
  const context = vm.createContext({
    URL, gameView: view, gameContentReady: false, gameContentSize: null, gameContentEpoch: 0,
    gameViewLoadingMasked: true, gameViewFallbackHidden: false,
    currentConfig: { view: { scrollMode: 'system' }, telemetry: { consent: false } },
    clickerFrames: new Map(), clickerWarningAbort: null,
    stopGameClicker() {}, syncGameClicker() {}, installGameClicker() {},
    containerFocusSource: containerSource, scrollSource: 'fixture-scroll-source',
    getScrollLevel() { return 5; }, debugLog() {}, sendToRenderer() {}, startAnonymousUsage() { assert.fail(); },
    isGameUrl: isAdaptedPage,
    applyGamePresentation() { presentations.push(context.gameContentSize); return Promise.resolve(); },
  });
  vm.runInContext([
    section('function isGameContentFrame(', 'function createWindow('),
    section('function resetGameContent(', 'function applyGamePresentation('),
  ].join('\n'), context);
  const focusAllGameContainers = context.focusAllGameContainers;
  context.focusAllGameContainers = () => {
    containerUpdates.push(context.gameContentSize);
    return focusAllGameContainers();
  };
  function frame(size, options = {}) {
    const calls = [];
    return {
      url: options.url || 'https://drc1bk94f7rq8.cloudfront.net/00/html/aigis_all.html', calls,
      async executeJavaScript(code) {
        calls.push(code);
        if (code.includes('.setLevel(')) {
          if (options.gate) await options.gate;
          return { gameSize: size };
        }
        return options.container ? vm.runInContext(code, options.container.context) : null;
      },
    };
  }
  return { context, frame, mainFrame, presentations, containerUpdates, visibility };
}

test('filters only DOM outside the game iframe and configures its viewport using measured dimensions', async () => {
  const c = container(), n = native();
  n.context.gameContentSize = { width: 1280, height: 720 };
  const f = n.frame(null, { url: 'https://osapi.dmm.com/gadgets/ifr', container: c });
  const result = await n.context.focusGameContainer(f);
  assert.equal(result.focused, true);
  assert.equal(result.fresh, true);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(c.widths, ['1280px']);
  assert.equal(c.frame.style.getPropertyValue('width'), '1280px');
  assert.equal(c.frame.style.getPropertyValue('height'), '720px');
  assert.equal(c.body.style.getPropertyValue('width'), '1280px');
  assert.equal(c.header.style.getPropertyValue('display'), 'none');
  assert.equal(c.footer.style.getPropertyValue('display'), 'none');
  assert.deepEqual(c.wrapper.children, [c.header, c.frame]);
  for (const node of c.gameNodes) assert.equal(node.style.getPropertyValue('display'), '');
  n.context.resetGameContent();
  await n.context.focusGameContainer(f);
  assert.deepEqual(c.widths, ['1280px', '960px']);
  assert.equal(c.frame.style.getPropertyValue('width'), '960px');
  assert.equal(c.frame.style.getPropertyValue('height'), '640px');
});

test('ignores text-only changes and coalesces element changes without losing the current game size', async () => {
  const c = container(), n = native();
  n.context.gameContentSize = { width: 1100, height: 800 };
  await n.context.focusGameContainer(n.frame(null, { url: c.context.location.href, container: c }));
  const text = { nodeType: 3 }, element = { nodeType: 1 };
  const message = { addedNodes: [text], removedNodes: [text] };
  for (let i = 0; i < 12; i++) {
    c.mutate([message]);
    c.flush();
  }
  assert.equal(c.scans, 1);
  c.header.style.setProperty('display', 'block');
  c.mutate([message, { addedNodes: [text, element], removedNodes: [] }]);
  c.mutate([{ addedNodes: [element], removedNodes: [] }]);
  assert.equal(c.scans, 1);
  c.flush();
  assert.equal(c.scans, 2);
  assert.equal(c.header.style.getPropertyValue('display'), 'none');
  c.mutate([{ addedNodes: [], removedNodes: [element] }]);
  c.flush();
  assert.equal(c.scans, 3);
  assert.deepEqual(c.widths, ['1100px', '1100px', '1100px']);
});

test('hidden widgets do not rescan the container and replacing a game ancestor restarts discovery', async () => {
  const c = container(), n = native();
  n.context.gameContentSize = { width: 1100, height: 740 };
  await n.context.focusGameContainer(n.frame(null, { url: c.context.location.href, container: c }));
  const change = (target, addedNodes, removedNodes = []) => {
    c.mutate([{ target, addedNodes, removedNodes }]);
    c.flush();
  };
  for (let i = 0; i < 60; i++) change(i % 2 ? c.header : c.footer, [c.node('ticker')]);
  assert.equal(c.scans, 1);
  assert.deepEqual(c.widths, ['1100px']);
  const banner = c.node('banner');
  banner.parentElement = c.wrapper;
  c.wrapper.children.push(banner);
  change(c.wrapper, [banner]);
  assert.equal(banner.style.getPropertyValue('display'), 'none');
  assert.equal(c.scans, 2);

  const replacement = c.node('replacement'), nested = c.node('nested');
  replacement.parentElement = c.body;
  c.body.children = [replacement, c.footer];
  c.wrapper.parentElement = null;
  c.frames.length = 0;
  change(c.body, [replacement], [c.wrapper]);
  assert.equal(c.scans, 3);
  nested.parentElement = replacement;
  replacement.children.push(nested);
  change(replacement, [nested]);
  const frame = c.node('game2');
  frame.src = c.frame.src;
  frame.parentElement = nested;
  nested.children.push(frame);
  c.frames.push(frame);
  change(nested, [frame]);
  assert.equal(frame.style.getPropertyValue('width'), '1100px');
  assert.equal(frame.style.getPropertyValue('height'), '740px');
  assert.equal(c.scans, 5);
  change(c.wrapper, [c.node('detached')]);
  change(c.footer, [c.node('ticker')]);
  assert.equal(c.scans, 5);
  nested.children.length = 0;
  c.frames.length = 0;
  change(nested, [], [frame]);
  assert.equal(c.scans, 6);
  const next = c.node('game3');
  next.src = frame.src;
  next.parentElement = replacement;
  replacement.children.push(next);
  c.frames.push(next);
  change(replacement, [next]);
  assert.equal(next.style.getPropertyValue('height'), '740px');
  assert.equal(nested.style.getPropertyValue('display'), 'none');
});

test('filters the new DMM wrapper on load and sizes it from the playable canvas before reveal', async () => {
  const url = 'https://osapi.games.dmm.com/gadgets/ifr?fixture=1';
  const n = native(), c = container(url);
  const wrapper = n.frame(null, { url, container: c });
  n.mainFrame.framesInSubtree = [wrapper];
  await n.context.installGameFrameAdapter(wrapper);
  assert.equal(c.frame.style.getPropertyValue('width'), '960px');
  assert.equal(c.header.style.getPropertyValue('display'), 'none');
  assert.equal(wrapper.calls.length, 1);
  assert.equal(n.context.gameContentSize, null);

  await n.context.installGameFrameAdapter(n.frame({ width: 1000, height: 700 }));
  n.context.markGameContentReady();
  await new Promise(setImmediate);
  assert.equal(c.frame.style.getPropertyValue('width'), '1000px');
  assert.equal(c.frame.style.getPropertyValue('height'), '700px');
  assert.equal(c.body.style.getPropertyValue('overflow'), 'hidden');
  assert.deepEqual(n.visibility, [true]);

  const replacement = container(url);
  await n.context.installGameFrameAdapter(n.frame(null, { url, container: replacement }));
  assert.equal(replacement.frame.style.getPropertyValue('width'), '1000px');
  assert.equal(replacement.frame.style.getPropertyValue('height'), '700px');
});

test('leaves unrelated URLs and non-Aigis entry pages outside the new layout filter', async () => {
  const url = 'https://osapi.games.dmm.com/gadgets/ifr';
  const cases = [
    [DEFAULT_URL, 'https://osapi.games.dmm.com/gadgets/other'],
    [DEFAULT_URL, 'http://osapi.games.dmm.com/gadgets/ifr'],
    [DEFAULT_URL, 'https://osapi.games.dmm.com:8443/gadgets/ifr'],
    [DEFAULT_URL, 'https://osapi.games.dmm.com.example.test/gadgets/ifr'],
    ['https://play.games.dmm.com/game/other', url],
    ['https://accounts.dmm.com/service/login', url],
  ];
  for (const [entryUrl, wrapperUrl] of cases) {
    const n = native(entryUrl);
    const frame = n.frame(null, { url: wrapperUrl });
    n.mainFrame.framesInSubtree = [frame];
    await n.context.installGameFrameAdapter(frame);
    await n.context.focusAllGameContainers();
    assert.deepEqual(frame.calls, [], `${entryUrl} -> ${wrapperUrl}`);
  }
});

test('caches geometry from the playable frame and only refreshes presentation when its measured size changes', async () => {
  const n = native(), f = n.frame({ width: 1280, height: 720 });
  await n.context.installGameFrameAdapter(f);
  assert.deepEqual(JSON.parse(JSON.stringify(n.context.gameContentSize)), { width: 1280, height: 720 });
  assert.equal(f.calls.length, 1);
  assert.match(f.calls[0], /adapter\.setMode\("system"\)[\s\S]*await adapter\.whenReady\(\)/);
  assert.equal(n.presentations.length, 0);
  n.context.markGameContentReady(); await new Promise(setImmediate);
  assert.equal(n.presentations.length, 1);
  assert.equal(n.containerUpdates.length, 1);
  assert.equal(n.visibility.at(-1), true);
  await n.context.installGameFrameAdapter(f);
  assert.equal(n.presentations.length, 1);
  await n.context.installGameFrameAdapter(n.frame({ width: 1024, height: 768 }));
  assert.equal(n.presentations.length, 2);
  assert.equal(n.containerUpdates.length, 2);
});

test('waits inside the existing frame call before caching the initialized game size, and rejects abort geometry', async () => {
  for (const abort of [false, true]) {
    const n = native(), style = { setProperty() {}, getPropertyValue() { return ''; } };
    let width = 300, height = 150, reads = 0;
    const canvas = { tagName: 'CANVAS', isConnected: true, style, getBoundingClientRect() { reads++; return { width, height }; } };
    const listeners = new Map();
    const context = vm.createContext({
      Module: { canvas, postRun: [] },
      window: { scrollTo() {}, addEventListener(type, listener) { listeners.set(type, listener); }, removeEventListener() {} },
      document: { documentElement: { style }, body: { style }, getElementById(id) { return id === 'canvas' ? canvas : null; }, addEventListener() {} },
      location: new URL('https://drc1bk94f7rq8.cloudfront.net/00/html/aigis_all.html'),
    });
    const calls = [];
    const frame = {
      url: context.location.href,
      async executeJavaScript(code) { calls.push(code); return vm.runInContext(code, context); },
    };
    n.context.scrollSource = scrollSource;
    const pending = n.context.installGameFrameAdapter(frame);
    await new Promise(setImmediate);
    assert.equal(n.context.gameContentSize, null);
    assert.equal(calls.length, 1);
    assert.equal(reads, 0);
    if (abort) context.Module.onAbort();
    else {
      width = 960; height = 640;
      context.Module.calledRun = true;
      for (const callback of context.Module.postRun.splice(0).reverse()) callback();
    }
    await pending;
    const size = JSON.parse(JSON.stringify(n.context.gameContentSize));
    assert.deepEqual(size, abort ? null : { width: 960, height: 640 });
    assert.equal(reads, abort ? 0 : 1);
    assert.equal(calls.length, 1);
  }
});

function scrollSettings() {
  const n = native(), handlers = new Map();
  Object.assign(n.context, {
    ipcMain: { handle(name, handler) { handlers.set(name, handler); } },
    isWindowControlSender: () => true,
    store: { getStatus: () => ({ healthy: true }), save() {} },
    getScrollLevel: () => n.context.currentConfig.view.scrollLevel || 5,
    normalizeScrollLevel: level => level,
    normalizeScrollMode: mode => mode,
  });
  vm.runInContext([
    section('function setScrollLevel(', 'async function fetchThroughGameSession('),
    section("ipcMain.handle('scroll:set-level'", "ipcMain.handle('language:set'"),
  ].join('\n'), n.context);
  return { ...n, set: (key, value) => handlers.get('scroll:set-' + key)({}, value) };
}

test('sends committed scroll settings only to supported frames and leaves game initialization alone', async () => {
  const n = scrollSettings();
  const calls = [], applied = [];
  const adapter = { setMode(mode) { this.mode = mode; }, setLevel(level) { applied.push([this.mode, level]); } };
  function frame(url) {
    return { url, async executeJavaScript(code) {
      calls.push(url);
      return vm.runInNewContext(code, { window: { __MT_AIGIS_SCROLL__: adapter } });
    } };
  }
  const wrapper = frame('https://osapi.dmm.com/gadgets/ifr');
  const game = frame('https://drc1bk94f7rq8.cloudfront.net/00/html/aigis_all.html');
  const login = frame('https://accounts.dmm.com/login');
  n.mainFrame.framesInSubtree = [wrapper, game, login];
  for (const mode of ['adjusted', 'system']) {
    n.set('mode', mode);
    for (let level = 1; level <= 5; level++) {
      n.set('level', level);
      assert.deepEqual(applied.slice(-2), [[mode, level], [mode, level]]);
    }
  }
  await new Promise(setImmediate);
  assert.equal(calls.length, 24);
  assert.equal(applied.length, calls.length);
  assert.ok(!calls.includes(login.url));
  assert.equal(n.context.gameContentSize, null);
  n.context.store.save = () => { throw new Error('write failed'); };
  assert.throws(() => n.set('level', 1), /write failed/);
  assert.equal(calls.length, 24);
});

test('recovers a missing scroll adapter with the latest settings only in the original live frame', async () => {
  for (const action of ['same', 'closed', 'navigated', 'reset', 'replaced']) {
    const n = scrollSettings(), calls = [];
    let resolve;
    const frame = {
      url: 'https://drc1bk94f7rq8.cloudfront.net/00/html/aigis_all.html',
      isDestroyed: () => action === 'closed',
      async executeJavaScript(code) {
        calls.push(code);
        if (calls.length === 1) return new Promise(done => { resolve = done; });
        return null;
      },
    };
    n.mainFrame.framesInSubtree = [frame];
    n.set('level', 1);
    if (action === 'navigated') frame.url = 'https://accounts.dmm.com/login';
    if (action === 'reset') n.context.resetGameContent();
    if (action === 'replaced') n.context.gameView = {};
    n.context.currentConfig.view.scrollLevel = 4;
    resolve(false);
    await new Promise(setImmediate);
    assert.equal(calls.length, action === 'same' ? 2 : 1, action);
    if (action === 'same') {
      assert.match(calls[1], /fixture-scroll-source/);
      assert.match(calls[1], /adapter\.setLevel\(4\)/);
    }
  }
});

test('ignores unrelated or invalid canvas measurements and leaves login frames untouched', async () => {
  const n = native();
  const login = n.frame({ width: 300, height: 150 }, { url: 'https://accounts.dmm.com/login' });
  assert.equal(await n.context.installGameFrameAdapter(login), null);
  assert.equal(login.calls.length, 0);
  for (const size of [null, { width: 0, height: 640 }, { width: 960, height: Infinity }, { width: '960', height: 640 }]) {
    await n.context.installGameFrameAdapter(n.frame(size));
    assert.equal(n.context.gameContentSize, null);
  }
  await n.context.installGameFrameAdapter(n.frame({ width: 300, height: 150 }, { url: 'https://osapi.dmm.com/gadgets/ifr' }));
  assert.equal(n.context.gameContentSize, null);
});

test('discards measurements belonging to an old navigation or a replaced game view', async () => {
  for (const replaceView of [false, true]) {
    const n = native(); let resume;
    const gate = new Promise(resolve => { resume = resolve; });
    const pending = n.context.installGameFrameAdapter(n.frame({ width: 1280, height: 720 }, { gate }));
    await new Promise(setImmediate);
    if (replaceView) n.context.gameView = {};
    else n.context.resetGameContent();
    resume(); await pending;
    assert.equal(n.context.gameContentSize, null);
    assert.equal(n.presentations.length, 0);
  }
});

test('does not unmask a new page when an old presentation finishes late', async () => {
  const n = native(); let resume;
  n.context.applyGamePresentation = () => new Promise(resolve => { resume = resolve; });
  n.context.markGameContentReady();
  n.context.resetGameContent();
  n.context.gameContentReady = true;
  resume(); await new Promise(setImmediate);
  assert.equal(n.context.gameViewLoadingMasked, true);
  assert.equal(n.visibility.length, 0);
});

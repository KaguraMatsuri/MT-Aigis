const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8').replace(/\r\n/g, '\n');
const focus = fs.readFileSync(path.join(root, 'resources', 'game-focus.js'), 'utf8');
const sidebar = fs.readFileSync(path.join(root, 'ui', 'sidebar.js'), 'utf8');

function section(source, start, end) {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
}

function clock() {
  let now = 0, nextId = 0;
  const tasks = new Map();
  return {
    schedule(callback, delay = 0) { const id = ++nextId; tasks.set(id, { callback, at: now + delay }); return id; },
    cancel(id) { tasks.delete(id); },
    get pending() { return tasks.size; },
    get now() { return now; },
    advance(milliseconds) {
      const end = now + milliseconds;
      for (;;) {
        const candidate = [...tasks].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!candidate) break;
        tasks.delete(candidate[0]); now = candidate[1].at; candidate[1].callback(now);
      }
      now = end;
    },
  };
}

function game(width = 960, height = 660, options = {}) {
  const time = clock();
  let layouts = 0, styleWrites = 0, framePresent = true;
  function element(id) {
    const attrs = new Map(), styles = new Map(), listeners = new Map();
    return {
      id, children: [], parentElement: null,
      style: {
        setProperty(key, value) {
          styleWrites++;
          if (key === 'transform') layouts++;
          styles.set(key, value);
        },
        getPropertyValue(key) { return styles.get(key) || ''; },
      },
      hasAttribute(key) { return attrs.has(key); }, getAttribute(key) { return attrs.get(key) || ''; },
      setAttribute(key, value) { attrs.set(key, value); if (key === 'style' && !value) styles.clear(); },
      removeAttribute(key) { attrs.delete(key); },
      addEventListener(key, listener) { listeners.set(key, listener); }, removeEventListener(key) { listeners.delete(key); },
      get listenerCount() { return listeners.size; },
    };
  }
  const html = element('html'), body = element('body'), frame = element('game_frame');
  body.parentElement = html; html.children = [body]; frame.parentElement = body; body.children = [frame];
  frame.src = 'https://fixture.example/game';
  const resizeListeners = [];
  const window = {
    innerWidth: width, innerHeight: height,
    addEventListener(type, listener) { if (type === 'resize') resizeListeners.push(listener); },
    matchMedia() { return { matches: !!options.reducedMotion }; },
    getComputedStyle(node) { return { left: node.style.getPropertyValue('left'), top: node.style.getPropertyValue('top'), transform: node.style.getPropertyValue('transform') }; },
  };
  window.top = window;
  const context = vm.createContext({
    window,
    Date: { now: () => time.now },
    document: {
      body, documentElement: html,
      getElementById(id) { return id === 'game_frame' && framePresent ? frame : null; },
      querySelectorAll() { return [html, body, frame]; }, addEventListener() {},
    },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout: time.schedule, clearTimeout: time.cancel,
    requestAnimationFrame: callback => time.schedule(callback, 16), cancelAnimationFrame: time.cancel,
    location: { href: 'https://play.games.dmm.com/game/aigisc' },
  });
  vm.runInContext(focus, context);
  const api = window.__MT_GAME_FOCUS__;
  api.configure({ contentReady: true, userScale: 1, gameSize: options.gameSize });
  return {
    api, context, html, frame, time,
    resize(w, h) {
      if (window.innerWidth === w && window.innerHeight === h) return;
      window.innerWidth = w; window.innerHeight = h; resizeListeners.forEach(listener => listener());
    },
    showFrame(value) { framePresent = value; },
    get layouts() { return layouts; },
    get styleWrites() { return styleWrites; },
    get offset() {
      const match = frame.style.getPropertyValue('transform').match(/translate\(([-.\d]+)px, ([-.\d]+)px\)/);
      return [Number(match[1]), Number(match[2])];
    },
    get scale() { return Number(frame.style.getPropertyValue('transform').match(/scale\(([^)]+)\)/)?.[1]); },
  };
}

test('changes the game backdrop without animating the game frame', () => {
  for (const reducedMotion of [false, true]) {
    const h = game(960, 660, { reducedMotion });
    const transform = h.frame.style.getPropertyValue('transform');
    assert.equal(h.html.style.getPropertyValue('transition'), 'none');

    h.api.setTheme({ fill: '#f2f2f7' });
    assert.equal(h.html.style.getPropertyValue('background'), '#f2f2f7');
    assert.equal(h.html.style.getPropertyValue('transition'),
      reducedMotion ? 'none' : 'background-color 140ms ease-out');
    assert.equal(h.frame.style.getPropertyValue('transform'), transform);
    assert.equal(h.frame.style.getPropertyValue('transition'), '');

    h.api.restore();
    assert.equal(h.html.style.getPropertyValue('transition'), '');
    h.api.setTheme({ fill: '#101011' });
    assert.equal(h.html.style.getPropertyValue('transition'), 'none');
  }
});

function native(h, options = {}) {
  const handlers = new Map(), bounds = [], scripts = [];
  let size = [1320, 760], closed, minimize, minimized = false, destroyed = false, saves = 0;
  const execute = async code => {
    scripts.push(code);
    if (options.beforeExecute) await options.beforeExecute(code);
    const result = vm.runInContext(code, h.context);
    if (options.prepareGate && code.includes('.prepareViewportTransition(')) await options.prepareGate;
    return result;
  };
  const frame = { isDestroyed() { return destroyed; }, executeJavaScript: execute };
  const context = vm.createContext({
    IS_MAC: !!options.mac,
    SIDEBAR_OPEN_WIDTH: 360, SIDEBAR_CLOSED_WIDTH: 44, TOP_BAR_H: 48, BOTTOM_BAR_H: 52,
    SIDEBAR_TRANSITION_TIMEOUT: 600, sidebarTransition: null, sidebarTransitionSequence: 0,
    sidebarCollapsed: !!options.collapsed, sidebarTransitionActive: false, gameViewAttached: true,
    layoutPresentationTimer: null, overlayState: null, overlayView: null, overlayReady: null,
    miniWindowMode: null, miniWindowTask: null, gameBackgroundActivity: null, screenSession: null,
    gameContentReady: true, gameContentSize: options.gameSize || null, gameContentEpoch: 0, updatePrompt: null,
    currentConfig: { view: { sidebarCollapsed: !!options.collapsed } },
    clickerFrames: new Map(), clickerWarningAbort: null, stopGameClicker() {},
    mainWindow: {
      isDestroyed() { return destroyed; }, getContentSize() { return size; },
      webContents: { id: 1, isDestroyed: () => destroyed, invalidate() {} },
      on(event, callback) {
        if (event === 'closed') closed = callback;
        if (event === 'minimize') minimize = callback;
      },
      isMinimized() { return minimized; },
      minimize() { minimized = true; minimize(); },
      restore() { minimized = false; },
      close() { closed(); destroyed = true; },
    },
    gameView: {
      getBounds() { return bounds.at(-1) || { x: 0, y: 0, width: 0, height: 0 }; },
      setBounds(value) { bounds.push(value); h.resize(value.width, value.height); },
      webContents: {
        isDestroyed() { return destroyed; }, getURL() { return 'https://play.games.dmm.com/game/aigisc'; }, close() {},
        mainFrame: frame, executeJavaScript: execute,
      },
    },
    setImmediate: callback => h.time.schedule(callback, 0), setTimeout: h.time.schedule, clearTimeout: h.time.cancel,
    Date: { now: () => h.time.now },
    getZoomFactor() { return 1; }, gameFillColor() { return '#101011'; }, gameRingColor() { return 'rgba(255,255,255,0.16)'; },
    isGameUrl() { return true; }, debugLog() {}, sendToRenderer() {},
    store: { save() { saves++; if (options.saveError) throw options.saveError; } },
    stopAnonymousUsageForWindow() {}, resolveTelemetryConsentWaiters() {}, applyPreferredAppearance() {}, stopUnitScroll() {},
    ipcMain: { handle(name, callback) { handlers.set(name, callback); } },
  });
  vm.runInContext([
    section(main, 'function updateLayout(', 'function attachNavigationHandlers('),
    section(main, 'function applyGamePresentation(', 'function injectGameFocus('),
    section(main, 'function resetGameContent(', 'function markGameContentReady('),
    section(main, "ipcMain.handle('sidebar:transition-start'", "ipcMain.handle('scroll:set-level'"),
    section(main, "ipcMain.handle('sidebar:toggle'", "ipcMain.handle('cache:clear-cookies'"),
    section(main, "  mainWindow.on('minimize'", "  for (const eventName of ['restore', 'show']"),
    section(main, "  mainWindow.on('closed'", '\n\n  createGameView();'),
  ].join('\n'), context);
  return { context, handlers, bounds, scripts, setSize(w, h) { size = [w, h]; }, get saves() { return saves; } };
}

function keyboard(isMac = true) {
  let saves = 0;
  const context = vm.createContext({
    ZOOM_STEP: 0.1, ZOOM_MIN: 0.7, ZOOM_MAX: 2.5,
    IS_MAC: isMac,
    currentConfig: { view: { zoomFactor: 1 } }, store: { save() { saves++; } }, applyGamePresentation() {}, stopGameClicker() {},
  });
  vm.runInContext([
    section(main, 'function normalizeZoomFactor(', 'function normalizeScrollLevel('),
    section(main, 'function getZoomFactor(', 'function setLanguage('),
    section(main, 'function handleBeforeInputEvent(', 'function forwardNativeEditShortcut('),
  ].join('\n'), context);
  return { context, get saves() { return saves; } };
}

function sidebarUI(h, n, options = {}) {
  const nodes = new Map(), calls = [], errors = [];
  function node(id) {
    if (!nodes.has(id)) {
      const classes = new Set();
      if (options.collapsed && (id === 'sidebar' || id === 'body')) {
        classes.add(id === 'sidebar' ? 'collapsed' : 'sidebar-collapsed');
      }
      const listeners = new Map();
      nodes.set(id, {
        classList: {
          contains(key) { return classes.has(key); },
          toggle(key, value) { if (value) classes.add(key); else classes.delete(key); },
        },
        setAttribute(key, value) { this[key] = value; },
        addEventListener(type, callback) { listeners.set(type, callback); },
        removeEventListener(type) { listeners.delete(type); },
        get listenerCount() { return listeners.size; },
      });
    }
    return nodes.get(id);
  }
  const context = vm.createContext({
    sidebarTransitionTask: null,
    byId: node, document: { body: node('body') },
    window: { matchMedia() { return { matches: !!options.reducedMotion }; } },
    setTimeout: h.time.schedule, clearTimeout: h.time.cancel,
    t: key => key, errorText: error => error.message,
    setRuntime(message) { errors.push(message); }, refreshVault() {},
    api: {
      invoke(channel, state) {
        calls.push({ channel, state });
        return n.handlers.get(channel)({ sender: { id: 1 } }, state);
      },
    },
  });
  vm.runInContext(section(sidebar, '  function applySidebarState(', '  function syncMuteState('), context);
  n.context.sendToRenderer = (channel, payload) => {
    if (channel === 'sidebar:state') context.applySidebarState(payload.collapsed, false);
    if (channel === 'browser:error') errors.push(payload);
  };
  return { context, node, calls, errors };
}

async function finishSidebarAnimation(h, pending) {
  await new Promise(setImmediate);
  h.time.advance(300);
  await pending;
}

test('handles zoom shortcuts once per press and keeps keyDown repeats', () => {
  for (const [key, expected] of [['+', 1.1], ['-', 0.9], ['0', 1]]) {
    const h = keyboard();
    for (const type of ['keyDown', 'keyUp']) h.context.handleBeforeInputEvent({ preventDefault() {} }, { type, meta: true, key });
    assert.equal(h.context.getZoomFactor(), expected);
    assert.equal(h.saves, 1);
  }
  const h = keyboard();
  for (let i = 0; i < 3; i++) h.context.handleBeforeInputEvent({ preventDefault() {} }, { type: 'keyDown', meta: true, key: '+', isAutoRepeat: i > 0 });
  assert.equal(h.context.getZoomFactor(), 1.3);
  h.context.handleBeforeInputEvent({ preventDefault() { assert.fail(); } }, { type: 'keyDown', key: '+' });
  assert.equal(h.saves, 3);
  const windows = keyboard(false);
  const input = { type: 'keyDown', key: '+' };
  windows.context.handleBeforeInputEvent({ preventDefault() { assert.fail(); } }, { ...input, meta: true });
  windows.context.handleBeforeInputEvent({ preventDefault() { assert.fail(); } }, { ...input, control: true, alt: true });
  windows.context.handleBeforeInputEvent({ preventDefault() {} }, { ...input, control: true });
  assert.equal(windows.context.getZoomFactor(), 1.1);
});

test('fits representative viewport sizes without changing the zoom or aspect-ratio rules', () => {
  for (const [width, height] of [[900, 620], [1320, 760], [1920, 1080]]) {
    for (const sidebar of [360, 44]) {
      const h = game(width - sidebar, height - 100);
      const result = h.api.apply();
      assert.ok(result.rect.width <= width - sidebar + 1e-8 && result.rect.height <= height - 100 + 1e-8);
      assert.equal(result.rect.width / result.rect.height, 1.5);
      assert.ok(Math.abs(result.rect.left + result.rect.width / 2 - (width - sidebar) / 2) < 1);
      assert.ok(Math.abs(result.rect.top + result.rect.height / 2 - (height - 100) / 2) < 1);
    }
  }
  const h = game(540, 520);
  const enlarged = h.api.configure({ contentReady: true, userScale: 2.5 });
  assert.equal(enlarged.rect.width, 1350);
  assert.equal(enlarged.rect.height, 900);
  assert.equal(enlarged.rect.top, 0);
});

test('centers the screenshot viewport and keeps undersized game content centered on both axes', () => {
  const h = game(612, 520);
  assert.equal(h.api.apply().rect.top, 56);
  assert.equal(h.frame.style.getPropertyValue('top'), '0px');
  assert.deepEqual(h.offset, [0, 56]);
  const smaller = h.api.configure({ contentReady: true, userScale: 0.7 });
  assert.ok(Math.abs(smaller.rect.left + smaller.rect.width / 2 - 306) < 1);
  assert.ok(Math.abs(smaller.rect.top + smaller.rect.height / 2 - 260) < 1);
});

test('fits measured canvas dimensions and removes client drawing around the game', () => {
  const h = game(800, 600, { gameSize: { width: 1280, height: 720 } });
  const result = h.api.apply();
  assert.equal(result.scale, 0.625);
  assert.equal(result.rect.width, 800);
  assert.equal(result.rect.height, 450);
  assert.equal(result.rect.top, 75);
  assert.equal(h.frame.style.getPropertyValue('width'), '1280px');
  assert.equal(h.frame.style.getPropertyValue('height'), '720px');
  assert.equal(h.frame.style.getPropertyValue('outline'), 'none');
  assert.equal(h.frame.style.getPropertyValue('box-shadow'), 'none');
  h.api.configure({ contentReady: true, gameSize: { width: 0, height: 1 } });
  assert.equal(h.api.apply().rect.height, 450);
  h.api.configure({ contentReady: true, gameSize: null });
  assert.equal(h.frame.style.getPropertyValue('width'), '960px');
  assert.equal(h.frame.style.getPropertyValue('height'), '640px');
});

test('restoring an unchanged game keeps the current view and styles, but applies real size changes', () => {
  for (const mode of ['normal', 'collapsed', 'mini']) {
    const h = game(), n = native(h, { collapsed: mode === 'collapsed' });
    if (mode === 'mini') n.context.miniWindowMode = {};
    n.context.updateLayout(false);
    h.time.advance(100);
    const writes = h.styleWrites;
    n.setSize(0, 0);
    n.context.updateLayout();
    n.setSize(1320, 760);
    for (const reason of ['restore', 'show', 'restore']) n.context.updateLayout(false, reason);
    h.time.advance(100);
    assert.equal(n.bounds.length, 1, mode);
    assert.equal(h.styleWrites, writes, mode);
    n.setSize(1100, 640);
    n.context.updateLayout(false, 'restore');
    h.time.advance(100);
    assert.equal(n.bounds.length, 2);
    assert.equal(n.bounds.at(-1).width, 1100 - ({ normal: 360, collapsed: 44, mini: 0 })[mode]);
    assert.ok(h.styleWrites > writes);
  }
});

test('macOS keeps the live game surface through transient and repeated Dock resize events', () => {
  for (const mode of ['normal', 'collapsed', 'mini']) {
    const h = game(), n = native(h, { mac: true, collapsed: mode === 'collapsed' });
    if (mode === 'mini') n.context.miniWindowMode = {};
    n.context.updateLayout(false);
    h.time.advance(100);
    const writes = h.styleWrites;
    let pauses = 0;
    n.context.screenSession = { pause() { pauses++; } };
    n.context.mainWindow.minimize();
    assert.equal(pauses, 1);
    for (const [width, height] of [[1, 1], [1, 760], [1320, 48], [1320, 760]]) {
      n.setSize(width, height);
      n.context.updateLayout();
    }
    n.context.mainWindow.restore();
    n.context.updateLayout(false, 'restore');
    n.context.updateLayout(false);
    n.context.updateLayout(false, 'show');
    h.time.advance(100);
    assert.equal(n.bounds.length, 1, mode);
    assert.equal(h.styleWrites, writes, mode);

    n.setSize(1100, 640);
    n.context.updateLayout();
    h.time.advance(100);
    assert.equal(n.bounds.length, 2);
    assert.equal(n.bounds.at(-1).width, 1100 - ({ normal: 360, collapsed: 44, mini: 0 })[mode]);
    assert.ok(h.styleWrites > writes);
  }
});

test('only a macOS game restore requests a repaint without resubmitting its layout', () => {
  for (const mac of [true, false]) {
    const h = game(), n = native(h, { mac });
    let paints = 0;
    n.context.mainWindow.webContents.invalidate = () => { paints++; };
    n.context.updateLayout(false);
    h.time.advance(100);
    const writes = h.styleWrites;
    n.context.mainWindow.minimize();
    n.context.mainWindow.restore();
    n.context.updateLayout(false, 'restore');
    n.context.updateLayout(false, 'show');
    h.time.advance(100);
    assert.equal(paints, mac ? 1 : 0);
    assert.equal(h.styleWrites, writes);
    assert.equal(n.bounds.length, 1);
    n.context.gameContentReady = false;
    n.context.updateLayout(false, 'restore');
    assert.equal(paints, mac ? 1 : 0);
  }
});

test('passes cached canvas dimensions to presentation without reading child frames during resize', () => {
  const h = game(), n = native(h, { gameSize: { width: 1280, height: 720 } });
  n.context.mainWindow.webContents.mainFrame = { get framesInSubtree() { assert.fail('resize must not query frame geometry'); } };
  n.setSize(1160, 700); n.context.updateLayout(false); h.time.advance(20);
  assert.equal(h.frame.style.getPropertyValue('width'), '1280px');
  assert.equal(h.scale, 0.625);
  assert.deepEqual(h.offset, [0, 75]);
  n.context.mainWindow.close();
  assert.equal(n.context.gameContentSize, null);
  assert.equal(n.context.gameContentEpoch, 1);
});

test('updates vertical centering together with sidebar and zoom animations', async () => {
  const h = game(540, 520);
  assert.deepEqual(h.offset, [0, 80]);
  h.api.prepareViewportTransition(); h.resize(856, 520);
  assert.deepEqual(h.offset, [-210, 80]);
  const sidebar = h.api.beginViewportTransition({ width: 856, height: 520, duration: 200 });
  assert.match(h.frame.style.getPropertyValue('transition'), /^transform 200ms/);
  h.time.advance(32);
  assert.deepEqual(h.offset, [-52, 0]);
  h.time.advance(300); await sidebar; h.api.endViewportTransition();
  assert.deepEqual(h.offset, [0, 0]);
  assert.equal(h.frame.style.getPropertyValue('left'), 'calc(50% - 480px)');
  const zoom = h.api.configure({ contentReady: true, userScale: 0.7, animateScale: true, duration: 180 });
  assert.match(h.frame.style.getPropertyValue('transition'), /^transform 180ms/);
  h.time.advance(16);
  assert.deepEqual(h.offset, [0, 78]);
  h.time.advance(300); await zoom;
  assert.deepEqual(h.offset, [0, 78]);
});

test('keeps a single horizontal offset when a theme refresh overlaps a sidebar transition', async () => {
  const h = game(541, 520);
  h.api.prepareViewportTransition();
  h.resize(857, 520);
  h.api.setTheme({ fill: '#f2f2f7' });
  const pending = h.api.beginViewportTransition({ width: 857, height: 520, duration: 200 });
  h.time.advance(32);
  assert.equal(h.frame.style.getPropertyValue('left'), '0px');
  assert.deepEqual(h.offset, [-51.5, 0]);
  h.time.advance(300);
  await pending;
  h.api.endViewportTransition();
  assert.equal(h.frame.style.getPropertyValue('left'), 'calc(50% - 480px)');
  assert.deepEqual(h.offset, [0, 0]);
});

test('updates game scaling each frame during continuous native window resizing without per-frame IPC', (t) => {
  const h = game(), n = native(h);
  const before = h.layouts;
  const writesBefore = h.styleWrites;
  for (let i = 1; i <= 12; i++) {
    n.setSize(1320 - i * 20, 760); n.context.updateLayout(); h.time.advance(16);
    assert.equal(h.scale, (960 - i * 20) / 960);
  }
  assert.equal(n.scripts.length, 0);
  assert.equal(h.layouts - before, 12);
  assert.equal(h.styleWrites - writesBefore, 12);
  assert.equal(n.bounds.at(-1).width, 720);
  t.diagnostic(`12 resize frames: ${h.layouts - before} scale updates, ${n.scripts.length} presentation IPC calls`);
});

test('updates native bounds while the event loop is not advancing and merges presentation work', () => {
  const h = game(), n = native(h);
  n.context.setImmediate = () => assert.fail('native bounds must not wait for the Node event loop');
  for (let i = 1; i <= 20; i++) {
    n.setSize(1320 - i * 10, 760);
    n.context.updateLayout();
    assert.equal(n.bounds.at(-1).width, 960 - i * 10);
  }
  assert.equal(n.bounds.length, 20);
  assert.equal(n.scripts.length, 0);
  h.time.advance(89);
  assert.equal(n.scripts.length, 0);
  h.time.advance(1);
  assert.equal(n.scripts.length, 1);
  assert.equal(h.scale, 760 / 960);
});

test('coalesces resize bursts into one layout update using the latest viewport', () => {
  const h = game();
  const before = h.layouts;
  for (let i = 1; i <= 20; i++) h.resize(960 - i * 10, 660);
  assert.equal(h.time.pending, 1);
  h.time.advance(16);
  assert.equal(h.layouts - before, 1);
  assert.equal(h.scale, 760 / 960);
});

test('keeps ordinary sidebar animations and persists the target only when the toggle completes', async () => {
  const h = game(), n = native(h);
  const pending = n.handlers.get('sidebar:transition-start')({ sender: { id: 1 } }, 'collapse');
  await new Promise(setImmediate);
  assert.equal(n.context.sidebarCollapsed, true);
  assert.equal(n.context.currentConfig.view.sidebarCollapsed, false);
  assert.equal(n.saves, 0);
  assert.equal(n.bounds.at(-1).width, 1276);
  h.time.advance(300); await pending;
  await n.handlers.get('sidebar:toggle')({}, 'collapse');
  assert.equal(n.context.currentConfig.view.sidebarCollapsed, true);
  assert.equal(n.saves, 1);
  assert.equal(h.scale, 660 / 640);
});

test('minimizing on either side of a sidebar click settles the game before restore', async () => {
  for (const first of ['click', 'minimize']) {
    const h = game(960, 660), n = native(h);
    if (first === 'minimize') n.context.mainWindow.minimize();
    const pending = n.handlers.get('sidebar:transition-start')({ sender: { id: 1 } }, 'collapse');
    await new Promise(setImmediate);
    if (first === 'click') n.context.mainWindow.minimize();
    assert.equal(n.context.sidebarTransitionActive, false);
    assert.equal(n.bounds.at(-1).width, 1276);
    assert.equal(h.scale, 660 / 640);
    await pending;
    await n.handlers.get('sidebar:toggle')({}, 'collapse');
    h.time.advance(460);
    const writes = h.styleWrites;
    n.context.mainWindow.restore();
    n.context.updateLayout(false, 'restore');
    h.time.advance(320);
    assert.equal(h.styleWrites, writes);
    assert.equal(n.saves, 1);
  }
});

test('uses the current sidebar target and cancels old animation values when the window changes', async () => {
  for (const [collapsed, action, expected] of [[false, 'collapse', 1356], [true, 'expand', 1040]]) {
    const h = game(collapsed ? 1276 : 960, 660), n = native(h, { collapsed });
    const pending = n.handlers.get('sidebar:transition-start')({ sender: { id: 1 } }, action);
    await new Promise(setImmediate);
    n.setSize(1400, 800); n.context.updateLayout(false);
    assert.equal(n.bounds.at(-1).width, expected);
    assert.equal(n.context.sidebarTransitionActive, false);
    await pending;
    assert.equal(h.scale, Math.min(expected / 960, 700 / 640));
    h.time.advance(320);
    assert.equal(h.scale, Math.min(expected / 960, 700 / 640));
    await n.handlers.get('sidebar:toggle')({}, action);
    assert.equal(n.bounds.at(-1).width, expected);
  }
});

test('does not begin an outdated animation when the window resizes while preparation is pending', async () => {
  let resume;
  const prepareGate = new Promise(resolve => { resume = resolve; });
  const h = game(), n = native(h, { prepareGate });
  const pending = n.handlers.get('sidebar:transition-start')({ sender: { id: 1 } }, 'collapse');
  n.setSize(1400, 800); n.context.updateLayout(false); resume();
  assert.equal(await pending, false);
  assert.equal(n.bounds.at(-1).width, 1356);
  assert.equal(n.scripts.some(code => code.includes('.beginViewportTransition(')), false);
  assert.equal(h.scale, 700 / 640);
});

test('recomputes animation dimensions after asynchronous preparation', async () => {
  let resume;
  const prepareGate = new Promise(resolve => { resume = resolve; });
  const h = game(), n = native(h, { prepareGate });
  const pending = n.handlers.get('sidebar:transition-start')({ sender: { id: 1 } }, 'collapse');
  n.setSize(1400, 800); resume();
  await new Promise(setImmediate);
  assert.equal(n.bounds.at(-1).width, 1356);
  h.time.advance(32);
  assert.equal(h.scale, 700 / 640);
  h.time.advance(300); await pending;
});

test('discards a pending sidebar operation when its window closes and restores the saved layout state', async () => {
  let resume;
  const prepareGate = new Promise(resolve => { resume = resolve; });
  const h = game(), n = native(h, { prepareGate });
  const pending = n.handlers.get('sidebar:transition-start')({ sender: { id: 1 } }, 'collapse');
  n.context.mainWindow.close(); resume();
  assert.equal(await pending, false);
  assert.equal(n.context.sidebarTransitionActive, false);
  assert.equal(n.context.sidebarCollapsed, false);
  assert.equal(n.saves, 0);
});

test('lets a new zoom value interrupt a sidebar animation without being overwritten by queued frames', async () => {
  const h = game();
  h.api.prepareViewportTransition(); h.resize(1276, 660);
  const pending = h.api.beginViewportTransition({ width: 1276, height: 660, duration: 200 });
  h.api.configure({ contentReady: true, userScale: 1.1, animateScale: true, duration: 180 });
  assert.equal((await pending).cancelled, true);
  h.time.advance(320);
  assert.equal(h.scale, 660 / 640 * 1.1);
});

test('cancels a zoom animation when resizing and applies the current scale on the next frame', async () => {
  const h = game();
  const pending = h.api.configure({ contentReady: true, userScale: 1.1, animateScale: true, duration: 180 });
  h.resize(720, 660);
  assert.equal((await pending).cancelled, true);
  h.time.advance(16);
  assert.equal(h.scale, 0.75 * 1.1);
  assert.equal(h.frame.listenerCount, 0);
});

test('preserves reduced motion, loading and missing-frame behavior', async () => {
  const h = game(960, 660, { reducedMotion: true });
  h.api.prepareViewportTransition(); h.resize(1276, 660);
  const outcome = await h.api.beginViewportTransition({ width: 1276, height: 660, duration: 200 });
  assert.equal(outcome.animated, false); h.api.endViewportTransition();
  h.showFrame(false); assert.equal(h.api.apply().reason, 'element-not-found');
  h.showFrame(true); assert.equal(h.api.configure({ contentReady: false }).reason, 'game-content-loading');
});

test('cancels a scheduled resize when restoring original page styles', () => {
  const h = game();
  h.resize(720, 660); h.api.restore();
  const layouts = h.layouts;
  h.time.advance(100);
  assert.equal(h.layouts, layouts);
  assert.equal(h.time.pending, 0);
});

test('releases the sidebar and allows expansion when game preparation never completes', async () => {
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  let first = true;
  const h = game(), n = native(h, { beforeExecute(code) {
    if (first && code.includes('.prepareViewportTransition(')) { first = false; return gate; }
  } }), ui = sidebarUI(h, n);
  const collapse = ui.context.toggleSidebar();
  await new Promise(setImmediate);
  h.time.advance(599); await new Promise(setImmediate);
  assert.equal(ui.context.toggleSidebar(), collapse);
  h.time.advance(1); await collapse;
  assert.equal(ui.context.sidebarTransitionTask, null);
  assert.equal(n.context.sidebarTransitionActive, false);
  assert.equal(n.bounds.at(-1).width, 1276);

  const expand = ui.context.toggleSidebar();
  await finishSidebarAnimation(h, expand);
  assert.equal(ui.node('sidebar').classList.contains('collapsed'), false);
  assert.equal(ui.node('btn-toggle-sidebar')['aria-expanded'], 'true');
  assert.equal(n.bounds.at(-1).width, 960);
  const layouts = h.layouts;
  resume(); await new Promise(setImmediate);
  assert.equal(h.layouts, layouts);
  assert.equal(h.time.pending, 0);
  assert.equal(ui.node('sidebar').listenerCount, 0);
});

test('completes sidebar state when the game animation or its cleanup is unresponsive', async () => {
  for (const method of ['.beginViewportTransition(', '.endViewportTransition(']) {
    const h = game(), n = native(h, { beforeExecute(code) {
      if (code.includes(method)) return new Promise(() => {});
    } }), ui = sidebarUI(h, n);
    const collapse = ui.context.toggleSidebar();
    await new Promise(setImmediate);
    h.time.advance(method.includes('begin') ? 600 : 300);
    await collapse;
    assert.equal(ui.context.sidebarTransitionTask, null);
    assert.equal(n.context.sidebarTransitionActive, false);
    assert.equal(n.context.currentConfig.view.sidebarCollapsed, true);
    const expand = ui.context.toggleSidebar();
    await new Promise(setImmediate);
    h.time.advance(method.includes('begin') ? 600 : 300);
    await expand;
    assert.equal(ui.node('sidebar').classList.contains('collapsed'), false);
    assert.equal(n.bounds.at(-1).width, 960);
    assert.equal(h.time.pending, 0);
  }
});

test('ignores old animation scripts delivered during a newer sidebar transition', async () => {
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  let first = true;
  const h = game(), n = native(h, { beforeExecute(code) {
    if (first && code.includes('.beginViewportTransition(')) { first = false; return gate; }
  } }), ui = sidebarUI(h, n);
  const collapse = ui.context.toggleSidebar();
  await new Promise(setImmediate); h.time.advance(600); await collapse;
  const expand = ui.context.toggleSidebar();
  await new Promise(setImmediate);
  const layouts = h.layouts;
  resume(); await new Promise(setImmediate);
  assert.equal(h.layouts, layouts);
  h.time.advance(300); await expand;
  assert.equal(h.scale, 1);
  assert.equal(n.bounds.at(-1).width, 960);
  assert.equal(h.time.pending, 0);
});

test('does not let late cleanup cancel a newer sidebar animation', async () => {
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  let first = true;
  const h = game(), n = native(h, { beforeExecute(code) {
    if (first && code.includes('.endViewportTransition(')) { first = false; return gate; }
  } }), ui = sidebarUI(h, n);
  await finishSidebarAnimation(h, ui.context.toggleSidebar());
  const expand = ui.context.toggleSidebar(); await new Promise(setImmediate);
  const layouts = h.layouts;
  resume(); await new Promise(setImmediate);
  assert.equal(h.layouts, layouts);
  h.time.advance(300); await expand;
  assert.equal(h.scale, 1);
  assert.equal(h.time.pending, 0);
});

test('cleans sidebar layout and reports save failures without disabling the next click', async () => {
  const h = game(), n = native(h), ui = sidebarUI(h, n);
  await finishSidebarAnimation(h, ui.context.toggleSidebar());
  n.context.store.save = () => { throw new Error('fixture EACCES'); };
  await finishSidebarAnimation(h, ui.context.toggleSidebar());
  assert.equal(ui.node('sidebar').classList.contains('collapsed'), false);
  assert.equal(n.context.sidebarTransitionActive, false);
  assert.equal(ui.context.sidebarTransitionTask, null);
  assert.equal(n.bounds.at(-1).width, 960);
  assert.equal(h.scale, 1);
  assert.deepEqual(ui.errors, ['fixture EACCES']);
  await finishSidebarAnimation(h, ui.context.toggleSidebar());
  assert.equal(n.bounds.at(-1).width, 1276);
  assert.equal(ui.context.sidebarTransitionTask, null);
});

test('keeps normal and reduced-motion sidebar cycles bounded without per-frame IPC', async (t) => {
  for (const reducedMotion of [false, true]) {
    const h = game(960, 660, { reducedMotion }), n = native(h), ui = sidebarUI(h, n, { reducedMotion });
    for (let i = 0; i < 20; i++) {
      const pending = ui.context.toggleSidebar();
      assert.equal(ui.context.toggleSidebar(), pending);
      await finishSidebarAnimation(h, pending);
      assert.equal(h.time.pending, 0);
      assert.equal(ui.node('sidebar').listenerCount, 0);
    }
    assert.equal(ui.calls.length, 40);
    assert.equal(n.scripts.length, 60);
    assert.equal(n.saves, 20);
    assert.equal(ui.node('sidebar').classList.contains('collapsed'), false);
    t.diagnostic(`${reducedMotion ? 'reduced motion' : 'normal'}: 20 toggles, 40 IPC calls, 60 scripts, 20 saves, 0 remaining timers/listeners`);
  }
});

test('cleans an expired sidebar animation when window resizing interrupts its finalization', async () => {
  const h = game(), n = native(h, { beforeExecute(code) {
    if (code.includes('.beginViewportTransition(')) return new Promise(() => {});
  } });
  const pending = n.handlers.get('sidebar:transition-start')({ sender: { id: 1 } }, 'collapse');
  await new Promise(setImmediate);
  h.time.advance(600); await pending;
  n.setSize(1400, 800); n.context.updateLayout(false);
  await new Promise(setImmediate);
  await n.handlers.get('sidebar:toggle')({}, 'collapse');
  h.time.advance(100); await new Promise(setImmediate);
  const layouts = h.layouts;
  n.setSize(1440, 820); n.context.updateLayout(false);
  h.time.advance(16);
  assert.ok(h.layouts > layouts);
  assert.equal(n.bounds.at(-1).width, 1396);
});

test('rejects delayed preparation after game navigation instead of animating a replaced frame', async () => {
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  const h = game(), n = native(h, { beforeExecute(code) {
    if (code.includes('.prepareViewportTransition(')) return gate;
  } });
  const pending = n.handlers.get('sidebar:transition-start')({ sender: { id: 1 } }, 'collapse');
  n.context.resetGameContent();
  n.context.gameView.webContents.mainFrame.detached = true;
  resume();
  assert.equal(await pending, false);
  assert.equal(n.scripts.some(code => code.includes('.beginViewportTransition(')), false);
  await n.handlers.get('sidebar:toggle')({}, 'collapse');
  assert.equal(n.context.sidebarTransitionActive, false);
  assert.equal(n.bounds.at(-1).width, 1276);
  assert.equal(h.time.pending, 0);
});

test('handles rejected IPC responses through the existing error display and releases the click lock', async () => {
  const h = game(), n = native(h), ui = sidebarUI(h, n, { reducedMotion: true });
  n.handlers.set('sidebar:transition-start', async () => { throw new Error('fixture preparation error'); });
  n.handlers.set('sidebar:toggle', async () => { throw new Error('fixture completion error'); });
  await ui.context.toggleSidebar();
  assert.equal(ui.context.sidebarTransitionTask, null);
  assert.deepEqual(ui.errors, ['fixture completion error']);
  await ui.context.toggleSidebar();
  assert.equal(ui.node('sidebar').classList.contains('collapsed'), false);
  assert.equal(ui.context.sidebarTransitionTask, null);
  assert.equal(h.time.pending, 0);
});

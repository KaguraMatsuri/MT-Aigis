const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const test = require('node:test');
const vm = require('node:vm');
const helpers = require('../lib/update-notification');
const targets = require('../lib/update-targets');

const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const sidebar = fs.readFileSync(path.join(__dirname, '..', 'ui', 'sidebar.js'), 'utf8');
const manifestUrl = 'https://github.com/KaguraMatsuri/MT-Aigis/releases/latest/download/latest-mac.yml';
const releaseUrl = 'https://api.github.com/repos/KaguraMatsuri/MT-Aigis/releases/latest';
const installer = Buffer.from('fixture installer');

function section(source, start, end) {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, start);
  return source.slice(first, last);
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function turn() {
  await new Promise(setImmediate);
  await new Promise(setImmediate);
}

function manifestText(version = '1.3.0') {
  return `version: ${version}\nfiles:\n  - url: https://github.com/KaguraMatsuri/MT-Aigis/releases/latest/download/MT-Aigis-1.3.0-arm64.dmg\n    sha512: ${crypto.createHash('sha512').update(installer).digest('base64')}\n    size: ${installer.length}\n`;
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mtaigis-update-lifecycle-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const events = [], timers = [], handlers = new Map(), listeners = new Map();
  const counts = { manifest: 0, release: 0, download: 0, close: 0, quit: 0, save: 0, flush: 0, cookieFlush: 0 };
  const context = vm.createContext({
    URL, Buffer, Readable, pipeline, crypto, fs, path, os, process, AbortController, AbortSignal, Date,
    ...helpers, ...targets,
    UPDATE_TARGET: 'mac-arm64', GITHUB_RELEASE_API_URL: releaseUrl, CHROME_UA: 'fixture',
    updateState: {}, updateMessage: null, updateDownloadTask: null, updatePrompt: null, updateProgressFallback: false,
    overlayState: null, overlayReady: null,
    miniWindowMode: null, miniWindowTask: null, gameBackgroundActivity: null,
    gameViewFallbackHidden: false, gameViewAttached: true, sidebarTransitionActive: false,
    sidebarCollapsed: false, layoutPresentationTimer: null, quitAfterFlush: false,
    quitFlushComplete: false, sessionFlushTimer: null, sessionFlushTask: null, temporaryProfile: false,
    clickerWarningAbort: null, currentConfig: { view: { sidebarCollapsed: false }, session: { cookies: [] } },
    effectiveLanguage: () => 'en', appText: key => key, waitForTelemetryConsent: async () => true,
    ensureOverlayView: async () => true, applyOverlayBounds: () => true, syncGameClicker: async () => {},
    applyPreferredAppearance() {},
    syncGameViewVisibility() {}, stopGameClicker() {}, stopAnonymousUsageForWindow() {},
    resolveTelemetryConsentWaiters() {}, resetGameContent() {}, cancelSidebarTransition() {},
    async flushDebugLog() { events.push({ channel: 'logs-flushed' }); },
    debugLog() {}, trustedGameNewsUrl: url => url || '',
    sendToRenderer(channel, value) { events.push({ channel, value }); listeners.get(channel)?.(value); },
    setTimeout(callback, delay) { const timer = { callback, delay, active: true }; timers.push(timer); return timer; },
    clearTimeout(timer) { if (timer) timer.active = false; },
    ipcMain: { handle(channel, handler) { handlers.set(channel, handler); } },
    async fetch(url) {
      if (url === manifestUrl) {
        counts.manifest++;
        return { ok: true, status: 200, url: manifestUrl, text: async () => manifestText() };
      }
      if (url === releaseUrl) {
        counts.release++;
        return { ok: true, status: 200, json: async () => ({ tag_name: 'v1.3.0' }) };
      }
      assert.match(url, /\/releases\/download\/v1\.3\.0\/MT-Aigis-1\.3\.0-arm64\.dmg$/);
      counts.download++;
      return {
        ok: true, status: 200, headers: { get: () => String(installer.length) },
        body: new ReadableStream({ start(controller) { controller.enqueue(installer); controller.close(); } }),
      };
    },
  });
  context.app = {
    isPackaged: true, getVersion: () => '1.2.0', getPath: () => path.join(root, 'downloads'),
    quit() { counts.quit++; }, on(name, listener) { if (name === 'before-quit') context.beforeQuit = listener; },
  };
  context.mainWindow = {
    isDestroyed: () => false, webContents: { id: 1, focus() {} }, contentView: { addChildView() {} },
    close() { counts.close++; },
  };
  context.overlayView = {
    setVisible() {},
    webContents: { id: 2, isDestroyed: () => false, focus() {}, close() {},
      send(channel, value) { events.push({ channel, value }); } },
  };
  context.gameView = { webContents: { isDestroyed: () => false, close() { events.push({ channel: 'game-closed' }); },
    session: {
      flushStorageData() { counts.flush++; events.push({ channel: 'storage-flushed' }); },
      cookies: { async get() { return [{ name: 'fixture', value: 'synthetic', domain: '.dmm.com' }]; },
        async flushStore() { counts.cookieFlush++; } },
    } } };
  context.store = { getStatus: () => ({ healthy: true }), save() { counts.save++; events.push({ channel: 'config-saved' }); } };
  context.shell = { async openPath() { return ''; } };
  vm.runInContext(section(main, 'function setUpdateState(', 'function isGameContentFrame('), context);
  vm.runInContext(section(main, 'function normalizeOverlayState(', 'function applyOverlayBounds(') +
    section(main, 'async function showOverlay(', 'function updateLayout('), context);
  vm.runInContext(section(main, "ipcMain.handle('native-overlay:open',", "ipcMain.handle('native-overlay:clicker-respond',"), context);
  vm.runInContext(section(main, "ipcMain.handle('update:check',", 'function writeClipboardText('), context);
  const closed = main.match(/mainWindow\.on\('closed', \(\) => \{([\s\S]*?)\n  \}\);/);
  assert.ok(closed);
  vm.runInContext(`function closeHandler() {${closed[1]}}\n` +
    section(main, 'function flushSessionData(', 'async function restoreAuthCookies(') +
    main.slice(main.indexOf("app.on('before-quit',")), context);
  return { context, root, counts, events, timers, handlers, listeners };
}

function useNativeOverlayLifecycle({ context, events }) {
  const removed = [];
  context.mainWindow.contentView.removeChildView = view => removed.push(view);
  context.__dirname = path.join(__dirname, '..');
  context.overlayView = null;
  context.WebContentsView = class {
    constructor() {
      let destroyed = false;
      this.webContents = Object.assign(new EventEmitter(), {
        id: 2, isDestroyed: () => destroyed, focus() {}, setWindowOpenHandler() {}, async loadFile() {},
        send(channel, value) { events.push({ channel, value }); },
        close() { destroyed = true; this.emit('destroyed'); },
      });
    }
    setBackgroundColor() {}
    setVisible() {}
  };
  vm.runInContext(section(main, 'function ensureOverlayView(', 'async function showOverlay('), context);
  return removed;
}

test('keeps the update prompt when a previously opened news request returns late', async t => {
  const h = fixture(t), c = h.context, news = deferred();
  c.currentGameNewsUrl = ''; c.currentLanguage = 'en'; c.t = key => key;
  c.api = {
    on(channel, listener) { h.listeners.set(channel, listener); },
    invoke(channel, payload) {
      if (channel === 'game-news:detail') return news.promise;
      return Promise.resolve(h.handlers.get(channel)({ sender: { id: 1 } }, payload));
    },
  };
  const closeListener = sidebar.match(/  api\.on\('native-overlay:closed',[^\n]+/);
  assert.ok(closeListener);
  vm.runInContext(section(sidebar, '  function showGameNewsDetail(', '  function refreshGameNews(') + closeListener[0], c);
  c.showGameNewsDetail({ url: 'https://fixture.invalid/news', title: 'fixture news' });
  await turn(); assert.equal(c.overlayState.kind, 'game-news');
  const pending = c.checkForUpdates(); await turn();
  assert.equal(c.overlayState.kind, 'app-update'); assert.equal(c.currentGameNewsUrl, '');
  news.resolve({ url: 'https://fixture.invalid/news', title: 'late news', body: 'fixture' }); await turn();
  assert.equal(c.overlayState.kind, 'app-update');
  assert.equal(h.handlers.get('native-overlay:update')({ sender: { id: 1 } }, { kind: 'game-news', body: 'late' }), false);
  assert.equal(await c.showOverlay({ kind: 'game-news' }), false);
  assert.equal(await c.showOverlay({ kind: 'clicker-consent' }), false);
  assert.equal(c.checkForUpdates(), pending); assert.equal(h.counts.manifest, 1);
  assert.equal(h.handlers.get('native-overlay:close')({ sender: { id: 2 } }), true);
  assert.equal((await pending).status, 'deferred'); assert.equal(c.updateDownloadTask, null); assert.equal(c.updatePrompt, null);
  assert.equal(await c.showOverlay({ kind: 'game-news' }), true);
  c.closeOverlay();
  const retried = c.checkForUpdates(); await turn();
  assert.equal(h.counts.manifest, 2); c.resolveUpdatePrompt('later'); await retried;
});

test('prevents an already loading news overlay from reclaiming the update prompt', async t => {
  const h = fixture(t), c = h.context, ready = deferred();
  c.ensureOverlayView = () => ready.promise;
  const news = c.showOverlay({ kind: 'game-news' });
  c.ensureOverlayView = async () => true;
  const pending = c.checkForUpdates(); await turn();
  assert.equal(c.overlayState.kind, 'app-update');
  ready.resolve(true); assert.equal(await news, false); assert.equal(c.overlayState.kind, 'app-update');
  c.resolveUpdatePrompt('later'); await pending;
});

test('shows download progress and verification in the update overlay before opening the installer', async t => {
  const h = fixture(t), c = h.context, fetch = c.fetch, gate = deferred();
  c.fetch = async url => {
    if (url !== manifestUrl && url !== releaseUrl) await gate.promise;
    return fetch(url);
  };
  const pending = c.checkForUpdates();
  await turn();
  assert.equal(h.handlers.get('native-overlay:update-respond')({ sender: { id: 2 } }, 'install'), true);
  await turn();
  assert.equal(c.overlayState.kind, 'app-update-progress');
  assert.equal(c.overlayState.body, 'updatePreparing');
  assert.equal(c.overlayState.progress, null);
  assert.equal(await c.showOverlay({ kind: 'game-news' }), false);
  assert.equal(h.handlers.get('native-overlay:open')({ sender: { id: 1 } }, { kind: 'app-update-progress' }), false);
  gate.resolve();
  assert.equal((await pending).status, 'opened');
  const stages = h.events.filter(event => event.channel === 'native-overlay:state' && event.value.kind === 'app-update-progress').map(event => event.value);
  assert.deepEqual(stages.map(state => [state.body, state.progress]), [
    ['updatePreparing', null],
    ['updateDownloadingPercent', 99],
    ['updateVerifying', null],
    ['updateOpening', 100],
    ['updateOpened', 100],
  ]);
  assert.equal(h.counts.download, 1);
});

test('can hide the progress overlay while the same download finishes', async t => {
  const h = fixture(t), c = h.context, fetch = c.fetch, gate = deferred();
  c.fetch = async url => {
    if (url !== manifestUrl && url !== releaseUrl) await gate.promise;
    return fetch(url);
  };
  const pending = c.checkForUpdates();
  await turn();
  c.resolveUpdatePrompt('install');
  await turn();
  assert.equal(c.overlayState.kind, 'app-update-progress');
  assert.equal(h.handlers.get('native-overlay:close')({ sender: { id: 2 } }), true);
  assert.equal(c.overlayState, null);
  assert.equal(c.checkForUpdates(), pending);
  gate.resolve();
  assert.equal((await pending).status, 'opened');
  assert.equal(c.overlayState, null);
  assert.equal(h.counts.download, 1);
  assert.ok(h.events.some(event => event.channel === 'update:state' && event.value.status === 'verifying'));
});

test('uses the update notice and awaits confirmation before starting the development preview', async t => {
  const h = fixture(t), c = h.context;
  c.app.isPackaged = false;
  c.app.commandLine = { hasSwitch: name => name === 'preview-update-progress' };
  c.shell.openPath = () => assert.fail('Preview must not open an installer');
  const pending = c.checkForUpdates();
  assert.equal(c.updateState.status, 'checking');
  assert.equal(c.overlayState, null);
  h.timers[0].callback();
  await turn();
  assert.equal(c.overlayState.kind, 'app-update');
  assert.equal(c.overlayState.title, 'updatePreviewOffer');
  assert.equal(c.overlayState.date, 'v1.2.1');
  assert.equal(c.overlayState.visitLabel, 'updatePromptDownload');
  assert.equal(c.updateState.status, 'available');
  assert.equal(h.timers.length, 1);
  assert.equal(h.handlers.get('native-overlay:update-respond')({ sender: { id: 2 } }, 'install'), true);
  await turn();
  assert.equal(c.overlayState.title, 'updatePreviewTitle');
  assert.equal(c.overlayState.body, 'updatePreparing');
  for (let index = 1; index < 23; index++) {
    h.timers[index].callback();
    await turn();
  }
  assert.equal((await pending).status, 'preview-complete');
  assert.equal(c.overlayState.progress, 100);
  assert.equal(c.overlayState.body, 'updatePreviewFinished');
  assert.equal(c.overlayState.closeLabel, 'updateProgressClose');
  assert.ok(h.events.some(event => event.value?.kind === 'app-update-progress' && event.value.progress === 50));
  assert.equal(h.counts.manifest + h.counts.release + h.counts.download + h.counts.quit, 0);
});

test('postpones a preview update without starting download progress', async t => {
  const h = fixture(t), c = h.context;
  c.app.isPackaged = false;
  c.app.commandLine = { hasSwitch: name => name === 'preview-update-progress' };
  const pending = c.checkForUpdates();
  h.timers[0].callback();
  await turn();
  assert.equal(h.handlers.get('native-overlay:update-respond')({ sender: { id: 2 } }, 'later'), true);
  assert.equal((await pending).status, 'deferred');
  assert.equal(c.overlayState, null);
  assert.equal(h.timers.length, 1);
  assert.equal(h.counts.manifest + h.counts.release + h.counts.download + h.counts.quit, 0);
});

test('continues into renderer progress when the native overlay fails to load', async t => {
  const h = fixture(t), c = h.context, fetch = c.fetch, gate = deferred();
  c.ensureOverlayView = async () => false;
  c.fetch = async url => {
    if (url !== manifestUrl && url !== releaseUrl) await gate.promise;
    return fetch(url);
  };
  const pending = c.checkForUpdates();
  await turn();
  assert.equal(c.updatePrompt.surface, 'renderer');
  assert.equal(h.handlers.get('update:respond')({ sender: { id: 1 } }, 'install'), true);
  await turn();
  assert.equal(c.gameViewFallbackHidden, true);
  assert.equal(await c.showOverlay({ kind: 'game-news' }), false);
  assert.equal(h.events.filter(event => event.channel === 'update:progress').at(-1).value.body, 'updatePreparing');
  gate.resolve();
  assert.equal((await pending).status, 'opened');
  const progress = h.events.filter(event => event.channel === 'update:progress').map(event => event.value);
  assert.deepEqual(progress.map(state => [state.body, state.progress]), [
    ['updatePreparing', null],
    ['updateDownloadingPercent', 99],
    ['updateVerifying', null],
    ['updateOpening', 100],
    ['updateOpened', 100],
  ]);
  assert.equal(h.handlers.get('update:hide-progress')({ sender: { id: 2 } }), false);
  assert.equal(h.handlers.get('update:hide-progress')({ sender: { id: 1 } }), true);
  assert.equal(c.gameViewFallbackHidden, false);
  assert.equal(h.events.filter(event => event.channel === 'update:progress').at(-1).value, null);
});

test('transfers active progress to the main window when the native renderer exits', async t => {
  const h = fixture(t), c = h.context, fetch = c.fetch, gate = deferred();
  const removed = useNativeOverlayLifecycle(h);
  c.fetch = async url => {
    if (url !== manifestUrl && url !== releaseUrl) await gate.promise;
    return fetch(url);
  };
  const pending = c.checkForUpdates();
  await turn();
  assert.equal(c.resolveUpdatePrompt('install'), true);
  await turn();
  assert.equal(c.overlayState.kind, 'app-update-progress');
  const view = c.overlayView;
  view.webContents.emit('render-process-gone');
  assert.deepEqual(removed, [view]);
  assert.equal(c.overlayView, null);
  assert.equal(c.gameViewFallbackHidden, true);
  gate.resolve();
  assert.equal((await pending).status, 'opened');
  const progress = h.events.filter(event => event.channel === 'update:progress').map(event => event.value);
  assert.deepEqual(progress.map(state => [state.body, state.progress]), [
    ['updatePreparing', null],
    ['updateDownloadingPercent', 99],
    ['updateVerifying', null],
    ['updateOpening', 100],
    ['updateOpened', 100],
  ]);
  assert.equal(h.counts.download, 1);
});

test('cleans up a destroyed native overlay without reopening hidden download progress', async t => {
  const h = fixture(t), c = h.context, fetch = c.fetch, gate = deferred();
  const removed = useNativeOverlayLifecycle(h);
  c.fetch = async url => {
    if (url !== manifestUrl && url !== releaseUrl) await gate.promise;
    return fetch(url);
  };
  const pending = c.checkForUpdates();
  await turn();
  assert.equal(c.resolveUpdatePrompt('install'), true);
  await turn();
  const view = c.overlayView;
  assert.equal(h.handlers.get('native-overlay:close')({ sender: { id: 2 } }), true);
  view.webContents.close();
  assert.deepEqual(removed, [view]);
  assert.equal(c.overlayView, null);
  gate.resolve();
  assert.equal((await pending).status, 'opened');
  assert.equal(c.gameViewFallbackHidden, false);
  assert.equal(h.events.some(event => event.channel === 'update:progress'), false);
});

test('can hide the renderer progress during a simulated download', async t => {
  const h = fixture(t), c = h.context;
  c.app.isPackaged = false;
  c.app.commandLine = { hasSwitch: name => name === 'preview-update-progress' };
  c.ensureOverlayView = async () => false;
  const pending = c.checkForUpdates();
  h.timers[0].callback();
  await turn();
  assert.equal(h.handlers.get('update:respond')({ sender: { id: 1 } }, 'install'), true);
  await turn();
  assert.equal(h.events.filter(event => event.channel === 'update:progress').at(-1).value.title, 'updatePreviewTitle');
  assert.equal(h.handlers.get('update:hide-progress')({ sender: { id: 1 } }), true);
  for (let index = 1; index < 23; index++) {
    h.timers[index].callback();
    await turn();
  }
  assert.equal((await pending).status, 'preview-complete');
  assert.deepEqual(h.events.filter(event => event.channel === 'update:progress').map(event => event.value?.body || null), ['updatePreparing', null]);
  assert.equal(h.counts.manifest + h.counts.release + h.counts.download + h.counts.quit, 0);
});

test('locks the selected download to its version even if latest changes before confirmation', async t => {
  const h = fixture(t), c = h.context, fetch = c.fetch; let latest = '1.3.0', requested;
  c.fetch = async url => {
    if (url !== manifestUrl && url !== releaseUrl) {
      requested = url;
      if (url.includes('/latest/download/') && latest !== '1.3.0') return { ok: false, status: 404 };
    }
    return fetch(url);
  };
  c.showUpdateNotification = async () => { latest = '1.4.0'; return 'install'; };
  assert.equal((await c.checkForUpdates()).status, 'opened');
  assert.match(requested, /\/download\/v1\.3\.0\//);
  assert.equal(h.counts.download, 1); assert.equal(h.counts.quit, 0); assert.equal(h.counts.close, 0);
});

test('rejects malformed successful manifest responses without offering or downloading an update', async t => {
  for (const text of [
    'version: 1.3.0\nfiles: []\n', manifestText('nonsense'), manifestText('1.3.0/../../../outside'),
    manifestText().replace(/size: \d+/, 'size: 0'), manifestText().replace(/sha512: .+/, 'sha512: invalid'),
  ]) {
    const h = fixture(t), c = h.context, fetch = c.fetch;
    c.fetch = url => url === manifestUrl ? Promise.resolve({ ok: true, url: manifestUrl, text: async () => text }) : fetch(url);
    const result = await c.checkForUpdates();
    assert.equal(result.status, 'error'); assert.equal(result.message, 'updateFailed');
    assert.equal(h.counts.download, 0); assert.equal(h.counts.quit, 0); assert.equal(c.updatePrompt, null);
    assert.equal(c.updateDownloadTask, null); assert.equal(fs.existsSync(path.join(h.root, 'downloads')), false);
  }
});

test('retains the real missing-manifest 404 compatibility and releases the task for retry', async t => {
  const h = fixture(t), c = h.context, fetch = c.fetch; let missing = true;
  c.fetch = url => url === manifestUrl && missing ? Promise.resolve({ ok: false, status: 404 }) : fetch(url);
  assert.equal((await c.checkForUpdates()).status, 'current'); assert.equal(c.updateDownloadTask, null);
  missing = false; c.showUpdateNotification = async () => 'later';
  assert.equal((await c.checkForUpdates()).status, 'deferred');
});

test('release metadata rate limiting leaves manifest based detection available', async t => {
  const h = fixture(t), c = h.context, fetch = c.fetch;
  c.fetch = url => url === releaseUrl ? Promise.resolve({ ok: false, status: 403 }) : fetch(url);
  c.showUpdateNotification = async release => { assert.equal(release.version, '1.3.0'); return 'later'; };
  assert.equal((await c.checkForUpdates()).status, 'deferred'); assert.equal(c.updateDownloadTask, null);
});

test('shows the approved missing-notes message after GitHub rate limiting and still downloads the update', async t => {
  const messages = {
    zh: '无法显示更新内容, 可能 Github 调用额度已用完. 但更新仍然可以继续.',
    'zh-Hant': '無法顯示更新內容, 可能 Github 呼叫額度已用完. 但更新仍然可以繼續.',
    en: 'Unable to display update details. The Github API rate limit may have been reached. You can still continue the update.',
    ja: '更新内容を表示できません. Github API の呼び出し上限に達した可能性があります. 更新は引き続き実行できます.',
  };
  for (const [language, message] of Object.entries(messages)) {
    const h = fixture(t), c = h.context, fetch = c.fetch;
    c.AUTHOR_NAME = 'fixture';
    c.effectiveLanguage = () => language;
    vm.runInContext(section(main, 'const APP_TEXT =', 'app.commandLine.appendSwitch') +
      section(main, 'function appText(', 'function setUpdateState('), c);
    c.fetch = url => url === releaseUrl ? Promise.resolve({ ok: false, status: 403 }) : fetch(url);
    const pending = c.checkForUpdates(); await turn();
    assert.equal(c.overlayState.body, message);
    assert.equal(c.overlayState.language, language);
    assert.equal(c.overlayState.visitLabel, c.appText('updatePromptDownload'));
    assert.equal(c.updateState.version, '1.3.0');
    c.resolveUpdatePrompt('install');
    assert.equal((await pending).status, 'opened');
    assert.equal(h.counts.download, 1);
    assert.equal(c.updateDownloadTask, null);
  }
});

test('uses the missing-notes message for whitespace and preserves valid release content', async t => {
  for (const notes of ['', '  \n\t', '• [功能] fixture release notes.']) {
    const h = fixture(t), c = h.context;
    const pending = c.showUpdateNotification({ version: '1.3.0', notes }); await turn();
    assert.equal(c.overlayState.body, notes.trim() ? notes : 'updateNotesEmpty');
    c.resolveUpdatePrompt('later'); assert.equal(await pending, 'later');
  }
});

test('blocks other overlays during the renderer fallback and restores visibility on later', async t => {
  const h = fixture(t), c = h.context; c.ensureOverlayView = async () => false;
  const pending = c.checkForUpdates(); await turn();
  assert.equal(c.updatePrompt.surface, 'renderer'); assert.equal(c.gameViewFallbackHidden, true);
  assert.ok(h.events.some(event => event.channel === 'update:prompt'));
  assert.equal(await c.showOverlay({ kind: 'game-news' }), false);
  c.resolveUpdatePrompt('later'); assert.equal((await pending).status, 'deferred');
  assert.equal(c.gameViewFallbackHidden, false); assert.equal(c.updateDownloadTask, null);
});

test('finishes cookie and session persistence before update shutdown destroys the game view', async t => {
  const h = fixture(t), c = h.context, flushed = deferred();
  c.gameView.webContents.session.cookies.flushStore = () => { h.counts.cookieFlush++; return flushed.promise; };
  c.app.quit = () => {
    h.counts.quit++; let prevented = false;
    c.beforeQuit({ preventDefault() { prevented = true; } });
    if (!prevented) { h.counts.close++; c.closeHandler(); }
  };
  c.shell.openPath = async () => { h.events.push({ channel: 'installer-opened' }); return ''; };
  const installing = c.finishUpdateDownload('/virtual/installer.dmg', 'dmg');
  await turn();
  assert.equal(h.counts.save, 1); assert.equal(h.counts.flush, 1); assert.equal(h.counts.cookieFlush, 1);
  assert.notEqual(c.gameView, null); assert.equal(h.counts.close, 0);
  assert.ok(!h.events.some(event => event.channel === 'installer-opened'));
  flushed.resolve(); await installing;
  h.timers.find(timer => timer.delay === 600).callback(); await turn();
  assert.equal(c.gameView, null); assert.equal(h.counts.close, 1);
  assert.ok(h.events.findIndex(event => event.channel === 'config-saved') < h.events.findIndex(event => event.channel === 'game-closed'));
  assert.ok(h.events.findIndex(event => event.channel === 'logs-flushed') < h.events.findIndex(event => event.channel === 'game-closed'));
});

test('reveals a verified Linux package without opening it or quitting', async t => {
  const h = fixture(t), c = h.context;
  const installer = '/virtual/MT-Aigis-1.3.0-linux-x64.deb';
  c.shell.showItemInFolder = file => assert.equal(file, installer);
  c.shell.openPath = () => assert.fail('Linux packages are installed by the system package manager');
  assert.equal((await c.finishUpdateDownload(installer, 'deb')).status, 'package-ready');
  const portable = installer.replace('.deb', '.AppImage');
  const revealed = [];
  c.shell.showItemInFolder = file => revealed.push(file);
  assert.equal((await c.finishUpdateDownload(portable, 'appimage')).status, 'package-ready');
  assert.deepEqual(revealed, [portable]);
  assert.equal(c.updateMessage.key, 'updateAppImageReady');
  assert.equal(h.counts.quit, 0);
  assert.ok(!h.timers.some(timer => timer.delay === 600));
});

test('selects the newest Windows x86 prerelease independently of the stable release', async t => {
  const { context: c } = fixture(t);
  c.UPDATE_TARGET = 'win-ia32';
  c.GITHUB_RELEASES_API_URL = 'https://api.github.com/repos/KaguraMatsuri/MT-Aigis/releases';
  c.legacyUpdatesAvailable = () => true;
  const version = '2.0.0';
  const name = targets.assetName(c.UPDATE_TARGET, version);
  const manifest = {
    version, target: c.UPDATE_TARGET, channel: 'legacy',
    asset: {
      name, size: installer.length, sha512: crypto.createHash('sha512').update(installer).digest('base64'),
      url: `${targets.RELEASES_URL}/download/v${version}-winx86/${name}`,
    },
  };
  const assets = [{ name: targets.manifestName(c.UPDATE_TARGET), state: 'uploaded' }];
  c.fetch = async url => {
    if (url === `${c.GITHUB_RELEASES_API_URL}?per_page=100`) return { ok: true, json: async () => [
      { tag_name: 'v3.0.0', draft: false, prerelease: false, assets },
      { tag_name: 'v2.1.0-winx86', draft: true, prerelease: true, assets },
      { tag_name: 'v2.0.0-winx86', draft: false, prerelease: true, assets },
      { tag_name: 'v1.4.0-winx86', draft: false, prerelease: true, assets },
    ] };
    assert.equal(url, targets.updateManifestUrl(c.UPDATE_TARGET, version));
    return { ok: true, text: async () => JSON.stringify(manifest) };
  };
  c.showUpdateNotification = async release => {
    assert.equal(release.displayVersion, 'v2.0.0');
    return 'later';
  };
  assert.equal((await c.checkForUpdates()).status, 'deferred');
  c.legacyUpdatesAvailable = () => false;
  c.fetch = () => assert.fail('An archived build no longer checks for updates');
  assert.equal((await c.checkForUpdates()).status, 'unavailable');
});

test('keeps the application running after installer open failure and permits a fresh update attempt', async t => {
  const h = fixture(t), c = h.context;
  c.showUpdateNotification = async () => 'install'; c.shell.openPath = async () => 'fixture open failure';
  assert.equal((await c.checkForUpdates()).status, 'error');
  assert.equal(c.overlayState.kind, 'app-update-progress');
  assert.equal(c.overlayState.body, 'updateFailed');
  assert.equal(c.overlayState.progress, undefined);
  assert.equal(c.overlayState.closeLabel, 'updateProgressClose');
  assert.equal(h.counts.close, 0); assert.equal(h.counts.quit, 0); assert.equal(c.updateDownloadTask, null);
  assert.ok(!h.timers.some(timer => timer.delay === 600));
  c.shell.openPath = async () => '';
  assert.equal((await c.checkForUpdates()).status, 'opened');
  assert.equal(h.counts.manifest, 2); assert.equal(h.counts.release, 2); assert.equal(h.counts.download, 2);
});

test('waits for pending logs even when the last window is already closed', async t => {
  const h = fixture(t), c = h.context, gate = deferred();
  c.gameView = null;
  c.flushDebugLog = () => gate.promise;
  let prevented = false;
  c.beforeQuit({ preventDefault() { prevented = true; } });
  await turn();
  assert.equal(prevented, true); assert.equal(h.counts.quit, 0);
  gate.resolve(); await turn();
  assert.equal(h.counts.quit, 1);
});

test('still flushes native session storage when the saved cookies have not changed', async t => {
  const h = fixture(t), c = h.context;
  await c.persistAuthCookies();
  h.counts.save = 0;
  await c.flushSessionData('before-quit');
  assert.equal(h.counts.save, 0);
  assert.equal(h.counts.flush, 1); assert.equal(h.counts.cookieFlush, 1);
});

test('defers a pending update when the owning window is closed', async t => {
  const h = fixture(t), c = h.context;
  const pending = c.checkForUpdates(); await turn();
  c.closeHandler(); assert.equal((await pending).status, 'deferred');
  assert.equal(c.updateDownloadTask, null); assert.equal(c.updatePrompt, null); assert.equal(h.counts.download, 0);
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { defaultConfig } = require('../lib/secure-config');

const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function section(start, end) {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex);
  assert.ok(startIndex >= 0 && endIndex > startIndex, start);
  return source.slice(startIndex, endIndex);
}

function harness(platform = 'darwin') {
  let fullscreen = false, maximized = false, healthy = true, writeFailure = false;
  const saved = [], handlers = new Map();
  const mainWindow = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isFullScreen: () => fullscreen,
    isMaximized: () => maximized,
  });
  const context = vm.createContext({
    IS_MAC: platform === 'darwin',
    currentConfig: defaultConfig(),
    nativeTheme: { themeSource: 'system' },
    mainWindow,
    updateLayout() {},
    updateDesktopWindowMinimum() {},
    isWindowControlSender: event => event.trusted,
    store: {
      getStatus: () => ({ healthy }),
      save(config) {
        if (writeFailure) throw new Error('fixture write failure');
        saved.push(structuredClone(config));
      },
    },
    ipcMain: { handle(channel, handler) { handlers.set(channel, handler); } },
  });
  vm.runInContext([
    section('function applyPreferredAppearance(', 'function configureAboutPanel('),
    section('function normalizeThemeSource(', 'function normalizeAudioVolume('),
    section("ipcMain.handle('appearance:set',", "ipcMain.handle('clicker:settings',"),
    section("mainWindow.on('resize', applyPreferredAppearance);", "mainWindow.on('blur',"),
  ].join('\n'), context);
  return {
    context,
    saved,
    change(settings, trusted = true) { return handlers.get('appearance:set')({ trusted }, settings); },
    fullscreen(value) { fullscreen = value; mainWindow.emit(value ? 'enter-full-screen' : 'leave-full-screen'); },
    maximize(value) { maximized = value; mainWindow.emit(value ? 'maximize' : 'unmaximize'); },
    resize(value) { fullscreen = value; mainWindow.emit('resize'); },
    unhealthy() { healthy = false; },
    writeFailure() { writeFailure = true; },
  };
}

test('maximized desktop windows respect the same switch without overwriting the saved theme', () => {
  for (const platform of ['win32', 'linux', 'darwin']) {
    const h = harness(platform), theme = h.context.nativeTheme;
    h.change({ themeSource: 'light' });
    h.maximize(true);
    assert.equal(theme.themeSource, platform === 'darwin' ? 'light' : 'dark');
    h.change({ darkFullscreen: false });
    assert.equal(theme.themeSource, 'light');
    h.change({ darkFullscreen: true });
    h.fullscreen(true);
    assert.equal(theme.themeSource, 'dark');
    h.fullscreen(false);
    assert.equal(theme.themeSource, platform === 'darwin' ? 'light' : 'dark');
    h.maximize(false);
    assert.equal(theme.themeSource, 'light');
    assert.equal(h.saved.length, 3);
  }
});

test('uses dark in fullscreen by default and restores the saved appearance on exit', () => {
  const h = harness(), c = h.context;
  assert.equal(c.currentConfig.view.themeSource, 'system');
  assert.equal(c.currentConfig.view.darkFullscreen, true);
  h.fullscreen(true);
  assert.equal(c.nativeTheme.themeSource, 'dark');
  assert.equal(h.saved.length, 0);
  h.fullscreen(false);
  assert.equal(c.nativeTheme.themeSource, 'system');

  h.change({ themeSource: 'light' });
  assert.equal(h.saved.at(-1).view.themeSource, 'light');
  assert.equal(c.nativeTheme.themeSource, 'light');
  h.fullscreen(true);
  assert.equal(c.nativeTheme.themeSource, 'dark');
  assert.equal(c.currentConfig.view.themeSource, 'light');
  h.change({ themeSource: 'system' });
  assert.equal(h.saved.at(-1).view.themeSource, 'system');
  assert.equal(c.nativeTheme.themeSource, 'dark');
  h.fullscreen(false);
  assert.equal(c.nativeTheme.themeSource, 'system');
});

test('updates the fullscreen override immediately and keeps saved colors across window closure', () => {
  const h = harness(), c = h.context;
  h.change({ themeSource: 'light' });
  h.fullscreen(true);
  h.change({ darkFullscreen: false });
  assert.equal(h.saved.at(-1).view.darkFullscreen, false);
  assert.equal(c.nativeTheme.themeSource, 'light');
  h.change({ darkFullscreen: true });
  assert.equal(c.nativeTheme.themeSource, 'dark');
  c.mainWindow = null;
  c.applyPreferredAppearance();
  assert.equal(c.nativeTheme.themeSource, 'light');
});

test('applies the fullscreen color when resize already reports fullscreen', () => {
  const h = harness(), c = h.context;
  h.change({ themeSource: 'light' });
  h.resize(false);
  assert.equal(c.nativeTheme.themeSource, 'light');
  h.resize(true);
  assert.equal(c.nativeTheme.themeSource, 'dark');
  h.fullscreen(true);
  assert.equal(c.nativeTheme.themeSource, 'dark');
  h.fullscreen(false);
  assert.equal(c.nativeTheme.themeSource, 'light');
  assert.equal(h.saved.length, 1);
});

test('rejects invalid or untrusted appearance settings and applies changes only after saving', () => {
  const h = harness(), c = h.context;
  assert.equal(h.change({ themeSource: 'light' }, false), null);
  for (const settings of [null, [], {}, { themeSource: 'auto' }, { darkFullscreen: 'yes' }]) {
    assert.equal(h.change(settings), null);
  }
  h.writeFailure();
  assert.throws(() => h.change({ themeSource: 'dark' }), /fixture write failure/);
  assert.equal(c.currentConfig.view.themeSource, 'system');
  assert.equal(c.nativeTheme.themeSource, 'system');
  h.unhealthy();
  assert.equal(h.change({ themeSource: 'light' }), null);
  assert.equal(h.saved.length, 0);
});

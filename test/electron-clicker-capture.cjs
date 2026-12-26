// Run with: electron test/electron-clicker-capture.cjs
// Keyboard events target isolated hidden renderers, never the user's desktop.
const { app, BrowserWindow, WebContentsView, ipcMain, nativeTheme } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-aigis-clicker-capture-'));
fs.copyFileSync(path.join(root, 'ui/mini-window.js'), path.join(scratch, 'mini-window.js'));
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.on('window-all-closed', () => {});
app.setPath('userData', scratch);
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const source = read('ui/sidebar.js');
const start = source.indexOf('  function renderClicker(');
const end = source.indexOf('  function updateTotpProgress(', start);
const translations = source.slice(source.indexOf('  var scrollLabels ='), source.indexOf('  var pingFields ='));
const translate = source.slice(source.indexOf('  function t('), source.indexOf('  function errorText('));
assert.ok(start >= 0 && end > start);
fs.writeFileSync(path.join(scratch, 'index.html'), read('ui/index.html')
  .replace('href="sidebar.css"', `href="${pathToFileURL(path.join(root, 'ui/sidebar.css')).href}"`)
  .replace('<script src="sidebar.js"></script>', ''));

let window, view;
const state = { enabled: true, acknowledged: true, available: true, cps: 10, keyCode: 'KeyB' };
const holds = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) { if (await check()) return; await wait(10); }
  throw new Error('Timed out waiting for the capture interaction');
}
const timeout = setTimeout(() => finish(new Error('Capture verification timed out')), 20000);
function finish(error) {
  clearTimeout(timeout);
  if (view && !view.webContents.isDestroyed()) view.webContents.close();
  if (window && !window.isDestroyed()) window.destroy();
  if (error) console.error(error);
  console.log(JSON.stringify({ result: error ? 'failed' : 'passed', artifacts: scratch }));
  app.exit(error ? 1 : 0);
}

app.whenReady().then(async () => {
  window = new BrowserWindow({ show: false, width: 1320, height: 760,
    webPreferences: {
      // Hidden Linux windows can stop advancing CSS transitions under Xvfb.
      offscreen: process.platform === 'linux', preload: path.join(root, 'preload.js'),
      contextIsolation: true, sandbox: false, nodeIntegration: false, backgroundThrottling: false,
    } });
  view = new WebContentsView({ webPreferences: { sandbox: true, backgroundThrottling: false } });
  window.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 48, width: 960, height: 640 });
  await view.webContents.loadURL('data:text/html,<style>html,body{margin:0}canvas{display:block;width:960px;height:640px}</style><canvas id="canvas" width="960" height="640"></canvas>');
  view.webContents.debugger.attach('1.3');
  view.webContents.setBackgroundThrottling(false);
  await view.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await view.webContents.executeJavaScript(read('resources/game-clicker.js'));
  await view.webContents.executeJavaScript(`window.clicks = { down: 0, up: 0 };
    window.moves = [];
    document.getElementById('canvas').addEventListener('mousemove', e => moves.push([e.clientX, e.clientY, e.buttons]));
    document.getElementById('canvas').addEventListener('mousedown', () => clicks.down++);
    document.getElementById('canvas').addEventListener('mouseup', () => clicks.up++);`);
  const configure = () => view.webContents.executeJavaScript(`window.__MT_AIGIS_CLICKER__.configure(${JSON.stringify({ ...state, active: true })})`);
  await configure();
  ipcMain.handle('clicker:settings', async (_event, settings) => {
    Object.assign(state, settings); await configure();
    window.webContents.send('clicker:state', state); return state;
  });
  ipcMain.handle('clicker:hold', async (_event, held) => {
    holds.push(held);
    await view.webContents.executeJavaScript(`window.__MT_AIGIS_CLICKER__.setPointerHeld(${held})`);
    return state;
  });
  ipcMain.handle('config:get', () => ({ clicker: state }));
  const unitScroll = { enabled: true, leftKeyCode: 'KeyA', rightKeyCode: 'KeyD' };
  ipcMain.handle('window:mini:controls', () => null);
  ipcMain.handle('unit-scroll:settings', (_event, patch) => Object.assign(unitScroll, patch));
  // Exercise the production hold handler and native mouse filter with the hidden canvas.
  const main = read('main.js');
  const frame = view.webContents.mainFrame;
  const host = {
    gameView: view, ipcMain, unitScrollHold: null, clickerFrames: new Map([[frame, { frame }]]),
    unitScrollAvailable: () => unitScroll.enabled, validClickerFrame: entry => entry.frame === frame,
    isWindowControlSender: event => event.sender === window.webContents,
    sendToRenderer: (channel, value) => window.webContents.send(channel, value),
  };
  require('node:vm').runInNewContext([
    main.slice(main.indexOf('function stopUnitScroll('), main.indexOf('function unitScrollAvailable(')),
    main.slice(main.indexOf('function handleUnitScrollMouse('), main.indexOf('function handleUnitScrollKey(')),
    main.slice(main.indexOf("ipcMain.handle('unit-scroll:hold'"), main.indexOf("ipcMain.handle('telemetry:consent'")),
  ].join('\n'), host);
  view.webContents.on('before-mouse-event', host.handleUnitScrollMouse);
  await window.loadFile(path.join(scratch, 'index.html'));
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await window.webContents.executeJavaScript(`
    var api = window.mtAigis, clickerState = null, clickerPointerHeld = false, clickerUiKeyHeld = false,
      clickerCpsEditing = false, clickerSettingsRevision = 0, currentLanguage = 'zh';
    function byId(id) { return document.getElementById(id); }
    window.errors = []; function errorText(error) { return error.message; }
    function setRuntime(message) { errors.push(message); } function setSettingsMessage(message) { errors.push(message); }
    ${translations}
    ${translate}
    ${source.slice(start, end)}
    document.body.toggleAttribute('data-native-frame', ${process.platform !== 'darwin'});
    byId('page-game').classList.remove('active'); byId('page-settings').classList.add('active');
    installClickerControls(); renderClicker(${JSON.stringify(state)});
    installUnitScrollControls(${JSON.stringify(unitScroll)}, false);
    api.on('clicker:state', renderClicker);
    void 0;
  `);
  const snapshot = () => view.webContents.executeJavaScript('({ ...clicks })');
  async function key(type, code, autoRepeat = false) {
    const label = code.replace(/^(Key|Digit)/, '');
    await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
      type, code, key: code.startsWith('Key') ? label.toLowerCase() : label,
      windowsVirtualKeyCode: code.startsWith('F') ? 111 + Number(label.slice(1)) : label.charCodeAt(0), autoRepeat,
    });
  }
  for (const code of ['KeyB', 'KeyC', 'Digit2', 'F12', 'KeyB']) {
    const before = await snapshot(); const heldBefore = holds.filter(Boolean).length;
    await window.webContents.executeJavaScript("byId('clicker-key').focus()");
    await key('rawKeyDown', code);
    await until(() => window.webContents.executeJavaScript(`clickerState.keyCode === '${code}'`));
    const symbol = await window.webContents.executeJavaScript(`({
      value: byId('clicker-key').value,
      keycaps: ['clicker-setting-key', 'clicker-input-key', 'story-skip-key'].map(id => byId(id).textContent),
      unitKeys: [...document.querySelectorAll('.unit-bindings kbd.clicker-keycap')].map(node => node.textContent),
      textDisplay: getComputedStyle(byId('story-skip-key')).display,
      accessibleName: byId('btn-story-skip').getAttribute('aria-label')
    })`);
    const label = code.replace(/^(Key|Digit)/, '');
    assert.equal(symbol.value, label);
    assert.deepEqual(symbol.keycaps, [label, label, label]);
    assert.deepEqual(symbol.unitKeys, ['A', 'D']);
    assert.equal(symbol.accessibleName, '跳过剧情[' + label + ']');
    assert.notEqual(symbol.textDisplay, 'none');
    assert.equal(await window.webContents.executeJavaScript('document.activeElement.id'), 'clicker-key');
    await key('rawKeyDown', code, true);
    await key('rawKeyDown', code); // A late duplicate must also remain part of capture.
    await key('keyUp', code);
    assert.notEqual(await window.webContents.executeJavaScript('document.activeElement.id'), 'clicker-key');
    assert.deepEqual(await snapshot(), before);
    assert.equal(holds.filter(Boolean).length, heldBefore);
    await key('rawKeyDown', code);
    await until(async () => (await snapshot()).down > before.down);
    await key('keyUp', code);
    await until(async () => { const result = await snapshot(); return result.down === result.up; });
    const released = await snapshot(); await wait(150);
    assert.deepEqual(await snapshot(), released);
    console.log(JSON.stringify({ key: code, captureClicks: 0, nextPressClicks: released.down - before.down }));
  }
  const beforeUnits = await snapshot();
  const run = code => window.webContents.executeJavaScript(code);
  const moves = () => view.webContents.executeJavaScript('moves.slice()');
  const clearMoves = () => view.webContents.executeJavaScript('moves.length = 0');
  async function verifyHold(side, press, release) {
    await clearMoves();
    await press();
    await until(async () => (await moves()).length > 1);
    await release();
    await until(async () => (await moves()).at(-1)?.[0] === 480);
    const events = await moves();
    assert.ok(events.slice(0, -1).every(([x, y, buttons]) => (side === 'left' ? x < 48 : x > 912) && y > 540 && !buttons));
    await wait(100);
    assert.deepEqual(await moves(), events);
  }
  await clearMoves();
  await run("byId('unit-left-key').focus()");
  await key('rawKeyDown', 'KeyQ');
  await until(() => run("byId('unit-left-cap').textContent === 'Q'"));
  await key('keyUp', 'KeyQ');
  await key('rawKeyDown', 'KeyA');
  await key('keyUp', 'KeyA');
  assert.deepEqual(await moves(), []);
  await verifyHold('left', () => key('rawKeyDown', 'KeyQ'), () => key('keyUp', 'KeyQ'));
  await verifyHold('right', () => key('rawKeyDown', 'KeyD'), () => key('keyUp', 'KeyD'));
  for (const mini of [true, false]) {
    window.webContents.send('window:mini:state', mini ? { opacity: 100, revealOnHover: true } : null);
    await until(() => run(`(byId('unit-scroll-buttons').parentElement.id === 'chrome-bar') === ${mini}`));
    assert.equal(await run(mini
      ? "byId('unit-scroll-buttons').nextElementSibling === byId('mini-volume-slot')"
      : "byId('game-volume').closest('.volume-control').nextElementSibling === byId('unit-scroll-buttons')"
    ), true);
    await clearMoves();
    await key('rawKeyDown', 'KeyQ');
    await until(async () => (await moves()).at(-1)?.[0] < 48);
    await key('rawKeyDown', 'KeyD');
    await until(async () => (await moves()).at(-1)?.[0] > 912);
    for (let x = 220; x < 232; x++) view.webContents.sendInputEvent({ type: 'mouseMove', x, y: 180 });
    await key('keyUp', 'KeyD');
    await until(async () => (await moves()).at(-1)?.[0] < 48);
    await until(() => run("byId('btn-unit-left').classList.contains('clicker-held')"));
    assert.ok((await moves()).every(([, y]) => y > 540));
    await key('keyUp', 'KeyQ');
    await until(async () => (await moves()).at(-1)?.[0] === 480);
    view.webContents.sendInputEvent({ type: 'mouseMove', x: 232, y: 180 });
    await until(async () => (await moves()).at(-1)?.[1] === 180);
    for (const theme of ['light', 'dark']) {
      nativeTheme.themeSource = theme;
      await until(() => run(`matchMedia('(prefers-color-scheme: ${theme})').matches &&
        !document.documentElement.getAnimations().length`));
      for (const side of ['left', 'right']) await verifyButtonHold(side, mini, theme);
    }
  }
  async function verifyButtonHold(side, mini, theme) {
    const { point, width, height } = await run(`(() => {
      const rect = byId('btn-unit-${side}').getBoundingClientRect();
      return { point: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        width: rect.width, height: rect.height };
    })()`);
    const mouse = (type, at, buttons) => window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',
      { type, ...at, button: 'left', buttons, clickCount: 1 });
    async function checkHeld(active) {
      await until(() => run(`byId('btn-unit-${side}').matches(':hover.clicker-held${active ? ':active' : ':not(:active)'}') &&
        !byId('btn-unit-${side}').getAnimations().length`));
      const held = await run(`(() => {
        const button = byId('btn-unit-${side}');
        const rect = button.getBoundingClientRect();
        return { width: rect.width, height: rect.height,
          accented: getComputedStyle(button).backgroundColor === getComputedStyle(byId('btn-reload')).backgroundColor };
      })()`);
      assert.deepEqual(held, { width, height, accented: true }, `${mini ? 'mini' : 'normal'} ${side} ${theme}`);
    }
    const code = side === 'left' ? 'KeyQ' : 'KeyD';
    await verifyHold(side, () => key('rawKeyDown', code), async () => {
      await mouse('mouseMoved', point, 0);
      await checkHeld(false);
      await key('keyUp', code);
    });
    await verifyHold(side, () => mouse('mousePressed', point, 1), async () => {
      await checkHeld(true);
      await mouse('mouseMoved', { x: 10, y: 10 }, 1);
      await mouse('mouseReleased', { x: 10, y: 10 }, 0);
    });
  }
  assert.deepEqual(await snapshot(), beforeUnits);
  for (const theme of ['light', 'dark']) {
    nativeTheme.themeSource = theme;
    await window.webContents.executeJavaScript(`document.getAnimations().forEach(animation => {
      animation.pause(); animation.currentTime = 1000;
    }); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    const image = await window.webContents.capturePage();
    fs.writeFileSync(path.join(scratch, 'key-symbol-' + theme + '.png'), image.toPNG());
  }
  assert.deepEqual(await window.webContents.executeJavaScript('errors'), []);
}).then(() => finish()).catch(finish);

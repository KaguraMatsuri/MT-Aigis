const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vaultFixtures = require('./fixtures/vault-formats.json');

if (!process.versions.electron) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-aigis-desktop-smoke-'));
  try {
    const result = spawnSync(require('electron'), [...process.argv.slice(2), __filename], {
      stdio: 'inherit',
      env: { ...process.env, MT_AIGIS_SMOKE_DIRECTORY: directory },
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  }
  return;
}

const { app, BrowserWindow, nativeTheme, screen } = require('electron');
const root = path.join(__dirname, '..');
const scratch = process.env.MT_AIGIS_SMOKE_DIRECTORY;
// Exercise the tilde in Windows short paths (e.g. RUNNER~1) on every host.
const source = path.join(scratch, 'application~1');
fs.mkdirSync(source);
for (const entry of ['main.js', 'preload.js', 'lib', 'resources', 'ui']) {
  fs.cpSync(path.join(root, entry), path.join(source, entry), { recursive: true });
}
fs.symlinkSync(path.join(root, 'node_modules'), path.join(source, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
app.setPath('appData', scratch);
const product = process.platform === 'win32' && process.arch === 'ia32' ? 'MT-Aigis 32-bit' : 'MT-Aigis';
const profile = path.join(scratch, product);
const legacyCredentials = path.join(profile, 'credentials.json');
const legacyVault = JSON.stringify(vaultFixtures.embeddedKeyV2);
fs.mkdirSync(profile);
fs.writeFileSync(legacyCredentials, legacyVault);
app.commandLine.appendSwitch('preview-update-progress');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.commandLine.appendSwitch('disable-gpu');
if (process.platform === 'darwin') {
  app.setActivationPolicy('prohibited');
  app.commandLine.appendSwitch('use-mock-keychain');
  const fixtureKey = Buffer.alloc(32, 7).toString('base64');
  fs.writeFileSync(path.join(scratch, 'security'), `#!/bin/sh\nprintf '%s\\n' ${fixtureKey}\n`, { mode: 0o700 });
  process.env.PATH = `${scratch}${path.delimiter}${process.env.PATH}`;
}

BrowserWindow.prototype.show = function () {};
BrowserWindow.prototype.focus = function () {};
const ready = new Promise(resolve => app.once('browser-window-created', (_event, window) => {
  window.webContents.once('did-finish-load', () => resolve(window));
}));
const deadline = setTimeout(() => {
  console.error('Timed out waiting for the desktop smoke test.');
  app.exit(1);
}, 25000);
app.once('will-quit', () => clearTimeout(deadline));
process.once('unhandledRejection', error => {
  console.error(error);
  app.exit(1);
});

require(path.join(source, 'main.js'));

async function until(check) {
  const end = Date.now() + 4000;
  while (!await check()) {
    if (Date.now() > end) throw new Error('The desktop setting did not take effect.');
    await new Promise(resolve => setTimeout(resolve, 35));
  }
}

async function smoke() {
  const window = await ready;
  const { workAreaSize } = screen.getPrimaryDisplay();
  const [width, height] = window.getSize();
  assert.ok(width <= workAreaSize.width && height <= workAreaSize.height);
  const run = code => window.webContents.executeJavaScript(code);
  const config = await run("window.mtAigis.invoke('config:get')");
  const mac = process.platform === 'darwin';
  assert.equal(config.desktop.platform, process.platform);
  if (process.platform === 'linux' && app.commandLine.getSwitchValue('ozone-platform') === 'wayland') {
    assert.equal(config.desktop.miniWindow, false);
    assert.equal(config.desktop.alwaysOnTop, false);
  }
  assert.equal(window.webContents.getBackgroundThrottling(), !mac);
  assert.equal(config.storage.healthy, true);
  if (process.env.MT_AIGIS_TEST_STORAGE) {
    assert.equal(config.storage.backend, process.env.MT_AIGIS_TEST_STORAGE);
  }
  assert.equal(config.view.scrollMode, mac ? 'adjusted' : 'system');
  assert.equal(config.view.darkFullscreen, true);
  assert.deepEqual(config.unitScroll, { enabled: true, leftKeyCode: 'KeyA', rightKeyCode: 'KeyD' });
  await until(() => run("!document.getElementById('scroll-mode').disabled"));
  assert.equal(await run("document.getElementById('unit-scroll-label').textContent"), '角色选择优化');
  assert.equal(await run("document.getElementById('unit-scroll-enabled').checked"), true);
  assert.equal(await run("document.getElementById('btn-unit-left').disabled"), true);
  assert.equal(await run("document.getElementById('btn-unit-right').disabled"), true);
  assert.equal(await run("document.body.hasAttribute('data-native-frame')"), !mac);
  assert.equal(await run("document.getElementById('btn-mini-window').hidden"), !config.desktop.miniWindow);
  assert.equal(await run("document.getElementById('scroll-mode').type"), 'checkbox');
  assert.equal(await run("document.getElementById('scroll-mode').checked"), mac);
  assert.equal(await run("document.getElementById('scroll-level').disabled"), !mac);
  assert.equal(await run("document.getElementById('scroll-speed').classList.contains('hidden')"), false);
  if (!mac) {
    assert.equal(await run("!!document.querySelector('#btn-mini-window svg')"), true);
    assert.equal(await run("!!document.querySelector('#mini-reveal svg')"), true);
  }
  if (config.storage.temporary) {
    assert.equal(await run("document.getElementById('storage-notice').hidden"), false);
    assert.equal((await run("window.mtAigis.invoke('vault:status')")).available, false);
    assert.equal(fs.readFileSync(legacyCredentials, 'utf8'), legacyVault);
  } else {
    assert.deepEqual(await run("window.mtAigis.invoke('vault:edit-data')"), vaultFixtures.credentials);
    assert.equal(JSON.parse(fs.readFileSync(path.join(profile, 'secure', 'vault.json'), 'utf8')).keySource, 'user');
    if (config.telemetry.consent === null) await run("window.mtAigis.invoke('telemetry:consent', false)");
  }

  const changeSelect = (id, value) => run(`(() => {
    const input = document.getElementById(${JSON.stringify(id)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  assert.equal(await run("document.getElementById('scroll-level').getAttribute('aria-labelledby')"), 'scroll-title');
  for (const [language, label, speed] of [
    ['zh', '滚动', '快速'], ['zh-Hant', '捲動', '快速'], ['en', 'Scroll', 'Fast'], ['ja', 'スクロール', '高速'],
  ]) {
    await changeSelect('language-select', language);
    await until(() => run(`document.getElementById('scroll-title').textContent === ${JSON.stringify(label)}`));
    assert.equal(await run("document.getElementById('scroll-level-label').textContent"), speed);
    assert.equal(await run("document.getElementById('scroll-mode').checked"), mac);
  }
  await run("document.getElementById('scroll-mode').click()");
  await until(() => run("!document.getElementById('scroll-mode').disabled"));
  assert.equal(await run("document.getElementById('scroll-mode').checked"), !mac);
  assert.equal(await run("document.getElementById('scroll-level').disabled"), mac);
  const browser = await run("window.mtAigis.invoke('browser:state')");
  assert.equal(browser.scrollMode, mac ? 'system' : 'adjusted');
  assert.equal(await run("document.getElementById('scroll-title').textContent"), 'スクロール');
  if (mac) {
    await run("document.getElementById('scroll-mode').click()");
    await until(() => run("!document.getElementById('scroll-level').disabled"));
  }
  if (!config.storage.temporary) {
    const tempFile = path.join(profile, 'secure', 'config.enc.tmp');
    fs.mkdirSync(tempFile);
    try {
      await changeSelect('scroll-level', '1');
      await until(() => run("document.getElementById('scroll-level').value === '5'"));
      assert.equal((await run("window.mtAigis.invoke('browser:state')")).scrollLevel, 5);
    } finally {
      fs.rmdirSync(tempFile);
    }
  }
  await changeSelect('scroll-level', '2');
  await until(async () => (await run("window.mtAigis.invoke('browser:state')")).scrollLevel === 2);

  const debuggerSession = window.webContents.debugger;
  debuggerSession.attach();
  try {
    await debuggerSession.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
    });
    const sendWindowEvent = async (channel, value) => {
      await run(`window.afterWindowEvent = new Promise(resolve => {
        const off = mtAigis.on(${JSON.stringify(channel)}, () => {
          off();
          const page = document.querySelector('.page.active');
          resolve([page.id, getComputedStyle(page).opacity, page.querySelector('h2').textContent]);
        });
      }); void 0`);
      window.webContents.send(channel, value);
      return run('window.afterWindowEvent');
    };
    await sendWindowEvent('window:visibility', true);
    const heading = await run("document.querySelector('#page-game h2').textContent");
    assert.ok(heading);
    await sendWindowEvent('window:mini:state', { opacity: 100, revealOnHover: false });
    assert.equal(await run("getComputedStyle(document.getElementById('sidebar')).display"), 'none');
    assert.deepEqual(await sendWindowEvent('window:mini:state', null), ['page-game', '1', heading]);
    await run("document.querySelector('.tab[data-page=settings]').click()");
    assert.equal(await run("getComputedStyle(document.getElementById('page-settings')).animationName"), 'page-in');
    await sendWindowEvent('window:visibility', false);
    await run("document.querySelector('.tab[data-page=game]').click()");
    assert.deepEqual(await sendWindowEvent('window:visibility', true), ['page-game', '1', heading]);
    await debuggerSession.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await run("document.querySelector('.tab[data-page=settings]').click()");
    assert.equal(await run("document.getElementById('dark-fullscreen-toggle').checked"), true);
    assert.equal(await run("getComputedStyle(document.getElementById('page-settings')).animationName"), 'none');
    assert.equal(await run("getComputedStyle(document.getElementById('sidebar')).transitionDuration"), '0s');
    for (const enabled of [false, true]) {
      await run("document.getElementById('unit-scroll-enabled').click()");
      await until(() => run(`document.getElementById('unit-scroll-buttons').hidden === ${!enabled}`));
      assert.equal((await run("window.mtAigis.invoke('config:get')")).unitScroll.enabled, enabled);
    }
    const bind = code => run(`window.mtAigis.invoke('unit-scroll:settings', {leftKeyCode: '${code}'})`);
    assert.deepEqual(await bind('KeyD'), config.unitScroll);
    assert.deepEqual(await bind(config.clicker.keyCode), config.unitScroll);
    assert.equal((await bind('KeyQ')).leftKeyCode, 'KeyQ');
    assert.equal((await run("window.mtAigis.invoke('config:get')")).unitScroll.leftKeyCode, 'KeyQ');
    assert.deepEqual(await bind('KeyA'), config.unitScroll);

    // The longest supported story binding must still fit beside both arrows.
    await run("window.mtAigis.invoke('clicker:settings', {keyCode: 'F12'})");
    await until(() => run("document.getElementById('story-skip-key').textContent === 'F12'"));
    for (const width of [640, 700, 768, 800, 1320]) {
      await debuggerSession.sendCommand('Emulation.setDeviceMetricsOverride', {
        width, height: 620, deviceScaleFactor: width === 768 ? 1.5 : width === 1320 ? 2 : 1, mobile: false,
      });
      await until(() => run(`innerWidth === ${width}`));
      for (const language of ['zh', 'zh-Hant', 'en', 'ja']) {
        await changeSelect('language-select', language);
        const lang = language === 'zh' ? 'zh-CN' : language;
        await until(() => run(`document.documentElement.lang === ${JSON.stringify(lang)}`));
        const fits = await run(`document.fonts.ready.then(() => {
          const rect = id => document.getElementById(id).getBoundingClientRect();
          const mute = rect('btn-mute'), skip = rect('btn-story-skip'), slider = rect('game-volume');
          const left = rect('btn-unit-left'), right = rect('btn-unit-right');
          const actions = document.querySelector('.game-actions');
          const translate = rect('btn-translate-screen');
          const volume = actions.querySelector('.volume-control').getBoundingClientRect();
          const edge = rect('sidebar').left - parseFloat(getComputedStyle(actions).paddingRight);
          const labelsFit = Array.from(document.querySelectorAll('.game-actions button')).every(
            button => button.scrollHeight <= button.clientHeight && button.scrollWidth <= button.clientWidth
          );
          return labelsFit && mute.right <= skip.left && skip.width > 0 && skip.right <= translate.left &&
            translate.width > 0 && translate.right <= volume.left &&
            slider.width > 0 && slider.right <= rect('game-volume-value').left &&
            rect('game-volume-value').right <= left.left && volume.right <= left.left &&
            left.width > 0 && right.width > 0 && left.right <= right.left && Math.abs(right.right - edge) < 1;
        })`);
        assert.equal(fits, true, `${language} ${width}px`);
      }
    }
    await debuggerSession.sendCommand('Emulation.clearDeviceMetricsOverride');
    await run(`window.mtAigis.invoke('clicker:settings', {keyCode: ${JSON.stringify(config.clicker.keyCode)}})`);
    for (const enabled of [false, true]) {
      await run("document.getElementById('clicker-enabled').click()");
      await until(async () => (await run("window.mtAigis.invoke('config:get')")).clicker.enabled === enabled);
      assert.equal(await run("document.getElementById('btn-story-skip').getClientRects().length > 0"), enabled);
    }
  } finally {
    debuggerSession.detach();
  }

  for (const theme of ['dark', 'light', 'system']) {
    await changeSelect('color-mode-select', theme);
    await until(() => nativeTheme.themeSource === theme);
    await until(() => run(`matchMedia('(prefers-color-scheme: dark)').matches === ${nativeTheme.shouldUseDarkColors}`));
  }
  await new Promise(resolve => {
    window.once('closed', resolve);
    window.close();
  });
  console.log(`Desktop smoke test passed on ${process.platform}/${process.arch} using ${config.storage.temporary ? 'temporary storage' : 'protected storage'}.`);
  app.quit();
}

smoke().catch(error => {
  console.error(error);
  app.exit(1);
});

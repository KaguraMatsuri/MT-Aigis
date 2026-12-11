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
const source = path.join(scratch, 'application');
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
  assert.equal(config.storage.healthy, true);
  if (process.env.MT_AIGIS_TEST_STORAGE) {
    assert.equal(config.storage.backend, process.env.MT_AIGIS_TEST_STORAGE);
  }
  assert.equal(config.view.scrollMode, mac ? 'adjusted' : 'system');
  await until(() => run("!document.getElementById('scroll-mode').disabled"));
  assert.equal(await run("document.body.hasAttribute('data-native-frame')"), !mac);
  assert.equal(await run("document.getElementById('btn-mini-window').hidden"), !config.desktop.miniWindow);
  assert.equal(await run("document.getElementById('scroll-speed').classList.contains('hidden')"), !mac);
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
  await changeSelect('scroll-mode', mac ? 'system' : 'adjusted');
  await until(() => run(`document.getElementById('scroll-speed').classList.contains('hidden') === ${mac}`));
  const browser = await run("window.mtAigis.invoke('browser:state')");
  assert.equal(browser.scrollMode, mac ? 'system' : 'adjusted');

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

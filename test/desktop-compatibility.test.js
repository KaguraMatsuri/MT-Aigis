const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createDesktopKeyProvider } = require('../lib/desktop-key');
const { chromeUserAgent, getDesktopCapabilities, normalizeScrollMode } = require('../lib/desktop-platform');
const { PlainVault } = require('../lib/plain-vault');
const { SecureConfigStore, defaultConfig, decryptEnvelope, encryptEnvelope } = require('../lib/secure-config');
const { assetName, desktopUpdateTarget, legacyUpdatesAvailable, manifestName, updateManifestUrl, validateDesktopManifest } = require('../lib/update-targets');
const { createManifest, verifyDesktopTarget, verifyRelease, verifyUploadedAssets } = require('../scripts/desktop-release');
const vaultFixtures = require('./fixtures/vault-formats.json');

function scratch(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-aigis-desktop-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function systemStorage(backend, accountKey = crypto.randomBytes(32)) {
  return {
    getSelectedStorageBackend: () => backend,
    isEncryptionAvailable: () => true,
    encryptString: text => Buffer.from(JSON.stringify(encryptEnvelope(text, accountKey))),
    decryptString: encrypted => decryptEnvelope(JSON.parse(encrypted), accountKey).toString('utf8'),
  };
}

test('selects the native desktop capabilities, wheel defaults, and platform user agent', () => {
  for (const platform of ['darwin', 'win32']) {
    const capabilities = getDesktopCapabilities(platform);
    assert.ok(capabilities.miniWindow && capabilities.miniOpacity && capabilities.miniHover);
  }
  assert.equal(getDesktopCapabilities('linux', { DISPLAY: ':0' }).miniWindow, true);
  assert.equal(getDesktopCapabilities('linux', { DISPLAY: ':0' }).miniHover, false);
  assert.equal(getDesktopCapabilities('linux', { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0' }).alwaysOnTop, false);
  assert.equal(getDesktopCapabilities('linux', { WAYLAND_DISPLAY: 'wayland-0' }, 'x11').miniWindow, true);
  assert.equal(normalizeScrollMode(undefined, 'darwin'), 'adjusted');
  assert.equal(normalizeScrollMode(undefined, 'win32'), 'system');
  assert.equal(normalizeScrollMode(undefined, 'linux'), 'system');
  assert.equal(normalizeScrollMode('adjusted', 'linux'), 'adjusted');
  assert.match(chromeUserAgent('156.0', 'win32', 'arm64'), /Windows NT 10\.0; Win64; ARM64/);
  assert.match(chromeUserAgent('156.0', 'linux', 'x64'), /Linux x86_64/);
});

test('Windows and Linux reopen encrypted settings with the same account, preserving data on a failed unlock', t => {
  for (const platform of ['win32', 'linux']) {
    const directory = scratch(t);
    const backend = systemStorage('gnome_libsecret');
    const provider = createDesktopKeyProvider(directory, backend, platform);
    const store = new SecureConfigStore(directory, { keyProvider: provider });
    const settings = defaultConfig();
    settings.proxy = { enabled: true, scheme: 'http', host: 'proxy.example.test', port: '8080' };
    settings.view.scrollMode = 'adjusted';
    store.save(settings);
    const config = fs.readFileSync(store.filePath);
    assert.ok(!config.includes('proxy.example.test'));
    assert.ok(!fs.existsSync(store.fallbackKeyPath));
    assert.ok(!fs.readFileSync(path.join(directory, 'desktop-key.enc')).includes(store.getOrCreateKey().toString('base64')));
    const opened = new SecureConfigStore(directory, { keyProvider: createDesktopKeyProvider(directory, backend, platform) });
    assert.deepEqual(opened.load(), settings);
    const locked = new SecureConfigStore(directory, { keyProvider: createDesktopKeyProvider(directory, systemStorage('gnome_libsecret'), platform) });
    locked.load();
    assert.equal(locked.getStatus().healthy, false);
    assert.throws(() => locked.save(defaultConfig()));
    assert.deepEqual(fs.readFileSync(store.filePath), config);
  }
});

test('blocks Linux basic storage and migrates a readable old local key without changing the config envelope', t => {
  const directory = scratch(t);
  const basic = createDesktopKeyProvider(directory, systemStorage('basic_text'), 'linux');
  assert.equal(basic.available, false);
  assert.throws(() => basic.load({ existingConfig: false }), /unavailable/);
  const temp = new SecureConfigStore(directory, { temporary: true });
  temp.save(defaultConfig());
  assert.equal(temp.getStatus().temporary, true);
  assert.deepEqual(fs.readdirSync(directory), []);

  const legacy = crypto.randomBytes(32);
  fs.writeFileSync(temp.fallbackKeyPath, legacy);
  const config = JSON.stringify(encryptEnvelope(JSON.stringify(defaultConfig()), legacy));
  fs.writeFileSync(temp.filePath, config);
  const unavailable = new SecureConfigStore(directory, { keyProvider: basic });
  unavailable.load();
  assert.equal(unavailable.getStatus().healthy, false);
  assert.deepEqual(fs.readFileSync(temp.fallbackKeyPath), legacy);
  const protectedProvider = createDesktopKeyProvider(directory, systemStorage('kwallet6'), 'linux');
  const migrated = new SecureConfigStore(directory, { keyProvider: protectedProvider });
  assert.deepEqual(migrated.load(), defaultConfig());
  assert.equal(fs.readFileSync(temp.filePath, 'utf8'), config);
  assert.equal(fs.existsSync(temp.fallbackKeyPath), false);
  assert.deepEqual(migrated.getOrCreateKey(), legacy);
});

test('migrates both old vault formats to the current account key without exposing unreadable data', t => {
  const directory = scratch(t);
  const userKey = crypto.randomBytes(32);
  for (const format of ['plain', 'embeddedKeyV2']) {
    const file = path.join(directory, `${format}.json`);
    fs.writeFileSync(file, JSON.stringify(vaultFixtures[format]));
    const vault = new PlainVault(file, () => userKey);
    assert.deepEqual(vault.load(), vaultFixtures.credentials);
    const protectedFile = fs.readFileSync(file, 'utf8');
    assert.equal(JSON.parse(protectedFile).keySource, 'user');
    assert.throws(() => new PlainVault(file), /protected vault key provider/);
    assert.throws(() => new PlainVault(file, () => Buffer.alloc(32)).load());
    assert.equal(fs.readFileSync(file, 'utf8'), protectedFile);
  }
});

test('requires the original desktop key for a protected vault even if there is no config file', t => {
  for (const platform of ['win32', 'linux']) {
    const directory = scratch(t);
    const backend = systemStorage('gnome_libsecret');
    const file = path.join(directory, 'vault.json');
    const keyFile = path.join(directory, 'desktop-key.enc');
    const original = JSON.stringify(vaultFixtures.userKeyV2);
    fs.writeFileSync(file, original);
    const openStore = () => new SecureConfigStore(directory, {
      keyProvider: createDesktopKeyProvider(directory, backend, platform),
      hasProtectedVault: () => PlainVault.usesUserKey(file),
    });
    const locked = openStore();
    locked.load();
    assert.equal(locked.getStatus().healthy, false);
    assert.equal(fs.existsSync(keyFile), false);
    assert.equal(fs.readFileSync(file, 'utf8'), original);

    fs.writeFileSync(keyFile, backend.encryptString(Buffer.alloc(32, 7).toString('base64')));
    const recovered = openStore();
    recovered.load();
    assert.deepEqual(new PlainVault(file, () => recovered.getOrCreateKey()).load(), vaultFixtures.credentials);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  }
});

test('isolates each platform update manifest and ends the 32-bit channel on Electron 43 EOL', t => {
  assert.equal(desktopUpdateTarget('win32', 'arm64'), 'win-arm64');
  assert.equal(desktopUpdateTarget('win32', 'ia32'), 'win-ia32');
  for (const distro of ['ubuntu', 'debian']) assert.equal(desktopUpdateTarget('linux', 'x64', distro), 'linux-x64-deb');
  assert.equal(desktopUpdateTarget('linux', 'x64', 'arch'), 'linux-x64-pacman');
  assert.equal(desktopUpdateTarget('linux', 'arm64', 'debian'), '');
  assert.equal(legacyUpdatesAvailable(new Date('2027-01-04T23:59:59Z')), true);
  assert.equal(legacyUpdatesAvailable(new Date('2027-01-05T00:00:00Z')), false);
  assert.match(updateManifestUrl('win-ia32', '2.0.0'), /\/download\/v2\.0\.0-winx86\/latest-win-ia32\.json$/);
  assert.match(updateManifestUrl('win-arm64'), /\/latest\/download\/latest-win-arm64\.json$/);
});

test('release verification rejects wrong targets, modified downloads, incomplete staging and mismatched upload digests', async t => {
  const directory = scratch(t);
  const target = 'win-ia32';
  const version = '2.0.0';
  const name = assetName(target, version);
  const file = path.join(directory, name);
  fs.writeFileSync(file, 'installer');
  await createManifest(target, directory, version);
  const manifestFile = path.join(directory, manifestName(target));
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  assert.throws(() => validateDesktopManifest(manifest, 'win-x64'), /target/);
  assert.throws(() => validateDesktopManifest({ ...manifest, channel: 'stable' }, target), /asset/);
  assert.throws(() => validateDesktopManifest({ ...manifest, asset: { ...manifest.asset, url: manifest.asset.url.replace('-winx86/', '/') } }, target), /URL/);
  const names = await verifyRelease(directory, 'legacy', version);
  const records = names.map(name => {
    const bytes = fs.readFileSync(path.join(directory, name));
    return { name, size: bytes.length, state: 'uploaded', digest: `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}` };
  });
  await verifyUploadedAssets(directory, names, records);
  await assert.rejects(verifyUploadedAssets(directory, names, [records[0]]), /asset set/);
  await assert.rejects(verifyUploadedAssets(directory, names, [{ ...records[0], digest: 'sha256:wrong' }, records[1]]), /does not match/);
  const extra = path.join(directory, 'extra.exe');
  fs.writeFileSync(extra, 'extra');
  await assert.rejects(verifyRelease(directory, 'legacy', version), /asset set/);
  fs.unlinkSync(extra);
  fs.writeFileSync(file, 'corrupted');
  await assert.rejects(verifyDesktopTarget(target, directory, version), /SHA-512/);
});

test('portable Linux updates stay independent from distribution packages', async t => {
  const directory = scratch(t);
  const target = 'linux-x64-appimage';
  for (const distro of ['ubuntu', 'debian', 'arch', '']) {
    assert.equal(desktopUpdateTarget('linux', 'x64', distro, true), target);
  }
  assert.equal(desktopUpdateTarget('linux', 'arm64', 'ubuntu', true), '');
  assert.equal(desktopUpdateTarget('win32', 'x64', '', true), 'win-x64');
  const name = 'MT-Aigis-2.0.0-linux-x64.AppImage';
  fs.writeFileSync(path.join(directory, name), 'portable');
  await createManifest(target, directory, '2.0.0');
  assert.deepEqual(await verifyDesktopTarget(target, directory, '2.0.0'), [name, 'latest-linux-x64-appimage.json']);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, manifestName(target)), 'utf8'));
  for (const other of ['linux-x64-deb', 'linux-x64-pacman', 'win-x64']) {
    assert.throws(() => validateDesktopManifest(manifest, other), /target/);
    assert.throws(() => validateDesktopManifest({ ...manifest, target: other }, other), /asset/);
  }
});

test('Windows OCR packaging uses matching app-local CRT files, including ia32', t => {
  const { copyWindowsRuntime } = require('../scripts/windows-ocr-runtime');
  const root = scratch(t);
  for (const [arch, machine] of [['x86', 0x14c], ['arm64', 0xaa64], ['x64', 0x8664]]) {
    const source = path.join(root, arch, 'Microsoft.VC143.CRT');
    const dest = path.join(root, arch, '游戏 テスト & (1)');
    fs.mkdirSync(source, { recursive: true });
    fs.mkdirSync(dest);
    const bytes = Buffer.alloc(96);
    bytes.write('MZ');
    bytes.writeUInt32LE(64, 60);
    bytes.write('PE', 64);
    bytes.writeUInt16LE(machine, 68);
    const names = ['msvcp140.dll', 'msvcp140_1.dll', 'vcruntime140.dll'];
    if (arch === 'x64') names.push('vcruntime140_1.dll');
    for (const name of names) fs.writeFileSync(path.join(source, name), bytes);
    copyWindowsRuntime(dest, arch, root);
    assert.deepEqual(fs.readdirSync(dest).sort(), names.sort());
    fs.writeFileSync(path.join(source, names[0]), Buffer.alloc(96));
    assert.throws(() => copyWindowsRuntime(dest, arch, root), /msvcp140/);
    fs.unlinkSync(path.join(source, names[0]));
    assert.throws(() => copyWindowsRuntime(dest, arch, root), /ENOENT/);
  }
});

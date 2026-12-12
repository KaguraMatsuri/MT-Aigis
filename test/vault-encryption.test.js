const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const codec = require('../lib/aes-gcm-v2');
const formats = require('./fixtures/vault-formats.json');

const fixture = formats.credentials;
const fixtureKey = Buffer.alloc(32, 7);
const vaultPath = '/virtual/vault.json';

function harness(initialContent) {
  const disk = new Map();
  let reads = 0;
  let writes = 0;
  let failWrite = false;
  let failRenameTo = '';
  let corruptTemporary = false;
  if (initialContent !== undefined) disk.set(vaultPath, initialContent);
  const fakeFs = {
    mkdirSync() {}, chmodSync() {},
    existsSync(file) { return disk.has(file); },
    readFileSync(file) {
      if (file === vaultPath) reads++;
      return disk.get(file);
    },
    statSync() { return { mtime: new Date(0) }; },
    writeFileSync(file, content, options) {
      assert.equal(options.mode, 0o600);
      assert.equal(options.flag, 'wx');
      assert.equal(options.flush, true);
      if (failWrite) throw new Error('fixture disk full');
      writes++;
      disk.set(file, corruptTemporary ? JSON.stringify(formats.userKeyV2) : content);
    },
    renameSync(from, to) {
      if (to === failRenameTo) throw new Error('fixture rename failure');
      disk.set(to, disk.get(from)); disk.delete(from);
    },
    rmSync(file) { disk.delete(file); },
  };
  const context = vm.createContext({
    Buffer, module: { exports: {} },
    require(name) {
      if (name === 'fs') return fakeFs;
      if (name === './aes-gcm-v2') return codec;
      return require(name);
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'lib/plain-vault.js'), 'utf8'), context);
  const { PlainVault } = context.module.exports;
  return {
    disk, PlainVault,
    vault: new PlainVault(vaultPath, () => fixtureKey),
    reopen(key = fixtureKey) { return new PlainVault(vaultPath, () => key); },
    get reads() { return reads; },
    get writes() { return writes; },
    failWrite(value) { failWrite = value; },
    failRenameTo(file) { failRenameTo = file; },
    corruptTemporary() { corruptTemporary = true; },
  };
}

function legacyMigration(h) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const first = source.indexOf('function openProfileVault(');
  const last = source.indexOf('function maskSecret(', first);
  const importStart = source.indexOf("ipcMain.handle('vault:migrate-plaintext'");
  const importEnd = source.indexOf("ipcMain.handle('vault:copy'", importStart);
  const handlers = new Map();
  const context = vm.createContext({
    LEGACY_CREDENTIAL_FILES: ['/virtual/legacy.json', '/virtual/older.json'],
    fs: { existsSync(file) { return h.disk.has(file); } },
    PlainVault: h.PlainVault,
    vault: h.reopen(),
    store: { getOrCreateKey: () => fixtureKey },
    ipcMain: { handle(channel, handler) { handlers.set(channel, handler); } },
    requireVault: () => context.vault,
    vaultViewModel: () => context.vault.status(true),
    logs: [],
    debugLog(...parts) { context.logs.push(parts); },
  });
  vm.runInContext(source.slice(first, last), context);
  vm.runInContext(source.slice(importStart, importEnd), context);
  return { context, importLegacy: handlers.get('vault:migrate-plaintext') };
}

test('automatically encrypts an existing plaintext vault without losing login or TOTP data', () => {
  const h = harness(JSON.stringify(formats.plain));
  assert.deepEqual(JSON.parse(JSON.stringify(h.vault.load())), fixture);
  const envelope = JSON.parse(h.disk.get(vaultPath));
  assert.equal(envelope.algorithm, 'aes-256-gcm');
  assert.equal(Buffer.from(envelope.iv, 'base64').length, 12);
  assert.equal(Buffer.from(envelope.tag, 'base64').length, 16);
  for (const value of Object.values(fixture)) assert.equal(h.disk.get(vaultPath).includes(value), false);
  assert.deepEqual(JSON.parse(JSON.stringify(h.reopen().load())), fixture);
  assert.equal(h.writes, 1);
});

for (const [format, versions] of [
  ['plain', 'v1.0.0.1, v1.1.0, v1.2.0'],
  ['embeddedKeyV2', 'v1.3.0, v1.4.0, v1.5.0, v1.5.1, v1.6.0'],
  ['userKeyV2', 'per-user vault v2'],
]) {
  test(`reads ${versions} through startup and preserves all credential fields`, () => {
    const original = JSON.stringify(formats[format]);
    const h = harness(original);
    const { context } = legacyMigration(h);
    context.migrateLegacyCredentials();
    const updated = h.disk.get(vaultPath);
    assert.equal(JSON.parse(updated).keySource, 'user');
    assert.equal(h.writes, format === 'userKeyV2' ? 0 : 1);
    assert.deepEqual(JSON.parse(JSON.stringify(h.reopen().load())), fixture);
    context.migrateLegacyCredentials();
    assert.equal(h.disk.get(vaultPath), updated);
  });
}

test('migrates the legacy TOTP field and keeps encrypted status reads at one file read each', () => {
  const h = harness(JSON.stringify({ email: fixture.email, password: fixture.password, twoFactorCode: fixture.twofa }));
  assert.equal(h.vault.status(true).data.twofa, fixture.twofa);
  for (let i = 0; i < 60; i++) h.vault.status(true);
  assert.equal(h.reads, 61);
  assert.equal(h.writes, 1);
  assert.equal('data' in h.vault.status(), false);
});

test('uses fresh IVs on saves while remaining readable by a new vault instance', () => {
  const h = harness();
  h.vault.save(fixture);
  const first = JSON.parse(h.disk.get(vaultPath));
  h.vault.save(fixture);
  const second = JSON.parse(h.disk.get(vaultPath));
  assert.notEqual(first.iv, second.iv);
  assert.notEqual(first.data, second.data);
  assert.deepEqual(JSON.parse(JSON.stringify(h.reopen().load())), fixture);
});

test('keeps the original plaintext file when migration cannot be written', () => {
  const original = JSON.stringify(fixture);
  const h = harness(original);
  h.failWrite(true);
  const status = h.vault.status(true);
  assert.match(status.error, /fixture disk full/);
  assert.equal('data' in status, false);
  assert.equal(h.disk.get(vaultPath), original);
  h.failWrite(false);
  assert.equal(h.vault.load().password, fixture.password);
});

test('keeps the original plaintext file when atomic replacement fails', () => {
  const original = JSON.stringify(fixture);
  const h = harness(original);
  h.failRenameTo(vaultPath);
  assert.ok(h.vault.status().error);
  assert.equal(h.disk.get(vaultPath), original);
  assert.equal(h.disk.size, 1);
  h.failRenameTo('');
  assert.equal(h.vault.load().password, fixture.password);
});

test('keeps original credentials if the replacement decodes to different values', () => {
  const original = JSON.stringify({ ...fixture, password: 'different fixture' });
  const h = harness(original);
  h.corruptTemporary();
  assert.match(h.vault.status().error, /could not be verified/);
  assert.equal(h.disk.get(vaultPath), original);
  assert.equal(h.disk.size, 1);
});

test('rejects tampering or a wrong key without replacing the encrypted vault', () => {
  const h = harness();
  h.vault.save(fixture);
  const original = h.disk.get(vaultPath);
  assert.throws(() => h.reopen(Buffer.alloc(32, 8)).load());
  assert.equal(h.disk.get(vaultPath), original);
  const damaged = JSON.parse(original);
  const ciphertext = Buffer.from(damaged.data, 'base64');
  ciphertext[0] ^= 1;
  damaged.data = ciphertext.toString('base64');
  const corrupted = JSON.stringify(damaged);
  h.disk.set(vaultPath, corrupted);
  assert.ok(h.vault.status().error);
  assert.equal(h.disk.get(vaultPath), corrupted);
});

test('rejects unsupported encrypted formats instead of migrating them as empty plaintext', () => {
  const h = harness();
  h.vault.save(fixture);
  const damaged = JSON.parse(h.disk.get(vaultPath));
  damaged.version = 999;
  const original = JSON.stringify(damaged);
  h.disk.set(vaultPath, original);
  assert.ok(h.vault.status().error);
  assert.equal(h.disk.get(vaultPath), original);
});

test('leaves unrecognized or malformed vault files intact during both load and save', () => {
  for (const record of [{ version: 999 }, { unknown: {} }, { password: {} }, null, []]) {
    const original = JSON.stringify(record);
    const h = harness(original);
    assert.ok(h.vault.status().error);
    assert.throws(() => h.vault.save(fixture));
    assert.equal(h.disk.get(vaultPath), original);
    assert.equal(h.writes, 0);
  }
});

test('rejects truncated authentication tags without rewriting the vault', () => {
  const h = harness();
  h.vault.save(fixture);
  const damaged = JSON.parse(h.disk.get(vaultPath));
  damaged.tag = Buffer.from(damaged.tag, 'base64').subarray(0, 4).toString('base64');
  const original = JSON.stringify(damaged);
  h.disk.set(vaultPath, original);
  assert.ok(h.vault.status().error);
  assert.equal(h.disk.get(vaultPath), original);
});

test('does not create a vault merely by checking a missing file', () => {
  const h = harness();
  assert.equal(h.vault.status().exists, false);
  assert.equal(h.writes, 0);
});

test('automatically imports and encrypts existing legacy login credentials without re-entry', () => {
  const h = harness();
  h.disk.set('/virtual/legacy.json', JSON.stringify({ ...fixture, twoFactorCode: fixture.twofa, twofa: '' }));
  const { context } = legacyMigration(h);
  context.migrateLegacyCredentials();
  assert.deepEqual(JSON.parse(JSON.stringify(h.vault.load())), fixture);
  assert.equal(JSON.parse(h.disk.get('/virtual/legacy.json')).algorithm, 'aes-256-gcm');
  assert.equal(JSON.parse(h.disk.get('/virtual/legacy.json')).keySource, 'user');
  assert.equal(context.readLegacyCredentials().password, fixture.password);
  const writes = h.writes;
  context.migrateLegacyCredentials();
  assert.equal(h.writes, writes);
});

test('encrypts all legacy files while preserving an already-created current vault', () => {
  const h = harness();
  h.vault.save(fixture);
  h.disk.set('/virtual/legacy.json', JSON.stringify({ ...fixture, password: 'older-password' }));
  h.disk.set('/virtual/older.json', JSON.stringify({ ...fixture, password: 'oldest-password' }));
  legacyMigration(h).context.migrateLegacyCredentials();
  assert.equal(h.vault.load().password, fixture.password);
  assert.equal(JSON.parse(h.disk.get('/virtual/legacy.json')).algorithm, 'aes-256-gcm');
  assert.equal(JSON.parse(h.disk.get('/virtual/older.json')).algorithm, 'aes-256-gcm');
  assert.equal(JSON.parse(h.disk.get('/virtual/older.json')).keySource, 'user');
});

test('does not log credential contents when a legacy file is malformed', () => {
  const h = harness();
  const original = `{"password":"${fixture.password}" broken`;
  h.disk.set('/virtual/legacy.json', original);
  const { context, importLegacy } = legacyMigration(h);
  context.migrateLegacyCredentials();
  assert.equal(context.logs.length, 1);
  assert.equal(JSON.stringify(context.logs).includes(fixture.password), false);
  assert.throws(() => importLegacy(), /No readable legacy credentials/);
  assert.equal(h.vault.exists(), false);
  assert.equal(h.disk.get('/virtual/legacy.json'), original);
});

test('imports readable credentials when a legacy file cannot be replaced', () => {
  const h = harness();
  const legacyPath = '/virtual/legacy.json';
  const original = JSON.stringify(formats.embeddedKeyV2);
  h.disk.set(legacyPath, original);
  h.failRenameTo(legacyPath);
  legacyMigration(h).context.migrateLegacyCredentials();
  assert.deepEqual(JSON.parse(JSON.stringify(h.vault.load())), fixture);
  assert.equal(JSON.parse(h.disk.get(vaultPath)).keySource, 'user');
  assert.equal(h.disk.get(legacyPath), original);
  assert.equal(h.disk.size, 2);
});

test('imports the first readable legacy credentials manually and preserves an existing vault', () => {
  const h = harness();
  h.disk.set('/virtual/legacy.json', JSON.stringify({ email: '' }));
  h.disk.set('/virtual/older.json', JSON.stringify(formats.embeddedKeyV2));
  const { importLegacy } = legacyMigration(h);
  const imported = importLegacy();
  assert.deepEqual(JSON.parse(JSON.stringify(imported.data)), fixture);
  const updated = h.disk.get(vaultPath);
  assert.throws(() => importLegacy(), /already exists/);
  assert.equal(h.disk.get(vaultPath), updated);
});

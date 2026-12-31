const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const { getAutofillSuggestion } = require('../lib/autofill');
const { trustedGameNewsUrl } = require('../lib/game-news');
const root = path.join(__dirname, '..');
const mainSource = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const sidebarSource = fs.readFileSync(path.join(root, 'ui', 'sidebar.js'), 'utf8');

function section(source, start, end) {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex);
  assert.ok(startIndex >= 0 && endIndex > startIndex);
  return source.slice(startIndex, endIndex);
}

function mainHarness(options = {}) {
  const saved = [];
  const notifications = [];
  const calls = { preferred: 0, locale: 0, menu: 0, about: 0 };
  const context = vm.createContext({
    AUTHOR_NAME: 'No.zomu (KaguraMatsuri)',
    currentConfig: { view: { language: options.language || 'auto' } },
    updateState: { status: 'idle', message: '', version: '', error: '' },
    updateMessage: null,
    overlayState: null,
    updateProgressFallback: false,
    sendToRenderer(channel, state) { notifications.push({ channel, state }); },
    debugLog() {},
    app: {
      getPreferredSystemLanguages() {
        calls.preferred += 1;
        return options.preferred || [];
      },
      getLocale() {
        calls.locale += 1;
        return options.locale || '';
      },
    },
    store: { save(config) { saved.push(JSON.parse(JSON.stringify(config))); } },
    configureAboutPanel() { calls.about += 1; },
    buildAppMenu() { return []; },
    Menu: { setApplicationMenu() { calls.menu += 1; } },
    getPublicConfig() {
      return { view: { ...context.currentConfig.view, effectiveLanguage: context.effectiveLanguage() } };
    },
    trustedGameNewsUrl,
  });
  vm.runInContext([
    section(mainSource, 'const APP_TEXT =', 'app.commandLine.appendSwitch'),
    section(mainSource, 'function appText(', 'function updateErrorMessageKey('),
    section(mainSource, 'function normalizeLanguage(', 'function applyOverlayBounds('),
    section(mainSource, 'function setLanguage(', 'function getScrollLevel('),
  ].join('\n'), context);
  return { context, calls, saved, notifications };
}

test('detects Chinese scripts and regions from the preferred system language', () => {
  for (const locale of ['zh-Hant', 'zh-Hant-TW', 'zh-Hant-CN', 'zh-TW', 'zh-HK', 'zh-MO', 'ZH_hant_HK']) {
    const harness = mainHarness({ preferred: [locale], locale: 'en-US' });
    assert.equal(harness.context.effectiveLanguage(), 'zh-Hant', locale);
    assert.equal(harness.calls.locale, 0);
  }
  for (const locale of ['zh', 'zh-CN', 'zh-SG', 'zh-Hans', 'zh-Hans-TW']) {
    assert.equal(mainHarness({ preferred: [locale] }).context.effectiveLanguage(), 'zh', locale);
  }
  assert.equal(mainHarness({ preferred: ['ja-JP'] }).context.effectiveLanguage(), 'ja');
  assert.equal(mainHarness({ preferred: ['en-GB'] }).context.effectiveLanguage(), 'en');
});

test('respects system preference order and falls back when language tags are unavailable', () => {
  const cases = [
    { preferred: ['en-US', 'zh-Hant'], locale: 'zh-TW', expected: 'en' },
    { preferred: ['fr-FR', 'zh-Hant', 'en-US'], expected: 'zh-Hant' },
    { preferred: ['not a locale', '', 'ja-JP'], expected: 'ja' },
    { preferred: [], locale: 'zh-TW', expected: 'zh-Hant' },
    { preferred: ['fr-FR'], locale: 'zh-CN', expected: 'zh' },
    { preferred: ['fr-FR'], locale: 'not a locale', expected: 'en' },
  ];
  for (const options of cases) {
    assert.equal(mainHarness(options).context.effectiveLanguage(), options.expected);
  }
});

test('preserves manual choices, saves Traditional Chinese, and resolves Auto without changing its stored value', () => {
  for (const language of ['zh', 'zh-Hant', 'en', 'ja']) {
    const harness = mainHarness({ language, preferred: ['zh-Hant'] });
    assert.equal(harness.context.effectiveLanguage(), language);
    assert.equal(harness.calls.preferred, 0);
  }
  const harness = mainHarness({ preferred: ['zh-TW'] });
  assert.equal(harness.context.setLanguage('zh-Hant').effectiveLanguage, 'zh-Hant');
  assert.equal(harness.saved[0].view.language, 'zh-Hant');
  assert.equal(harness.context.setLanguage('auto').effectiveLanguage, 'zh-Hant');
  assert.equal(harness.saved[1].view.language, 'auto');
  assert.equal(harness.calls.menu, 2);
  assert.equal(harness.calls.about, 2);
  assert.equal(harness.context.normalizeLanguage('unsupported'), 'auto');
});

test('provides complete dictionaries in all supported languages and preserves interpolation', () => {
  const main = mainHarness({ language: 'zh-Hant' });
  const appTables = vm.runInContext('APP_TEXT', main.context);
  const placeholders = text => (text.match(/\{\w+\}/g) || []).sort();
  for (const language of ['zh-Hant', 'en', 'ja']) {
    assert.deepEqual(Object.keys(appTables[language]).sort(), Object.keys(appTables.zh).sort());
    for (const [key, text] of Object.entries(appTables[language])) {
      assert.ok(text.trim(), key);
      assert.deepEqual(placeholders(text), placeholders(appTables.zh[key]), key);
    }
  }
  for (const lang of ['zh', 'zh-Hant', 'en', 'ja']) {
    const message = main.context.appText('updateAppImageReady', { file: 'MT-Aigis.AppImage' }, lang);
    assert.ok(message.endsWith('MT-Aigis.AppImage'));
    assert.ok(appTables[lang].updatePackageReady.startsWith(message.split(' MT-Aigis.AppImage')[0]));
  }
  assert.equal(main.context.appText('aboutMenu'), '關於 MT-Aigis');
  assert.equal(main.context.appText('updateAvailable', { version: '2.0.0' }), '發現新版本 2.0.0');
  assert.equal(main.context.appText('updateDownloadingPercent', { percent: 42 }), '正在下載 42%...');

  const sidebar = vm.createContext({});
  vm.runInContext(section(sidebarSource, '  var scrollLabels =', '  var pingFields ='), sidebar);
  for (const language of ['zh-Hant', 'en', 'ja']) {
    assert.deepEqual(Object.keys(sidebar.i18n[language]).sort(), Object.keys(sidebar.i18n.zh).sort());
    for (const [key, text] of Object.entries(sidebar.i18n[language])) {
      assert.equal(typeof text, 'string', key);
      assert.ok(text.length > 0, key);
      assert.deepEqual(placeholders(text), placeholders(sidebar.i18n.zh[key]), key);
    }
    assert.equal(sidebar.scrollLabels[language].length, 5);
  }
});

test('relocalizes download progress and errors without replacing their update state', () => {
  const { context, notifications } = mainHarness({ language: 'en' });
  const release = { version: '1.5.1' };
  context.setUpdateState('downloading', 'updateDownloadingPercent', { version: '1.5.1', release }, { percent: 42 });
  for (const [language, message] of [
    ['en', 'Downloading 42%...'],
    ['ja', 'ダウンロード中 42%...'],
    ['zh-Hant', '正在下載 42%...'],
    ['zh', '正在下载 42%...'],
  ]) {
    context.setLanguage(language);
    const event = notifications.at(-1);
    assert.equal(event.channel, 'update:state');
    assert.equal(event.state.status, 'downloading');
    assert.equal(event.state.message, message);
    assert.equal(event.state.version, '1.5.1');
    assert.equal(event.state.release, release);
  }
  context.setUpdateState('error', 'updateFailed', { version: '', release: null });
  context.setLanguage('ja');
  assert.equal(context.updateState.status, 'error');
  assert.equal(context.updateState.error, '更新に失敗しました');
});

test('switches sidebar text, connection failures and accessible labels without clearing progress', async () => {
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {
      textContent: '',
      value: '3',
      dataset: {},
      classList: { contains() { return false; } },
      querySelectorAll() { return []; },
      classList: { contains() { return false; }, toggle() {} },
      setAttribute(name, value) { this[name] = value; },
    });
    return nodes.get(id);
  }
  const label = { dataset: { i18n: 'tabSettings' } };
  const aria = { dataset: { i18nAria: 'customUrl' }, setAttribute(name, value) { this[name] = value; } };
  const tooltip = { dataset: { i18nTitle: 'miniWindow' } };
  const ping = node('ping-proton');
  const document = {
    documentElement: {},
    querySelectorAll(selector) {
      if (selector === '[data-i18n]') return ping.dataset.i18n ? [label, ping] : [label];
      return { '[data-i18n-aria]': [aria], '[data-i18n-title]': [tooltip] }[selector];
    },
  };
  const context = vm.createContext({
    document,
    byId: node,
    currentLanguage: 'zh',
    updateStatus: null,
    customUrlEditing: false,
    alwaysOnTopEnabled: false,
    storageStatus: null,
    gameNewsState: null,
    telemetryState: null,
    vaultState: { exists: true, fields: { email: '-***', password: '***', twofa: '***' } },
    networkStatus: { ip: '', error: 'net::ERR_TUNNEL_CONNECTION_FAILED' },
    pingTasks: {},
    pingFields: { proton: ping },
    api: { async invoke() { return { ok: false, status: 0 }; } },
    syncMuteState() {},
    applyAlwaysOnTopState() {},
    updateTotpProgress() {},
  });
  vm.runInContext([
    section(sidebarSource, '  var scrollLabels =', '  var pingFields ='),
    section(sidebarSource, '  function t(', '  function errorText('),
    section(sidebarSource, '  function applyLanguage(', '  function showPage('),
    section(sidebarSource, '  function renderNetworkStatus(', '  function refreshNetworkStatus('),
    section(sidebarSource, '  function runPing(', '  function renderCache('),
    section(sidebarSource, '  function updateText(', '  function isGamePageVisible('),
    section(sidebarSource, '  function renderClickerLabels(', '  function renderClickerHold('),
    section(sidebarSource, '  function renderVault(', '  function refreshVault('),
    section(sidebarSource, '  function updateUpdateState(', '  function telemetryStatusKey('),
  ].join('\n'), context);
  node('story-skip-key').textContent = 'S';
  context.applyLanguage('zh-Hant');
  assert.equal(document.documentElement.lang, 'zh-Hant');
  assert.equal(label.textContent, '設定');
  assert.equal(aria['aria-label'], '連結');
  assert.equal(node('scroll-level-label').textContent, '標準');
  assert.equal(tooltip.title, '摸魚模式');
  assert.equal(node('btn-story-skip').title, '跳過劇情[S]');
  assert.equal(node('vault-status-copy').textContent, '點擊即可複製');
  assert.equal(node('network-ip').textContent, '偵測失敗');
  context.applyLanguage('en');
  assert.equal(label.textContent, 'Settings');
  assert.equal(node('btn-story-skip').title, 'Skip Story[S]');
  assert.equal(node('vault-status-copy').textContent, 'Click to copy');
  assert.equal(node('network-ip').textContent, 'Check failed');
  context.updateUpdateState({ status: 'downloading', message: 'Downloading 42%...' });
  context.applyLanguage('ja');
  assert.equal(label.textContent, '設定');
  assert.equal(node('btn-story-skip').title, 'ストーリースキップ[S]');
  assert.equal(node('vault-status-copy').textContent, 'クリックでコピー');
  assert.equal(node('network-ip').textContent, '確認失敗');
  assert.equal(node('update-state').textContent, 'Downloading 42%...');
  context.updateUpdateState({ status: 'downloading', message: 'ダウンロード中 42%...' });
  assert.equal(node('update-state').textContent, 'ダウンロード中 42%...');
  context.applyLanguage('zh');
  assert.equal(document.documentElement.lang, 'zh-CN');
  assert.equal(label.textContent, '设置');
  assert.equal(node('vault-status-copy').textContent, '点击即可复制');
  assert.equal(node('network-ip').textContent, '检测失败');
  await context.runPing('proton');
  assert.equal(ping.textContent, '失败');
  context.applyLanguage('en');
  assert.equal(ping.textContent, 'Failed');
});

test('renders the Traditional Chinese About window using the existing query parameters', () => {
  const source = fs.readFileSync(path.join(root, 'ui', 'about.html'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
  const nodes = new Map();
  const document = {
    documentElement: {},
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, {});
      return nodes.get(id);
    },
    querySelectorAll() { return []; },
  };
  vm.runInNewContext(source, {
    URLSearchParams,
    document,
    location: { search: '?lang=zh-Hant&version=1.2.0&author=' + encodeURIComponent('No.zomu (KaguraMatsuri)') },
    window: {},
  });
  assert.equal(document.documentElement.lang, 'zh-Hant');
  assert.equal(document.title, '關於 MT-Aigis');
  assert.equal(nodes.get('contact-label').textContent, '聯絡方式');
  assert.equal(nodes.get('version-value').textContent, '1.2.0');
  assert.equal(nodes.get('author-value').textContent, 'No.zomu (KaguraMatsuri)');
});

test('keeps Traditional Chinese through overlay state updates and rendering', () => {
  const main = mainHarness();
  const state = main.context.normalizeOverlayState({
    kind: 'app-update', language: 'zh-Hant', kicker: '下個版本', title: 'MT-Aigis', body: '繁體說明', closeLabel: '稍後', visitLabel: '下載更新',
  });
  const updated = main.context.normalizeOverlayState({ kind: 'app-update', body: '更新說明' }, state);
  assert.equal(updated.language, 'zh-Hant');
  let onState;
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, { dataset: {}, addEventListener() {}, removeAttribute() {}, showModal() { this.open = true; }, focus() {} });
    return nodes.get(id);
  }
  const document = {
    documentElement: {},
    getElementById: node,
    querySelector: node,
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'ui', 'native-overlay.js'), 'utf8'), {
    document,
    window: { mtAigisOverlay: { onState(listener) { onState = listener; } } },
    setTimeout() {},
  });
  onState(updated);
  assert.equal(document.documentElement.lang, 'zh-Hant');
  assert.equal(node('native-overlay-body').textContent, '更新說明');
  assert.equal(node('native-overlay-close').textContent, '稍後');
  assert.equal(node('native-overlay-open').textContent, '下載更新');
});

test('passes the effective client language through the existing autofill suggestion request', () => {
  const main = mainHarness({ preferred: ['zh-Hant'] });
  let handler;
  Object.assign(main.context, {
    ipcMain: { handle(channel, callback) { assert.equal(channel, 'autofill:suggestion'); handler = callback; } },
    assertTrustedAutofillFrame() {},
    vault: { status() { return { exists: true, data: { email: 'test@example.com', password: 'secret', twofa: '' } }; } },
    getAutofillSuggestion,
  });
  vm.runInContext(section(mainSource, "ipcMain.handle('autofill:suggestion'", "ipcMain.handle('autofill:fill'"), main.context);
  const suggestion = handler({});
  assert.equal(suggestion.language, 'zh-Hant');
  assert.equal(suggestion.available, true);
  assert.equal(suggestion.label, 'test@example.com');
  assert.equal(JSON.stringify(suggestion).includes('secret'), false);
});

test('the Windows directory wizard and custom installer checks include all four locales', () => {
  const { nsis } = require('../package.json').build;
  assert.equal(nsis.oneClick, false);
  assert.equal(nsis.allowToChangeInstallationDirectory, true);
  assert.deepEqual(nsis.installerLanguages, ['en_US', 'zh_CN', 'zh_TW', 'ja_JP']);
  const script = fs.readFileSync(path.join(root, nsis.include), 'utf8');
  const keys = [...script.matchAll(/MessageBox .*"\$\((\w+)\)"/g)].map(match => match[1]);
  assert.ok(keys.length);
  for (const key of keys) {
    const ids = [...script.matchAll(/^LangString (\w+) (\d+) "[^"\r\n]+"/gm)]
      .filter(match => match[1] === key).map(match => Number(match[2]));
    assert.deepEqual(ids.sort(), [1028, 1033, 1041, 2052], key);
  }
});

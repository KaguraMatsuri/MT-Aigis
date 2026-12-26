const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/sidebar.js'), 'utf8');
const turn = () => new Promise(setImmediate);
const item = { title: 'お知らせ', url: 'https://aigis1000.jp/notification/detail/id/3' };

function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return source.slice(a, b);
}

function element() {
  const handlers = {};
  return {
    value: '', dataset: {}, children: [], classList: { toggle() {} }, focus() {},
    addEventListener(name, fn) { handlers[name] = fn; },
    fire(name, target) { return handlers[name]({ target, preventDefault() {} }); },
    appendChild(child) { child.parent = this; this.children.push(child); },
    get isConnected() { return !this.detached && (!this.parent || this.parent.isConnected); },
    get textContent() { return this.text || ''; },
    set textContent(text) {
      for (const child of this.children) child.detached = true;
      this.children = [];
      this.text = text;
    },
  };
}

async function harness(autoNews = true) {
  const calls = [], listeners = {}, nodes = {}, handlers = {
    'native-overlay:open': () => true,
    'native-overlay:update': () => true,
    'game-news:detail': () => ({ ...item, body: '原文' }),
    'translation:titles': () => ['Title'],
    'translation:detail': () => ({ title: 'Title', body: 'Body' }),
  };
  const byId = id => nodes[id] ??= element();
  const config = { endpoint: 'https://example.com/chat/completions', model: 'model', hasKey: true, autoNews, localOcr: true, continuous: false };
  const context = vm.createContext({
    document: { createElement: element }, byId,
    currentLanguage: 'en', newsCategoryKeys: { important: 'important' }, t: key => key,
    api: {
      on(name, fn) { listeners[name] = fn; },
      async invoke(name, data) { calls.push({ name, data }); return handlers[name](data); },
    },
  });
  vm.runInContext([
    section('  var gameNewsState =', '  var sidebarTransitionTask ='),
    section('  function translationMessage(', '  function refreshGameNews('),
    section("  api.on('native-overlay:closed'", "  api.on('telemetry:state'"),
  ].join('\n'), context);
  context.installTranslationSettings(Promise.resolve({ translation: config, storage: { healthy: true } }));
  await turn();
  return {
    config, context, byId, handlers, listeners,
    sent: name => calls.filter(c => c.name === name).map(c => c.data),
    render() {
      context.renderGameNews({ items: [item] });
      return byId('game-news-list').children[0];
    },
  };
}

test('translation preferences isolate drafts, reset cancelled secrets and prevent duplicate saves', async () => {
  const { byId, handlers, sent, config } = await harness(false);
  const fields = byId('translation-fields'), key = byId('translation-key'), endpoint = byId('translation-endpoint');
  const submit = () => byId('translation-settings').fire('submit');
  assert.equal(key.value, '');
  assert.equal(byId('translation-key-hint').hidden, false);
  assert.equal(byId('translation-auto-news').checked, false);
  key.value = 'draft';
  endpoint.value = 'https://different.example/chat';
  fields.fire('input', endpoint);
  assert.equal(key.value, '');
  assert.equal(byId('translation-key-hint').hidden, true);
  handlers['translation:save'] = () => ({ ok: false, error: 'key' });
  await submit();
  assert.equal(byId('translation-message').textContent, 'translationNewKey');
  key.value = 'second-draft';
  byId('translation-cancel').fire('click');
  assert.equal(key.value, '');
  assert.equal(endpoint.value, config.endpoint);
  const pending = Promise.withResolvers();
  handlers['translation:save'] = () => pending.promise;
  key.value = 'replacement';
  fields.fire('input', key);
  const saving = submit();
  assert.equal(fields.disabled, true);
  await submit();
  assert.equal(sent('translation:save').length, 2);
  pending.resolve({ ok: true, translation: { ...config } });
  await saving;
  assert.equal(key.value, '');
  assert.equal(fields.disabled, false);
  assert.equal(byId('translation-save').disabled, true);
});

test('OCR drafts survive failed saves and only a saved mode changes the checkbox baseline', async () => {
  const { byId, config, handlers, sent } = await harness();
  const ocr = byId('translation-local-ocr');
  const save = byId('translation-save');
  const toggle = () => {
    ocr.checked = !ocr.checked;
    byId('translation-fields').fire('input', ocr);
  };
  assert.equal(ocr.checked, true);
  assert.equal(save.disabled, true);
  toggle();
  assert.equal(save.disabled, false);
  handlers['translation:save'] = () => ({ ok: false, error: 'storage' });
  await byId('translation-settings').fire('submit');
  assert.equal(sent('translation:save')[0].localOcr, false);
  assert.equal(ocr.checked, false);
  assert.equal(save.disabled, false);
  byId('translation-cancel').fire('click');
  assert.equal(ocr.checked, true);
  toggle();
  handlers['translation:save'] = ({ localOcr }) => ({ ok: true, translation: { ...config, localOcr } });
  await byId('translation-settings').fire('submit');
  assert.equal(ocr.checked, false);
  assert.equal(save.disabled, true);
  toggle();
  byId('translation-cancel').fire('click');
  assert.equal(ocr.checked, false);
  assert.equal(byId('translation-auto-news').checked, true);
});

test('disabled translation leaves notices original and never sends title or body requests', async () => {
  const h = await harness(false);
  const row = h.render();
  row.fire('click');
  await turn();
  assert.equal(row.children[1].textContent, item.title);
  assert.equal(h.sent('native-overlay:update')[0].body, '原文');
  assert.equal(h.sent('translation:titles').length + h.sent('translation:detail').length, 0);
});

test('notices display original text first, request only URLs and ignore replaced title results', async () => {
  const h = await harness(), pending = Promise.withResolvers();
  h.handlers['translation:titles'] = () => pending.promise;
  const old = h.render();
  assert.equal(old.children[1].textContent, item.title);
  assert.deepEqual(Array.from(h.sent('translation:titles')[0]), [item.url]);
  h.handlers['translation:titles'] = () => ['Title'];
  const row = h.render();
  pending.resolve(['Old']);
  await turn();
  assert.equal(row.children[1].textContent, 'Title');
  assert.equal(h.sent('translation:detail').length, 0);
  row.fire('click');
  await turn();
  assert.deepEqual(h.sent('translation:detail'), [item.url]);
  const updates = h.sent('native-overlay:update');
  assert.deepEqual(updates.map(p => p.body), ['原文', '原文']);
  assert.equal(updates[0].bilingual, true);
  assert.equal(updates[0].translatedBody, undefined);
  assert.equal(updates[1].translatedBody, 'Body');
});

test('late translations never replace a closed, reopened, reconfigured or relocalized notice', async () => {
  for (const action of ['close', 'reopen', 'language', 'settings']) {
    const h = await harness(), pending = Promise.withResolvers();
    h.handlers['translation:detail'] = () => pending.promise;
    const row = h.render();
    row.fire('click');
    await turn();
    if (action === 'language') h.context.currentLanguage = 'ja';
    if (action === 'settings') h.context.translationSettings = { ...h.config, autoNews: false };
    if (action === 'close' || action === 'reopen') h.listeners['native-overlay:closed']();
    if (action === 'reopen') {
      h.handlers['translation:detail'] = () => null;
      row.fire('click');
      await turn();
    }
    pending.resolve({ title: 'Late', body: 'Late' });
    await turn();
    assert.equal(h.sent('native-overlay:update').at(-1).body, '原文', action);
    assert.ok(!h.sent('native-overlay:update').some(p => p.translatedBody === 'Late'), action);
  }
});

test('manual screen translation blocks double-clicks and exposes only localized errors', async () => {
  const h = await harness(false), pending = Promise.withResolvers();
  const screen = h.byId('btn-translate-screen'), message = h.byId('translation-screen-message');
  h.handlers['translation:screenshot'] = () => pending.promise;
  const active = screen.fire('click');
  assert.ok(screen.disabled);
  await screen.fire('click');
  assert.deepEqual(h.sent('translation:screenshot'), [undefined]);
  pending.resolve({ ok: false, error: 'failed' });
  await active;
  assert.equal(message.textContent, 'translationFailed');
  assert.equal(screen.disabled, false);
  h.handlers['translation:screenshot'] = () => { throw new Error('private provider diagnostics'); };
  await screen.fire('click');
  assert.equal(message.textContent, 'translationFailed');
  h.handlers['translation:screenshot'] = () => ({ ok: false, error: 'cancelled' });
  await screen.fire('click');
  assert.equal(message.textContent, '');
});

test('continuous mode only takes effect on save and can be stopped while busy', async () => {
  const h = await harness(false);
  const field = h.byId('translation-continuous');
  const button = h.byId('btn-translate-screen');
  const toggle = () => {
    field.checked = !field.checked;
    h.byId('translation-fields').fire('input', field);
  };
  assert.equal(field.checked, false);
  toggle();
  assert.equal(h.context.translationSettings.continuous, false);
  h.byId('translation-cancel').fire('click');
  assert.equal(field.checked, false);
  toggle();
  h.handlers['translation:save'] = ({ continuous }) => ({ ok: true, translation: { ...h.config, continuous } });
  await h.byId('translation-settings').fire('submit');
  assert.equal(h.sent('translation:save')[0].continuous, true);
  assert.equal(button.ariaPressed, 'false');
  h.handlers['translation:screenshot'] = () => ({ ok: true });
  await button.fire('click');
  const state = h.listeners['translation:screen-state'];
  state({ active: true, busy: true });
  assert.equal(button.disabled, false);
  assert.equal(button.ariaPressed, 'true');
  assert.equal(button.ariaBusy, 'true');
  state({ active: true, busy: false, error: 'failed' });
  assert.equal(h.byId('translation-screen-message').textContent, 'translationFailed');
  state({ active: true, busy: true });
  assert.equal(h.byId('translation-screen-message').textContent, '');
  await button.fire('click');
  assert.equal(h.sent('translation:screenshot').length, 2);
  state({ active: false, busy: false });
  assert.equal(button.ariaBusy, 'false');
  assert.equal(button.ariaPressed, 'false');
});

test('notice failures keep the source and distinguish API problems', async () => {
  for (const [error, label] of [[401, 'translationInvalidKey'], [402, 'translationBalance'], ['timeout', 'pingTimeout'], [429, 'HTTP 429']]) {
    const h = await harness();
    h.handlers['translation:detail'] = () => ({ error });
    h.render().fire('click');
    await turn();
    const update = h.sent('native-overlay:update').at(-1);
    assert.equal(update.body, '原文');
    assert.equal(update.translatedBody, label);
  }
});

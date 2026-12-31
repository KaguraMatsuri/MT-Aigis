const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const test = require('node:test');
const { defaultConfig } = require('../lib/secure-config');
const { createGameTranslator, resolveTranslationSettings, publicTranslationSettings, MAX_IMAGE_BYTES } = require('../lib/game-translation');

function completion(rows) {
  return { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(rows) } }] };
}

test('validates translation settings without exposing the saved key', () => {
  const previous = {
    endpoint: 'https://example.com/v1/chat/completions',
    model: 'old-model',
    apiKey: 'secret',
    autoNews: true,
    localOcr: true,
    continuous: false,
  };
  assert.deepEqual(resolveTranslationSettings({
    endpoint: previous.endpoint, model: previous.model, apiKey: '', autoNews: true,
  }, previous).value, previous);
  assert.deepEqual(publicTranslationSettings(previous), {
    endpoint: previous.endpoint, model: previous.model, hasKey: true, autoNews: true, localOcr: true, continuous: false,
  });
  assert.equal(resolveTranslationSettings({
    endpoint: 'http://192.168.1.2/v1/chat/completions', model: 'local', apiKey: 'key', autoNews: false,
  }).error, 'invalid');
  assert.equal(resolveTranslationSettings({
    endpoint: 'https://other.example/v1/chat/completions', model: 'local', apiKey: '', autoNews: false,
  }, previous).error, 'key');
  assert.deepEqual(resolveTranslationSettings({ endpoint: '', model: '', apiKey: '', autoNews: false }).value, {
    endpoint: '', model: '', apiKey: '', autoNews: false, localOcr: true, continuous: false,
  });
});

test('only explicit false allows image uploads, including after loading existing settings', () => {
  assert.equal(defaultConfig().translation.localOcr, true);
  const previous = { endpoint: 'https://example.com/v1/chat/completions', model: 'model', apiKey: 'secret', autoNews: true };
  assert.deepEqual(resolveTranslationSettings(previous).value, { ...previous, localOcr: true, continuous: false });
  for (const localOcr of [null, undefined, 0, 'false', {}, true, false]) {
    const input = { ...previous, apiKey: '', localOcr };
    const saved = resolveTranslationSettings(input, previous).value;
    assert.deepEqual(saved, { ...previous, localOcr: localOcr !== false, continuous: false });
    assert.deepEqual(resolveTranslationSettings(saved).value, saved);
    assert.equal(publicTranslationSettings(saved).localOcr, localOcr !== false);
  }
  const cleared = { ...defaultConfig().translation, localOcr: false };
  assert.deepEqual(resolveTranslationSettings(cleared, previous).value, cleared);
});

test('continuous translation is an explicit preference, independent of local OCR', () => {
  assert.equal(defaultConfig().translation.continuous, false);
  for (const continuous of [undefined, null, 1, 'true', true, false]) {
    for (const localOcr of [false, true]) {
      const input = { ...defaultConfig().translation, endpoint: 'https://example.com/v1', model: 'model', continuous, localOcr };
      const saved = resolveTranslationSettings(input).value;
      assert.equal(saved.continuous, continuous === true);
      assert.equal(saved.localOcr, localOcr);
      assert.equal(publicTranslationSettings(saved).continuous, continuous === true);
      assert.deepEqual(resolveTranslationSettings(saved).value, saved);
    }
  }
});

async function provider(t, respond) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const content = body.messages[1].content;
    const rows = body.stream ? [{ id: 0, text: content }] : typeof content === 'string' ? JSON.parse(content) : null;
    requests.push({ method: req.method, url: req.url, headers: req.headers, body, rows });
    res.setHeader('Content-Type', 'application/json');
    if (respond) return respond(res, rows, requests.length, content);
    if (body.stream) return res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '>' + content } }] }));
    if (!rows) return res.end(JSON.stringify(completion([{ id: 0, text: 'translated', x: 0, y: 0, width: 1, height: 1 }])));
    const translated = rows.map(({ id, text }) => ({ id, text: '>' + text }));
    res.end(JSON.stringify(completion(translated.reverse())));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1/chat/completions';
  const client = options => createGameTranslator({ endpoint, model: 'test-model', language: 'zh', ...options });
  return { requests, client, endpoint };
}

test('sends only requested content and reuses successful notice and screenshot translations per instance', async t => {
  const { client, requests } = await provider(t);
  const translator = client({ apiKey: 'test-key' });
  const titles = ['メンテナンス', '重要'];
  assert.equal(requests.length, 0);
  assert.deepEqual(await translator.translateTitles([...titles, titles[0]]), ['>メンテナンス', '>重要', '>メンテナンス']);
  const { method, url, headers, body, rows } = requests[0];
  assert.equal(method, 'POST');
  assert.equal(url, '/v1/chat/completions');
  assert.equal(headers.authorization, 'Bearer test-key');
  assert.equal(headers.cookie, undefined);
  assert.equal(headers['content-type'], 'application/json');
  assert.equal(body.model, 'test-model');
  assert.equal(body.stream, false);
  assert.deepEqual(body.messages.map(message => message.role), ['system', 'user']);
  assert.match(body.messages[0].content, /Simplified Chinese/);
  assert.equal(JSON.stringify(body).includes('test-key'), false);
  assert.deepEqual(rows, [{ id: 0, text: titles[0] }, { id: 1, text: titles[1] }]);
  assert.deepEqual(await translator.translateTitles(titles), ['>メンテナンス', '>重要']);
  assert.equal(requests.length, 1);
  const detail = '本文\n11:00 ～ 15:00';
  assert.equal(await translator.translateBody(detail), '>' + detail);
  assert.equal(await translator.translateBody(detail), '>' + detail);
  assert.equal(requests[1].body.stream, true);
  assert.equal(requests[1].body.messages[1].content, detail);
  assert.equal(requests[1].body.thinking, undefined);
  assert.deepEqual(await translator.translateTitles(['重要', '更新']), ['>重要', '>更新']);
  assert.deepEqual(requests[2].rows, [{ id: 0, text: '更新' }]);
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await translator.translateScreenshot(png), [{
      text: 'translated', x: 0, y: 0, width: 1, height: 1,
    }]);
  }
  assert.equal(requests.length, 4);
  for (const request of requests.slice(3)) {
    assert.equal(request.rows, null);
    assert.equal(request.body.messages[1].content[1].type, 'image_url');
    assert.match(request.body.messages[1].content[1].image_url.url, /^data:image\/png;base64,/);
  }
  for (const [language, expected] of [['en', 'English'], ['zh-Hant', 'Traditional Chinese'], ['ja', 'Japanese']]) {
    assert.equal(await client({ language }).translateBody(detail), '>' + detail);
    assert.ok(requests.at(-1).body.messages[0].content.includes(expected));
    assert.equal(requests.at(-1).headers.authorization, undefined);
  }
  assert.equal(requests.length, 7);
});

test('uses IDs and preserves screenshot box order for every response permutation', async t => {
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const { client, requests } = await provider(t, (res, rows, index) => {
    res.end(JSON.stringify(completion(orders[index - 1].map(id => ({
      id, text: 't' + id, x: id / 10, y: id / 10, width: 0.1, height: 0.1,
    })))));
  });
  const translator = client();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  for (const order of orders) {
    const input = Buffer.concat([png, Buffer.from(order)]);
    assert.deepEqual(await translator.translateScreenshot(input), [
      { text: 't0', x: 0, y: 0, width: 0.1, height: 0.1 },
      { text: 't1', x: 0.1, y: 0.1, width: 0.1, height: 0.1 },
      { text: 't2', x: 0.2, y: 0.2, width: 0.1, height: 0.1 },
    ], String(order));
  }
  assert.equal(requests.length, orders.length);
});

test('screenshot reuse requires identical bytes and the same translator', async t => {
  const { client, requests } = await provider(t);
  const translator = client();
  const png = Buffer.from('89504e470d0a1a0a00', 'hex');
  const first = await translator.translateScreenshot(png);
  assert.ok(first?.length);
  assert.deepEqual(await translator.translateScreenshot(Buffer.from(png)), first);
  assert.equal(await translator.translateScreenshot(png, AbortSignal.abort()), null);
  assert.equal(requests.length, 1);
  for (const options of [{ language: 'ja' }, { model: 'another' }, { apiKey: 'another' }]) {
    assert.deepEqual(await client(options).translateScreenshot(png), first);
  }
  assert.equal(requests.length, 4);
  png[8] = 1;
  assert.deepEqual(await translator.translateScreenshot(png), first);
  assert.equal(requests.length, 5);
  png[8] = 0;
  assert.deepEqual(await translator.translateScreenshot(png), first);
  assert.equal(requests.length, 5);
});

test('titles, bodies and screenshots each keep five results and evict only the oldest on the sixth', async t => {
  const { client, requests } = await provider(t);
  const api = client();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  async function translate(i) {
    const text = String(i);
    assert.deepEqual(await api.translateTitles([text]), ['>' + text]);
    assert.equal(await api.translateBody(text), '>' + text);
    assert.equal((await api.translateScreenshot(Buffer.concat([png, Buffer.from(text)])))[0].text, 'translated');
  }
  for (let i = 1; i <= 5; i++) await translate(i);
  await translate(1);
  assert.equal(requests.length, 15);
  await translate(6);
  for (let i = 2; i <= 6; i++) await translate(i);
  assert.equal(requests.length, 18);
  await translate(1);
  assert.equal(requests.length, 21);
});

test('OCR sends only unique Japanese text and places reversed replies at the current boxes', async t => {
  const { client, requests } = await provider(t);
  const api = client();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const box = (text, x) => ({ text, x, y: 0.1, width: 0.1, height: 0.1 });
  const lines = [box('神殿', 0), box('123', 0.2), box('ショップ', 0.4), box('神殿', 0.6)];
  const expected = [box('>神殿', 0), box('>ショップ', 0.4), box('>神殿', 0.6)];
  let count = 0;
  const recognize = async () => { count++; return lines; };
  assert.deepEqual(await api.translateOcrScreenshot(png, recognize), expected);
  assert.deepEqual(await api.translateOcrScreenshot(png, recognize), expected);
  assert.equal(count, 1);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].rows, [{ id: 0, text: '神殿' }, { id: 1, text: 'ショップ' }]);
  assert.doesNotMatch(JSON.stringify(requests[0].body), /image_url|base64|data:image/);
  const changed = Buffer.concat([png, Buffer.from([1])]);
  assert.deepEqual(await api.translateOcrScreenshot(changed, async () => [box('神殿', 0.4), box('任務', 0.2)]),
    [box('>神殿', 0.4), box('>任務', 0.2)]);
  assert.deepEqual(requests[1].rows, [{ id: 0, text: '任務' }]);
  assert.equal((await api.translateScreenshot(png))[0].text, 'translated');
  assert.equal(requests[2].rows, null);
  assert.deepEqual(await api.translateOcrScreenshot(png, recognize), expected);
  assert.equal(count, 1);
});

test('failed or cancelled local OCR never uploads images or caches stale translations', async t => {
  const { client, requests } = await provider(t);
  const api = client();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const line = { text: '任務', x: 0, y: 0, width: 1, height: 1 };
  for (const result of [[], null, [null], [{ ...line, text: '999' }], [{ ...line, x: NaN }],
    [{ ...line, width: -1 }], [{ ...line, y: 1 }], [{ ...line, text: '神'.repeat(4001) }], Array(257).fill(line)]) {
    assert.equal(await api.translateOcrScreenshot(png, async () => result), null);
  }
  assert.equal(await api.translateOcrScreenshot(png, async () => { throw new Error('offline'); }), null);
  const cancel = new AbortController();
  let received;
  assert.equal(await api.translateOcrScreenshot(png, async (_, signal) => {
    received = signal;
    cancel.abort();
    return [line];
  }, cancel.signal), null);
  assert.equal(received, cancel.signal);
  assert.equal(requests.length, 0);
  assert.deepEqual(await api.translateOcrScreenshot(png, async () => [line]), [{ ...line, text: '>任務' }]);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].rows, [{ id: 0, text: '任務' }]);
});

test('the bundled OCR worker owns geometry and receives only pixels over stdin', async t => {
  const path = require('node:path');
  const { Writable } = require('node:stream');
  const { client, requests } = await provider(t, (res, rows) => {
    const result = rows.map(({ id, text }) => ({ id, text: '>' + text, x: 0, y: 0, width: 1, height: 1 }));
    res.end(JSON.stringify(completion(result.reverse())));
  });
  const api = client({ apiKey: 'test-key' });
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const signal = new AbortController().signal;
  const lines = [
    { text: '交換所', x: 0.1, y: 0.2, width: 0.2, height: 0.15 },
    { text: '神殿', x: 0.2, y: 0.8, width: 0.18, height: 0.12 },
  ];
  const output = [new Error('missing worker'), 'invalid JSON', JSON.stringify(lines)];
  const inputs = [];
  const call = t.mock.method(require('node:child_process'), 'execFile', (_file, _args, _options, done) => ({
    stdin: new Writable({ write(chunk, _encoding, callback) {
      inputs.push(chunk);
      const value = output.shift();
      if (value instanceof Error) done(value);
      else done(null, value);
      callback();
    } }),
  }));
  assert.equal(await api.translateOcrScreenshot(png, undefined, AbortSignal.abort()), null);
  assert.equal(call.mock.callCount(), 0);
  assert.equal(await api.translateOcrScreenshot(png), null);
  assert.equal(await api.translateOcrScreenshot(png), null);
  assert.equal(requests.length, 0);
  const translated = await api.translateOcrScreenshot(png, undefined, signal);
  assert.deepEqual(translated, lines.map(line => ({ ...line, text: '>' + line.text })));
  assert.deepEqual(requests[0].rows, lines.map(({ text }, id) => ({ id, text })));
  assert.deepEqual(inputs, [png, png, png]);
  const [file, args, options] = call.mock.calls[2].arguments;
  const windows = process.platform === 'win32';
  assert.ok(path.isAbsolute(file));
  assert.equal(file, path.join(options.cwd, windows ? 'mt-ocr.exe' : 'mt-ocr'));
  assert.deepEqual(args, []);
  assert.deepEqual(options.env, windows ? { SystemRoot: process.env.SystemRoot } : {});
  assert.equal(options.windowsHide, true);
  assert.equal(options.signal, signal);
});

test('OCR retries incomplete or cancelled translations and shares the five-frame limit with images', async t => {
  const controller = new AbortController();
  const { client, requests } = await provider(t, (res, rows, index) => {
    if (index === 1) return res.end(JSON.stringify(completion([])));
    if (index === 2) controller.abort();
    res.end(JSON.stringify(completion(rows || [{ id: 0, text: 'ok', x: 0, y: 0, width: 1, height: 1 }])));
  });
  const api = client();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const line = { text: '任務', x: 0, y: 0, width: 1, height: 1 };
  let attempts = 0;
  const recognize = async () => { attempts++; return [line]; };
  assert.equal(await api.translateOcrScreenshot(png, recognize), null);
  assert.equal(await api.translateOcrScreenshot(png, recognize, controller.signal), null);
  assert.deepEqual(await api.translateOcrScreenshot(png, recognize), [line]);
  for (let i = 0; i < 5; i++) {
    assert.ok(await api.translateScreenshot(Buffer.concat([png, Buffer.from([i])])));
  }
  assert.deepEqual(await api.translateOcrScreenshot(png, recognize), [line]);
  assert.equal(attempts, 4);
  assert.equal(requests.length, 9);
  assert.deepEqual(requests.at(-1).rows, [{ id: 0, text: '任務' }]);
});

test('invalid and late screenshot responses never poison the next attempt', async t => {
  const controller = new AbortController();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const box = { id: 0, text: 'result', x: 0, y: 0, width: 1, height: 1 };
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (calls === 1) return Response.json(completion([{ ...box, width: 0 }]));
    if (calls === 2) controller.abort();
    return Response.json(completion([box]));
  });
  const api = createGameTranslator({ endpoint: 'https://example.com/chat/completions', model: 'test', language: 'zh' });
  assert.equal(await api.translateScreenshot(png), null);
  assert.equal(await api.translateScreenshot(png, controller.signal), null);
  assert.equal((await api.translateScreenshot(png))[0].text, 'result');
  assert.equal((await api.translateScreenshot(png))[0].text, 'result');
  assert.equal(calls, 3);
});

test('rejects incomplete, ambiguous, refused or oversized translations and does not cache failures', async t => {
  const good = [{ id: 0, text: 'a' }, { id: 1, text: 'b' }];
  const failures = [
    completion([]), completion([good[0], good[0]]), completion([good[0], { id: 2, text: 'b' }]),
    completion([good[0], { id: '1', text: 'b' }]), completion([good[0], { id: 1, text: ' ' }]),
    completion([good[0], { id: 1, text: 'x'.repeat(501) }]),
    { choices: [{ finish_reason: 'length', message: { content: JSON.stringify(good) } }] },
    { choices: [{ finish_reason: 'stop', message: { refusal: 'refused', content: JSON.stringify(good) } }] },
    { choices: [{ finish_reason: 'stop', message: { content: 'not JSON' } }] },
    { ...completion(good), padding: 'x'.repeat(256 * 1024) },
  ];
  const { client, requests } = await provider(t, (res, rows, index) => {
    res.end(JSON.stringify(failures[index - 1] ?? completion(good)));
  });
  const translator = client();
  const titles = ['更新', '重要'];
  for (let i = 0; i < failures.length; i++) assert.deepEqual(await translator.translateTitles(titles), titles);
  assert.deepEqual(await translator.translateTitles(titles), ['a', 'b']);
  assert.equal(requests.length, failures.length + 1);
});

test('does not forward credentials through redirects or surface provider errors', async t => {
  const { client, requests, endpoint } = await provider(t, (res, rows, index) => {
    if (index === 1) res.writeHead(307, { Location: '/other' });
    else res.writeHead(401);
    res.end('test-key provider details');
  });
  const translator = client({ apiKey: 'test-key' });
  assert.equal(await translator.translateBody('本文'), '本文');
  assert.equal(await translator.translateBody('本文'), '本文');
  assert.deepEqual(requests.map(req => req.url), ['/v1/chat/completions', '/v1/chat/completions']);
  for (const options of [
    { endpoint: endpoint + '?key=ignored' }, { endpoint: endpoint + '#fragment' },
    { endpoint: endpoint.replace('127.0.0.1', 'user:password@127.0.0.1') },
    { endpoint: 'invalid' }, { language: 'invalid' }, { model: ' ' }, { apiKey: 'key\nignored' },
  ]) {
    assert.equal(await client(options).translateBody('本文'), '本文');
  }
  assert.equal(requests.length, 2);
});

test('allows HTTPS and loopback HTTP only, and limits input before fetch', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] }));
  const client = endpoint => createGameTranslator({ endpoint, model: 'test', language: 'en' });
  for (const endpoint of [
    'http://127.0.0.1.evil.example/v1/chat/completions', 'http://localhost.example/',
    'http://192.168.0.1/', 'http://[::]/', 'http://api.example/', 'file:///test',
  ]) {
    assert.equal(await client(endpoint).translateBody('本文'), '本文');
  }
  const local = client('http://localhost/v1/chat/completions');
  assert.equal(await local.translateScreenshot(Buffer.alloc(MAX_IMAGE_BYTES + 1)), null);
  assert.equal(await local.translateScreenshot(Buffer.from('not-png')), null);
  assert.equal(await local.translateScreenshot(Buffer.alloc(0)), null);
  assert.equal(send.mock.callCount(), 0);
  for (const endpoint of ['https://api.example/', 'http://localhost/', 'http://[::1]/', 'http://127.0.0.1/']) {
    assert.equal(await client(endpoint).translateBody('本文'), 'ok');
    const [url, options] = send.mock.calls.at(-1).arguments;
    assert.equal(url.href, endpoint);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
  }
});

test('closing a notice cancels its request without caching a late result', { timeout: 5000 }, async t => {
  let notify;
  const received = new Promise(resolve => { notify = resolve; });
  const { client, requests } = await provider(t, (res, rows, index) => {
    if (index === 1) notify(res);
    else res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] }));
  });
  const translator = client();
  assert.equal(await translator.translateBody('本文', AbortSignal.abort()), '本文');
  const controller = new AbortController();
  const pending = translator.translateBody('本文', controller.signal);
  const response = await received;
  const closed = once(response, 'close');
  controller.abort();
  assert.equal(await pending, '本文');
  await closed;
  assert.equal(await translator.translateBody('本文'), 'ok');
  assert.equal(requests.length, 2);
});

test('connection test sends one localized message and rejects unexpected or incomplete responses', async t => {
  let calls = 0;
  for (const [language, prompt, expected] of [
    ['zh', '请只回复：', 'API接入成功!'],
    ['zh-Hant', '請只回覆：', 'API接入成功!'],
    ['en', 'Reply only with: ', 'API connected successfully!'],
    ['ja', '次の文だけを返してください：', 'API接続成功!'],
  ]) {
    const api = createGameTranslator({ language, endpoint: 'https://example.com/chat/completions', model: 'fixture' });
    for (const [content, finish_reason, ok] of [[expected, 'stop', true], ['other', 'stop', false], [expected, 'length', false]]) {
      const before = calls;
      const mock = t.mock.method(global, 'fetch', async (_, options) => {
        calls++;
        assert.deepEqual(JSON.parse(options.body).messages, [{ role: 'user', content: prompt + expected }]);
        return Response.json({ choices: [{ finish_reason, message: { content } }] });
      });
      assert.equal(await api.testConnection(), ok);
      assert.equal(calls, before + 1);
      mock.mock.restore();
    }
  }
});

test('only recognized models at the official DeepSeek origin disable thinking for every request type', async t => {
  const calls = [];
  t.mock.method(global, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    const input = body.messages.at(-1).content;
    const content = body.messages.length === 1 ? 'API接入成功!' : body.stream ? 'ok' :
      JSON.stringify([Array.isArray(input) ? { id: 0, text: 'ok', x: 0, y: 0, width: 1, height: 1 } : { id: 0, text: 'ok' }]);
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
  });
  const official = 'https://api.deepseek.com/v1/chat/completions';
  for (const [endpoint, model, disable] of [
    [official, 'deepseek-flash', true],
    [official, 'deepseek-v4-flash', true],
    [official, 'deepseek-v4-pro', true],
    [official, 'other', false],
    ['https://api.deepseek.com.example.org/chat/completions', 'deepseek-flash', false],
    ['https://api.deepseek.com:8443/chat/completions', 'deepseek-flash', false],
  ]) {
    const api = createGameTranslator({ endpoint, model, language: 'zh' });
    calls.length = 0;
    assert.equal(await api.testConnection(), true);
    assert.deepEqual(await api.translateTitles(['題']), ['ok']);
    assert.equal(await api.translateBody('本文'), 'ok');
    assert.equal((await api.translateScreenshot(Buffer.from('89504e470d0a1a0a', 'hex')))[0].text, 'ok');
    assert.deepEqual(calls.map(call => call.stream), [false, false, true, false]);
    for (const call of calls) assert.deepEqual(call.thinking, disable ? { type: 'disabled' } : undefined);
  }
});

test('notice streaming preserves split UTF-8 and ignores reasoning, incomplete responses are not cached', async t => {
  const event = (delta, finish_reason = null) =>
    'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\r\n\r\n';
  const start = ': keepalive\r\n\r\n' + event({ reasoning_content: 'not translated text' }) + event({ content: '内容' });
  const complete = start + event({ content: '\n结束' }, 'stop') + 'data: [DONE]\r\n\r\n';
  const payloads = [start, start + event({}, 'length'), complete];
  const mock = t.mock.method(global, 'fetch', async () => {
    const bytes = Buffer.from(payloads.shift());
    return new Response(new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const api = createGameTranslator({ endpoint: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash', language: 'zh' });
  for (let i = 0; i < 2; i++) assert.equal(await api.translateBody('本文', null, null), null);
  const seen = [];
  assert.equal(await api.translateBody('本文', null, null, { progress: text => seen.push(text) }), '内容\n结束');
  assert.deepEqual(seen, ['内容', '内容\n结束']);
  assert.equal(await api.translateBody('本文'), '内容\n结束');
  assert.equal(mock.mock.callCount(), 3);
  const request = JSON.parse(mock.mock.calls[0].arguments[1].body);
  assert.deepEqual(request.thinking, { type: 'disabled' });
  assert.equal(request.stream, true);
});

test('notice errors expose only status or timeout and never retry', async t => {
  const timeout = t.mock.method(AbortSignal, 'timeout', () => new AbortController().signal);
  const reasons = [401, 402, 429, 'timeout'];
  const errors = [];
  const mock = t.mock.method(global, 'fetch', async () => {
    const status = reasons[errors.length];
    if (status === 'timeout') throw new DOMException('private', 'TimeoutError');
    return new Response('private', { status });
  });
  const api = createGameTranslator({ endpoint: 'https://example.com/chat/completions', model: 'deepseek-flash', language: 'zh' });
  for (const reason of reasons) {
    assert.equal(await api.translateBody('本文', null, null, { failure: e => errors.push(e) }), null);
    assert.equal(errors.at(-1), reason);
  }
  assert.equal(mock.mock.callCount(), reasons.length);
  assert.equal(JSON.parse(mock.mock.calls[0].arguments[1].body).thinking, undefined);
  assert.deepEqual(timeout.mock.calls.map(call => call.arguments[0]), reasons.map(() => 90000));
});

test('OCR joins same-line fragments and wrapped dialogue, retaining only local region metadata', async t => {
  const { client, requests } = await provider(t, (res, rows) => {
    res.end(JSON.stringify(completion(rows.map(({ id, text }) => ({
      id, text: '>' + text, role: 'speaker', regions: [], x: 0, y: 0, width: 1, height: 1,
    })).reverse())));
  });
  const api = client();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const first = { x: 0.03, y: 0.75, width: 0.32, height: 0.05 };
  const second = { x: 0.39, y: 0.748, width: 0.32, height: 0.05 };
  const third = { x: 0.11, y: 0.795, width: 0.5, height: 0.05 };
  const menu = { text: '交換所', x: 0.87, y: 0.77, width: 0.09, height: 0.05 };
  const labels = [
    { text: '火', x: 0.9, y: 0.42, width: 0.03, height: 0.05 },
    { text: 'はい', x: 0.04, y: 0.59, width: 0.09, height: 0.04 },
    { text: 'いいえ', x: 0.16, y: 0.59, width: 0.12, height: 0.04 },
    menu,
  ];
  const lines = await api.translateOcrScreenshot(png, async () => [
    { ...third, text: '猫が飛び跳ねながら歩いていた。' },
    { ...second, text: 'その先を追うと' },
    ...labels.map(box => ({ ...box, score: 0.6 })),
    { ...first, text: 'ご機嫌な鼻歌が聞こえてくる！' },
    { text: '二', x: 0.095, y: 0.85, width: 0.032, height: 0.06, score: 0.55 },
  ]);
  const joined = 'ご機嫌な鼻歌が聞こえてくる！その先を追うと猫が飛び跳ねながら歩いていた。';
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].rows, [...labels, { text: joined }].map(({ text }, id) => ({ id, text })));
  assert.deepEqual(lines.slice(0, -1), labels.map(box => ({ ...box, text: '>' + box.text })));
  assert.deepEqual(lines.at(-1), {
    text: '>' + joined, role: 'dialogue', regions: [first, second, third],
    x: first.x, y: second.y, width: second.x + second.width - first.x, height: third.y + third.height - second.y,
  });
});

test('bundled Aigis terms are unique and resolve consistently in each target language', () => {
  const terms = require('../lib/aigis-terms.json');
  const { speakerName, sceneTerms } = require('../lib/aigis-glossary');
  const seen = new Set();
  for (const [category, rows] of Object.entries(terms)) {
    for (const row of rows) {
      const [source] = row;
      assert.equal(seen.has(source), false, source);
      seen.add(source);
      assert.equal(row.length, 4);
      assert.ok(row.every(text => typeof text === 'string' && text && text.trim() === text));
      const scene = [['dialogue', source + '、' + source + '。']];
      for (const [index, language] of ['ja', 'zh', 'zh-Hant', 'en'].entries()) {
        const name = ['characters', 'aliases', 'titles'].includes(category);
        assert.equal(speakerName(source, language), name ? row[index] : source);
        assert.equal(speakerName(source + '？', language), source + '？');
        assert.equal(sceneTerms(scene, language), index ? JSON.stringify({ [source]: row[index] }) : null);
      }
    }
  }
});

test('dialogue hints prefer complete terms and reject fragments and untrusted speaker text', () => {
  const { sceneTerms } = require('../lib/aigis-glossary');
  const scene = [
    ['speaker', '新トラム'],
    ['dialogue', '「銀腕を掲げし者トラム様が、魔界都市でメイジアーマーの援軍要請を？」'],
    ['dialogue', '魔界都市は白の帝国に……'],
  ];
  assert.deepEqual(JSON.parse(sceneTerms(scene, 'zh')), {
    銀腕を掲げし者トラム: '高举银腕者托拉姆', 魔界都市: '魔界都市', メイジアーマー: '魔导铠兵',
    援軍要請: '请求援军', 白の帝国: '白之帝国',
  });
  assert.equal(sceneTerms([['dialogue', 'ストラム、セブンティー、トラムー。'], ['speaker', '新トラム']], 'zh'), null);
});

test('OCR fixes speaker names locally and scopes glossary hints to uncached dialogue only', async t => {
  const { client, requests } = await provider(t);
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const words = '「アンナさん、セブンは？」';
  const scene = [
    { text: 'トラム', x: 0.04, y: 0.72, width: 0.13, height: 0.05 },
    { text: words, x: 0.04, y: 0.78, width: 0.55, height: 0.05 },
  ];
  for (const [language, tram, anna, seven] of [
    ['zh', '托拉姆', '安娜', '小七'], ['zh-Hant', '托拉姆', '安娜', '小七'],
    ['en', 'Tram', 'Anna', 'Seven'], ['ja', 'トラム', 'アンナ', 'セブン'],
  ]) {
    const api = client({ language });
    const lines = await api.translateOcrScreenshot(png, async () => scene);
    assert.deepEqual(lines.map(line => line.text), [tram, '>' + words]);
    assert.deepEqual(requests.at(-1).rows, [{ id: 0, text: words }]);
    const system = requests.at(-1).body.messages[0].content;
    if (language === 'ja') assert.doesNotMatch(system, /トラム|セブン|アンナ/);
    else assert.ok(system.endsWith(JSON.stringify({ トラム: tram, アンナ: anna, セブン: seven })));
    const label = { text: '戻る', x: 0.8, y: 0.1, width: 0.1, height: 0.05 };
    const next = await api.translateOcrScreenshot(Buffer.concat([png, Buffer.from([1])]), async () => [...scene, label]);
    assert.deepEqual(next.map(line => line.text), ['>戻る', tram, '>' + words]);
    assert.deepEqual(requests.at(-1).rows, [{ id: 0, text: '戻る' }]);
    assert.doesNotMatch(requests.at(-1).body.messages[0].content, /トラム|セブン|アンナ/);
    await api.translateTitles(['トラム']);
    assert.doesNotMatch(requests.at(-1).body.messages[0].content, /トラム|セブン|アンナ/);
  }
  assert.equal(requests.length, 12);
});

test('OCR scene cache follows speaker and paragraph together across frame and wrap changes', async t => {
  const { client, requests } = await provider(t);
  const api = client();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  let frame = 0;
  const translate = (name, words) => api.translateOcrScreenshot(Buffer.concat([png, Buffer.from([++frame])]), async () => [
    ...words.map((text, i) => ({ text, x: 0.04, y: 0.74 + i * 0.045, width: 0.55, height: 0.06 })).reverse(),
    { text: name, x: 0.04, y: 0.68, width: 0.13, height: 0.05, score: 0.98 },
  ]);
  const first = await translate('アンナ', ['「お帰り', 'なさい！」']);
  assert.deepEqual(first.map(({ role, text }) => [role, text]), [['speaker', '安娜'], ['dialogue', '>「お帰りなさい！」']]);
  assert.equal(first[1].regions.length, 2);
  const wrapped = await translate('アンナ', ['「お帰りなさい！」']);
  assert.equal(wrapped[1].regions.length, 1);
  assert.equal(requests.length, 1);
  await translate('王子', ['「お帰りなさい！」']);
  await translate('王子', ['「え？」']);
  assert.deepEqual(requests.map(request => request.rows), [
    [{ id: 0, text: '「お帰りなさい！」' }],
    [{ id: 0, text: '「お帰りなさい！」' }],
    [{ id: 0, text: '「え？」' }],
  ]);
  assert.match(requests[0].body.messages[0].content, /"アンナ":"安娜"/);
  assert.match(requests[1].body.messages[0].content, /"王子":"王子"/);
  assert.doesNotMatch(requests[1].body.messages[0].content, /アンナ/);
  for (const request of requests) assert.doesNotMatch(JSON.stringify(request.body), /image_url|base64|regions|score/);
});

test('OCR keeps unknown split names local, ignoring isolated weak background strokes', async t => {
  const { client, requests } = await provider(t);
  const api = client();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const left = { x: 48 / 1080, y: 734 / 1040, width: 34 / 1080, height: 32 / 1040 };
  const right = { x: 104 / 1080, y: 734 / 1040, width: 22 / 1080, height: 30 / 1040 };
  const dialogue = { text: '「お帰りなさい！」', x: 0.035, y: 0.75, width: 0.58, height: 0.038 };
  const decoration = { text: '几几', x: 0.92, y: 0.23, width: 0.07, height: 0.066, score: 0.53 };
  const lines = await api.translateOcrScreenshot(png, async () => [
    { ...right, text: 'ノ', score: 0.74 }, decoration, dialogue, { ...left, text: 'セ', score: 0.97 },
  ]);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].rows, [{ id: 0, text: dialogue.text }]);
  assert.doesNotMatch(JSON.stringify(requests[0].body), /セノ/);
  assert.equal(lines[0].text, 'セノ');
  assert.deepEqual(lines.map(line => line.role), ['speaker', 'dialogue']);
  assert.deepEqual(lines[0].regions, [left, right]);
  assert.ok(Math.abs(lines[0].width * 1080 - 78) < 1e-6);
  const next = await api.translateOcrScreenshot(Buffer.concat([png, Buffer.from([1])]), async () => [
    { ...left, text: 'セノ', width: 78 / 1080 }, dialogue,
  ]);
  assert.equal(next[0].regions.length, 1);
  assert.equal(next[0].text, 'セノ');
  assert.equal(requests.length, 1);
});

test('a question inside a wrapped quote stays with the same speaker and sentence', async t => {
  const { client, requests } = await provider(t);
  const box = (text, x, y, width) => ({ text, x, y, width, height: 0.044 });
  const boxes = [
    box('セブン', 0.04, 0.72, 0.08),
    box('「……', 0.055, 0.77, 0.063), box('え？', 0.12, 0.77, 0.05),
    box('前に', 0.205, 0.77, 0.05), box('呪いの武器を', 0.26, 0.77, 0.164),
    box('アタシが売りさばいていた時の言葉', 0.04, 0.81, 0.439),
    box('？」', 0.48, 0.81, 0.05), box('戻る', 0.55, 0.81, 0.06),
  ];
  const lines = await client().translateOcrScreenshot(Buffer.from('89504e470d0a1a0a', 'hex'), async () => boxes.reverse());
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].rows, [
    { id: 0, text: '戻る' },
    { id: 1, text: '「……え？前に呪いの武器をアタシが売りさばいていた時の言葉？」' },
  ]);
  assert.deepEqual(lines.map(line => line.role), [undefined, 'speaker', 'dialogue']);
  assert.equal(lines[1].text, '小七');
  assert.equal(lines[2].regions.length, 6);
});

test('quotes keep short wrapped continuations but stop at the next utterance', () => {
  const { groupOcrDialogue } = require('../lib/ocr-dialogue');
  const rows = ['「……え？', '前に', '言ったこと？」', '「うん。」'].map((text, i) =>
    ({ text, x: 0.05, y: 0.69 + i * 0.05, width: 0.25, height: 0.045 }));
  assert.deepEqual(groupOcrDialogue(rows).map(line => line.text), ['「……え？前に言ったこと？」', '「うん。」']);
  const noun = { ...rows[1], text: '武器' };
  const ending = { ...rows[2], text: 'のこと？」' };
  assert.deepEqual(groupOcrDialogue([ending, noun, rows[0]]).map(line => line.text), ['「……え？武器のこと？」']);
  const button = { ...rows[1], text: '戻る' };
  assert.deepEqual(groupOcrDialogue([rows[0], button])[0], button);
  assert.deepEqual(groupOcrDialogue([{ ...rows[0], text: '……' }]), []);
});

test('OCR preserves short labels and only suppresses isolated, weak repeats above a story', () => {
  const { groupOcrDialogue } = require('../lib/ocr-dialogue');
  const body = { text: '「お帰りなさい！」', x: 0.04, y: 0.78, width: 0.56, height: 0.05 };
  const label = { text: '木木', x: 0.9, y: 0.26, width: 0.07, height: 0.067 };
  const weak = { ...label, score: 0.57 };
  assert.deepEqual(groupOcrDialogue([weak]), [label]);
  assert.deepEqual(groupOcrDialogue([weak, body]).map(b => b.text), [body.text]);
  for (const box of [label, { ...label, score: 0.95 }, { ...weak, y: 0.73 },
    ...['火', '戻る', 'はい', '決定', '次へ', 'いいえ'].map(text => ({ ...weak, text }))]) {
    assert.equal(groupOcrDialogue([box, body])[0].text, box.text);
  }
  for (const peer of [{ x: 0.8, y: 0.26 }, { x: 0.9, y: 0.36 }]) {
    const button = { ...label, ...peer, text: '戻る' };
    assert.deepEqual(groupOcrDialogue([weak, body, button]).slice(0, 2), [label, button]);
  }
});

test('a fragmented name stays together above a short answer without merging separate menu choices', () => {
  const { groupOcrDialogue } = require('../lib/ocr-dialogue');
  const first = { text: 'ア', x: 0.04, y: 0.71, width: 0.034, height: 0.04 };
  const second = { ...first, x: 0.08, y: 0.712, width: 0.06, text: 'ンナ' };
  const reply = { text: 'はい', x: 0.04, y: 0.76, width: 0.06, height: 0.04 };
  for (const order of [[first, second, reply], [second, reply, first], [reply, second, first]]) {
    const result = groupOcrDialogue(order);
    assert.deepEqual(result.map(b => [b.role, b.text]), [['speaker', 'アンナ'], ['dialogue', 'はい']]);
  }
  const options = [{ ...first, text: 'はい' }, { ...second, text: 'いいえ' }];
  const sentence = { ...reply, text: '「続けますか？」', width: 0.5 };
  assert.deepEqual(groupOcrDialogue([...options, sentence]).slice(0, 2), options);
  assert.deepEqual(groupOcrDialogue([first, second]), [first, second]);
});

test('OCR preserves menu columns and strong single characters, independent of detection order', () => {
  const { groupOcrDialogue } = require('../lib/ocr-dialogue');
  const menu = [0.55, 0.62].flatMap(y => [
    { text: 'お知らせ一覧', x: 0.03, y, width: 0.2, height: 0.05 },
    { text: '受け取り履歴', x: 0.26, y, width: 0.2, height: 0.05 },
  ]);
  assert.deepEqual(groupOcrDialogue(menu), menu);
  const a = { text: 'プレゼント配りの合間に', x: 0.32, y: 0.528, width: 0.108, height: 0.02 };
  const b = { text: '王子の仕事も手伝ってあげる。', x: 0.316, y: 0.539, width: 0.142, height: 0.026 };
  const c = { text: '交換所', x: 0.14, y: 0.533, width: 0.06, height: 0.024 };
  for (const order of [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) {
    const [label, paragraph] = groupOcrDialogue(order);
    assert.deepEqual(label, c);
    assert.equal(paragraph.text, a.text + b.text);
    assert.equal(paragraph.regions.length, 2);
  }
  const sentence = { ...b, width: 0.4 };
  const single = { text: '二', x: 0.32, y: 0.568, width: 0.02, height: 0.026 };
  for (const score of [0.99, undefined]) {
    assert.deepEqual(groupOcrDialogue([sentence, { ...single, score }])[0], single);
  }
});

test('OCR reuses short replies only with the same speaker and keeps menu pairs independent', async t => {
  const { groupOcrDialogue } = require('../lib/ocr-dialogue');
  const { client, requests } = await provider(t);
  const api = client();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const pair = (a, b) => [
    { text: a, x: 0.04, y: 0.72, width: 0.13, height: 0.05 },
    { text: b, x: 0.05, y: 0.78, width: 0.07, height: 0.05 },
  ];
  for (const labels of [pair('はい', 'いいえ'), pair('ショップ', '任務'), pair('交換所', '戻る')]) {
    assert.deepEqual(groupOcrDialogue(labels), labels);
  }
  const exchanges = [['アンナ', 'はい'], ['王子', 'はい'], ['アンナ', 'えっ'], ['アンナ', 'そう']];
  let frame = 0;
  for (const words of [...exchanges, exchanges[0]]) {
    const lines = await api.translateOcrScreenshot(Buffer.concat([png, Buffer.from([++frame])]), async () => pair(...words));
    assert.deepEqual(lines.map(line => line.role), ['speaker', 'dialogue']);
    assert.deepEqual(lines.map(line => line.text), [words[0] === 'アンナ' ? '安娜' : '王子', '>' + words[1]]);
  }
  assert.deepEqual(requests.map(request => request.rows), exchanges.map(([, text]) => [{ id: 0, text }]));
});

test('OCR joins several unpunctuated rows to the final sentence and excludes nearby controls', () => {
  const { groupOcrDialogue } = require('../lib/ocr-dialogue');
  const paragraph = ['今日はとても', '天気がいいので', '少し遠くまで', '歩いてみよう。'].map((text, i) => ({
    text, x: 0.04, y: 0.66 + i * 0.05, width: 0.26, height: 0.046,
  }));
  const speaker = { text: 'アンナ', x: 0.04, y: 0.61, width: 0.1, height: 0.046 };
  for (const text of ['神殿', 'ショップ', '戻る', '次へ', 'お知らせ', 'お知らせ一覧']) {
    const label = { text, x: 0.33, y: paragraph.at(-1).y, width: 0.21, height: 0.046 };
    const [menu, name, dialogue] = groupOcrDialogue([label, ...paragraph, speaker].reverse());
    assert.deepEqual(menu, label);
    assert.equal(name.role, 'speaker');
    assert.equal(dialogue.text, paragraph.map(row => row.text).join(''));
    assert.deepEqual(dialogue.regions, paragraph.map(({ text, ...region }) => region));
  }
});

test('continuous dialogue uses only ten displayed turns and never sends them to menus, notices or single shots', async t => {
  const { createContinuousTranslation } = require('../lib/continuous-translation');
  const { client, requests } = await provider(t);
  const api = client();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const label = { text: '戻る', x: 0.8, y: 0.1, width: 0.1, height: 0.05 };
  const scene = n => [
    { text: 'トラム', x: 0.04, y: 0.72, width: 0.13, height: 0.05 },
    { text: '「お帰りなさい！' + n + '」', x: 0.04, y: 0.78, width: 0.55, height: 0.05 },
  ];
  let boxes, displayed = true, scans = 0;
  const session = createContinuousTranslation({
    notify() {}, cancel() {},
    async translate(ticket) {
      const image = Buffer.concat([png, Buffer.from(JSON.stringify(boxes))]);
      const result = await api.translateOcrScreenshot(image, async () => { scans++; return boxes; }, undefined, ticket);
      return { ok: !!result && displayed };
    },
  });
  for (let i = 0; i <= 11; i++) {
    boxes = scene(i);
    if (i === 11) boxes.push(label);
    await session.run();
    const reference = requests.at(-1).rows.find(row => row.role === 'dialogue').reference;
    assert.equal(reference.speaker, 'トラム');
    assert.equal(reference.history.length, Math.min(i, 10));
    assert.equal(requests.length, i + 1);
  }
  const { rows, body } = requests.at(-1);
  assert.equal(rows[0].role, 'label');
  assert.equal(rows[0].reference, undefined);
  assert.deepEqual(rows[1].reference.history[0].original, [scene(1)[1].text]);
  assert.deepEqual(rows[1].reference.history.at(-1).translated, ['>' + scene(10)[1].text]);
  assert.doesNotMatch(body.messages[0].content, /お帰り/);
  await session.run();
  assert.equal(scans, 12);
  assert.equal(requests.length, 12);
  displayed = false;
  boxes = scene(12);
  await session.run();
  displayed = true;
  boxes = scene(13);
  await session.run();
  assert.deepEqual(requests.at(-1).rows[0].reference.history.at(-1).original, [scene(11)[1].text]);
  await api.translateTitles(['お知らせ']);
  assert.deepEqual(requests.at(-1).rows, [{ id: 0, text: 'お知らせ' }]);
  await api.translateOcrScreenshot(png, async () => scene(20));
  assert.deepEqual(requests.at(-1).rows, [{ id: 0, text: scene(20)[1].text }]);
  boxes = [{ ...label, text: '神殿' }];
  await session.run();
  assert.deepEqual(requests.at(-1).rows, [{ id: 0, text: '神殿' }]);
  boxes = scene(14);
  await session.run();
  assert.deepEqual(requests.at(-1).rows[0].reference.history, []);
  session.clearHistory();
  boxes = scene(15);
  await session.run();
  assert.deepEqual(requests.at(-1).rows[0].reference.history, []);
});

test('continuous OCR keeps narration, isolates menu pairs and reuses non-story frames', async t => {
  const { createContinuousTranslation } = require('../lib/continuous-translation');
  const { client, requests } = await provider(t);
  const api = client();
  const head = text => ({ text, x: 0.04, y: 0.72, width: 0.13, height: 0.05 });
  const line = text => ({ text, x: 0.04, y: 0.78, width: 0.55, height: 0.05 });
  let boxes, scans = 0;
  const session = createContinuousTranslation({
    cancel() {}, notify() {},
    async translate(ticket) {
      const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(JSON.stringify(boxes))]);
      const result = await api.translateOcrScreenshot(png, async () => { scans++; return boxes; }, undefined, ticket);
      return { ok: !!result };
    },
  });
  async function show(...items) {
    boxes = items;
    await session.run();
    return requests.at(-1).rows;
  }
  const anna = head('アンナ');
  await show(anna, line('「王子、こちらへ！」'));
  const narration = line('そして彼女は静かに振り返った。');
  const [row] = await show(narration);
  assert.equal(row.reference.history.length, 1);
  assert.equal(row.reference.speaker, undefined);
  const [following] = await show(anna, line('「待って！」'));
  assert.deepEqual(following.reference.history.at(-1).original, [narration.text]);
  let index = 0;
  for (const menu of [
    [head('攻撃力'), line('攻撃力がアップします。')],
    [head('ショップ'), line('アイテムを購入しますか？')],
    [head('設定'), line('音量を変更します。')],
    [{ ...head('お知らせ'), y: 0.1 }, line('「キャンペーン」開催中！')],
    [line('「イベント」開催中！')],
    [head('神殿')],
  ]) {
    const before = scans;
    const rows = await show(...menu);
    assert.ok(rows.every(item => !item.reference), JSON.stringify(rows));
    assert.ok(rows.some(item => item.text === menu.at(-1).text));
    const count = requests.length;
    await show(...menu);
    await show(...menu);
    assert.equal(scans, before + 1);
    assert.equal(requests.length, count);
    const [next] = await show(anna, line('「ただいま！' + index++ + '」'));
    assert.deepEqual(next.reference.history, []);
  }
});

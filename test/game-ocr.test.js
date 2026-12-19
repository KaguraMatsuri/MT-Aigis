const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { recognizeGameText, recognizeLocalGameText } = require('../lib/game-ocr');

const posix = { skip: process.platform === 'win32' };

function helper(t, script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-aigis-ocr-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const executable = path.join(dir, 'mock recognizer');
  fs.writeFileSync(executable, '#!/bin/sh\n' + script + '\n', { mode: 0o700 });
  return executable;
}

test('requires a local executable selected by the caller and nonempty image data', async () => {
  const image = Buffer.from([1]);
  for (const executable of [undefined, null, 0, {}, '', 'tesseract', path.resolve('bad\0path')]) {
    await assert.rejects(recognizeGameText(image, { executable, platform: 'linux' }), { message: 'OCR_INVALID_INPUT' });
  }
  for (const invalid of [null, '', Buffer.alloc(0)]) {
    await assert.rejects(recognizeGameText(invalid, { executable: process.execPath }), { message: 'OCR_INVALID_INPUT' });
  }
  await assert.rejects(recognizeGameText(image, { executable: process.execPath, platform: 'unknown' }));
});

test('TSV words form lines whose viewport positions are independent of pixel density', posix, async t => {
  const executable = helper(t, 'test "$1" = stdin && test "$2" = stdout || exit 1\nexec /bin/cat');
  for (const scale of [1, 2, 3, 4]) {
    const row = (level, line, box, word = '') =>
      [level, 1, 1, 1, line, 0, ...box.map(n => n * scale), -1, word].join('\t');
    const first = [30, 80, 480, 40], second = [120, 160, 240, 20];
    const data = [
      row(1, 0, [0, 0, 960, 640]), row(4, 1, first),
      row(5, 1, first, '王子'), row(5, 1, first, 'の仕事'),
      row(4, 2, second), row(5, 2, second, 'DMM'), row(5, 2, second, 'GAMES'),
    ].join('\r\n');
    assert.deepEqual(await recognizeGameText(Buffer.from(data), { executable, platform: 'linux' }), [
      { text: '王子の仕事', x: 1 / 32, y: 1 / 8, width: 1 / 2, height: 1 / 16 },
      { text: 'DMM GAMES', x: 1 / 8, y: 1 / 4, width: 1 / 4, height: 1 / 32 },
    ]);
  }
});

test('passes input privately on stdin and clips only visible Vision lines', posix, async t => {
  process.env.MT_AIGIS_OCR_SENTINEL = 'private';
  t.after(() => { delete process.env.MT_AIGIS_OCR_SENTINEL; });
  const executable = helper(t, 'test "$#" = 0 && test -z "$MT_AIGIS_OCR_SENTINEL" || exit 1\nexec /bin/cat');
  const box = { text: '王子', x: -0.25, y: 0.5, width: 1, height: 1 };
  const data = [box, { ...box, text: ' ' }, { ...box, x: 1 }, { ...box, width: -1 }, { ...box, y: null }];
  assert.deepEqual(await recognizeGameText(Buffer.from(JSON.stringify(data)), { executable, platform: 'darwin' }), [
    { text: '王子', x: 0, y: 0.5, width: 0.75, height: 0.5 },
  ]);
});

test('cancels before and during recognition and never forwards child diagnostics', posix, async t => {
  const image = Buffer.alloc(512 * 1024);
  const options = { executable: helper(t, 'exec /bin/sleep 4'), platform: 'darwin' };
  const controller = new AbortController();
  const pending = recognizeGameText(image, { ...options, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(recognizeGameText(image, { ...options, signal: controller.signal }), { name: 'AbortError' });
  const failing = helper(t, 'echo private >&2\nexit 1');
  await assert.rejects(recognizeGameText(image, { ...options, executable: failing }), { message: 'OCR_FAILED' });
});

test('the local adapter checks cancellation before launching a recognizer on any desktop', async () => {
  const signal = AbortSignal.abort();
  await assert.rejects(recognizeLocalGameText(Buffer.from([1]), { signal }), { name: 'AbortError' });
});

test('reports unavailable engines separately from failures while processing an image', posix, async t => {
  const image = Buffer.alloc(512 * 1024);
  const missing = path.join(os.tmpdir(), 'mt-aigis-no-ocr', 'missing');
  for (const [platform, executable] of [
    ['darwin', missing],
    ['win32', helper(t, 'exit 2')],
    ['linux', helper(t, 'echo "Failed loading language jpn" >&2\nexit 1')],
  ]) {
    await assert.rejects(recognizeGameText(image, { platform, executable }), { message: 'OCR_UNAVAILABLE' });
  }
});

test('Windows passes only a fixed system OCR command and receives UTF-8 line boxes', posix, async t => {
  const executable = helper(t, [
    'test "$#" = 5 && test "$1" = -NoLogo && test "$2" = -NoProfile && test "$3" = -NonInteractive && test "$4" = -Command || exit 1',
    'case "$5" in *Windows.Media.Ocr.OcrEngine*OpenStandardInput*RecognizeAsync*) ;; *) exit 1 ;; esac',
    'case "$5" in *private-image*|*ExecutionPolicy*) exit 1 ;; esac',
    'test "$(/bin/cat)" = private-image || exit 1',
    "echo '[{\"text\":\"王子\",\"x\":0,\"y\":0.5,\"width\":0.25,\"height\":0.1}]'",
  ].join('\n'));
  const result = await recognizeGameText(Buffer.from('private-image'), { executable, platform: 'win32' });
  assert.equal(result.length, 1);
  assert.equal(result[0].text, '王子');
  assert.equal(result[0].x, 0);
  assert.equal(result[0].y, 0.5);
  assert.equal(result[0].width, 0.25);
  assert.ok(Math.abs(result[0].height - 0.1) < Number.EPSILON);
});

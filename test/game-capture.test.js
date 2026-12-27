const assert = require('node:assert/strict');
const test = require('node:test');
const { setImmediate: flush } = require('node:timers/promises');
const { captureGameImage } = require('../lib/game-capture');

function fixture(t, onCapture = () => {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [], encoded = [];
  const size = { width: 960, height: 640 };
  const view = {
    getBounds: () => ({ ...size }),
    webContents: {
      async capturePage(rect, options) {
        assert.deepEqual(rect, { x: 0, y: 0, ...size });
        assert.deepEqual(options, { stayHidden: true });
        const index = calls.push(rect);
        const empty = onCapture(size, index);
        return {
          isEmpty: () => !!empty,
          toPNG() { encoded.push(index); return Buffer.from([index]); },
        };
      },
    },
  };
  async function tick() {
    await flush();
    t.mock.timers.tick(100);
    await flush();
  }
  return { view, size, calls, encoded, tick };
}

test('unchanged captures retain the two-argument result without waiting or retrying empty frames', async t => {
  const { view, calls, encoded } = fixture(t, (_, index) => index === 2);
  assert.deepEqual(await captureGameImage(view, () => true), { png: Buffer.from([1]), aspect: 1.5 });
  assert.equal(await captureGameImage(view, () => true), null);
  assert.equal(calls.length, 2);
  assert.deepEqual(encoded, [1]);
});

test('a resize discards even an empty first frame, then captures only the settled size and geometry', async t => {
  const { view, size, calls, encoded, tick } = fixture(t, (bounds, index) => {
    if (index === 1) { bounds.width = 1024; return true; }
  });
  const shot = captureGameImage(view, () => true, () => ({ ...size, frame: { x: size.width / 2 } }));
  await flush();
  size.height = 720;
  await tick();
  assert.equal(calls.length, 1);
  size.width = 1280;
  await tick();
  assert.equal(calls.length, 1);
  await tick();
  assert.deepEqual(await shot, {
    png: Buffer.from([2]), aspect: 1280 / 720,
    geometry: { width: 1280, height: 720, frame: { x: 640 } },
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(encoded, [2]);
});

test('a second resize during capture never causes a third capture or encodes a stale frame', async t => {
  const { view, calls, encoded, tick } = fixture(t, size => { size.width++; });
  const shot = captureGameImage(view, () => true);
  await tick();
  assert.equal(await shot, null);
  assert.equal(calls.length, 2);
  assert.deepEqual(encoded, []);
});

test('capture errors retry only when the old viewport changed', async t => {
  const { view, calls, tick } = fixture(t, (size, index) => {
    if (index === 1) size.width++;
    if (index !== 2) throw new Error('surface unavailable');
  });
  const shot = captureGameImage(view, () => true);
  await tick();
  assert.equal((await shot).aspect, 961 / 640);
  await assert.rejects(captureGameImage(view, () => true), /surface unavailable/);
  assert.equal(calls.length, 3);
});

test('a continuously changing viewport stops waiting without a speculative capture', async t => {
  const { view, size, calls, encoded, tick } = fixture(t, bounds => { bounds.height++; });
  const shot = captureGameImage(view, () => true);
  await flush();
  for (let i = 0; i < 10; i++) {
    size.width++;
    await tick();
  }
  assert.equal(await shot, null);
  assert.equal(calls.length, 1);
  assert.deepEqual(encoded, []);
});

test('aborting a resize wait settles immediately and does not touch the view again', async t => {
  const { view, calls, encoded, tick } = fixture(t, size => { size.width++; });
  const controller = new AbortController();
  const shot = captureGameImage(view, () => true, undefined, controller.signal);
  await flush();
  view.getBounds = () => assert.fail('read after cancellation');
  controller.abort();
  assert.equal(await shot, null);
  await tick();
  assert.equal(await captureGameImage(view, () => true, undefined, controller.signal), null);
  assert.equal(calls.length, 1);
  assert.deepEqual(encoded, []);
});

test('a native capture completed after cancellation cannot encode or publish the old page', async t => {
  const { view, calls, encoded } = fixture(t);
  const controller = new AbortController();
  const shot = captureGameImage(view, () => true, () => assert.fail('stale geometry'), controller.signal);
  controller.abort();
  assert.equal(await shot, null);
  assert.equal(calls.length, 1);
  assert.deepEqual(encoded, []);
});

test('a view invalidated during resize cannot be captured or encoded again', async t => {
  const { view, calls, encoded, tick } = fixture(t, size => { size.height++; });
  let current = true;
  const shot = captureGameImage(view, () => current);
  await flush();
  current = false;
  view.getBounds = () => assert.fail('read after view changed');
  await tick();
  assert.equal(await shot, null);
  assert.equal(calls.length, 1);
  assert.deepEqual(encoded, []);
});

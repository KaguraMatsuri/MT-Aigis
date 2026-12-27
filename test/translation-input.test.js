const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { forwardGameClick } = require('../lib/translation-input');

function fixture({ scale = 1, echo = true } = {}) {
  const window = new EventEmitter(), contents = new EventEmitter();
  const calls = [];
  const game = { width: 960, height: 640 };
  const frame = { x: 0, y: 10, width: game.width * scale, height: game.height * scale };
  const point = { x: 301, y: 311 };
  function input(type, x, button = 'left') {
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    contents.emit('before-mouse-event', event, { type, x, y: 120, button, clickCount: 1 });
    return event.defaultPrevented;
  }
  const debuggerApi = {
    async sendCommand(method, { type, x, y, buttons }) {
      assert.equal(method, 'Input.dispatchMouseEvent');
      if (type === 'mouseMoved') return;
      calls.push([buttons, x, y]);
      if (echo) {
        const mouse = { type: buttons ? 'mouseDown' : 'mouseUp', button: 'left',
          x: Math.floor(x / scale), y: Math.floor((y - frame.y) / scale) };
        contents.emit('before-mouse-event', { preventDefault: () => assert.fail('blocked own input') }, mouse);
      }
      if (calls.length === 1) contents.emit('pressed');
    },
  };
  async function run(duringPress) {
    if (duringPress) contents.once('pressed', duringPress);
    try {
      await forwardGameClick({ window, contents, debuggerApi, point, geometry: { frame, game },
        current: () => true, active: () => true });
    } finally {
      assert.deepEqual(contents.eventNames(), []);
      assert.deepEqual(window.eventNames(), []);
    }
  }
  return { contents, window, calls, input, run, debuggerApi };
}

test('overlapping presses are delivered in order at the correct iframe coordinates', async () => {
  const { input, run, calls } = fixture({ scale: 2.5 });
  await run(() => {
    assert.equal(input('mouseDown', 100, 'right'), false);
    assert.equal(input('mouseMove', 100), false);
    for (const x of [110, 115]) {
      assert.equal(input('mouseDown', x), true);
      assert.equal(input('mouseUp', x), true);
    }
  });
  assert.deepEqual(calls, [[1, 301, 311], [0, 301, 311], [1, 275, 310], [0, 275, 310],
    [1, 287.5, 310], [0, 287.5, 310]]);
  assert.equal(input('mouseDown', 125), false);
});

test('a held press keeps its native release after the forwarded click completes', async () => {
  const { run, calls, input } = fixture();
  await run(() => input('mouseDown', 155));
  assert.deepEqual(calls, [[1, 301, 311], [0, 301, 311], [1, 155, 130]]);
  assert.equal(input('mouseUp', 155), false);
});

test('focus and viewport changes clear pending clicks, navigation never releases into another page', async () => {
  for (const name of ['blur', 'minimize', 'hide', 'resize', 'navigate']) {
    const { input, run, calls, contents, window } = fixture();
    await run(() => {
      input('mouseDown', 220);
      input('mouseUp', 220);
      if (name === 'navigate') contents.emit('did-start-navigation', { isMainFrame: true });
      else window.emit(name);
    });
    assert.deepEqual(calls.map(c => c[0]), name === 'navigate' ? [1] : [1, 0]);
  }
});

test('missing echoes or transport failures do not replay input or leak listeners', async () => {
  const { run, input, calls, debuggerApi } = fixture({ echo: false });
  await run(() => { input('mouseDown', 155); input('mouseUp', 155); });
  assert.equal(calls.length, 2);
  debuggerApi.sendCommand = async () => { throw new Error('detached'); };
  await assert.rejects(run(), /detached/);
});

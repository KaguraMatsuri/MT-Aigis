const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { installGameBackgroundActivity } = require('../lib/game-background');

function fixture() {
  const state = { focused: true, visible: true, minimized: false, destroyed: false,
    url: 'https://game.test/', attached: false, devtools: false };
  const calls = [], errors = [];
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => state.destroyed, isFocused: () => state.focused,
    isVisible: () => state.visible, isMinimized: () => state.minimized,
  });
  const debuggerApi = Object.assign(new EventEmitter(), {
    isAttached: () => state.attached,
    attach() { calls.push('attach'); state.attached = true; },
    detach() { calls.push('detach'); state.attached = false; this.emit('detach'); },
    async sendCommand(method, params) { calls.push({ method, ...params }); },
  });
  const contents = Object.assign(new EventEmitter(), {
    debugger: debuggerApi, isDestroyed: () => state.destroyed,
    getURL: () => state.url, isDevToolsOpened: () => state.devtools,
    setBackgroundThrottling(value) { calls.push({ throttling: value }); },
  });
  const policy = installGameBackgroundActivity(window, contents, {
    isGameUrl: url => url.startsWith('https://game.test/'), onError: error => errors.push(error),
  });
  return { state, window, contents, debuggerApi, policy, calls, errors,
    commands: () => calls.filter(call => call.method),
    turn: () => new Promise(setImmediate) };
}

test('keeps background game pages active and releases emulation on return without polling', async () => {
  const h = fixture(); await h.policy.sync();
  assert.equal(h.calls.length, 0);
  h.state.focused = false; h.window.emit('blur'); await h.policy.sync();
  assert.deepEqual(h.commands(), [{ method: 'Emulation.setFocusEmulationEnabled', enabled: true }]);
  assert.ok(h.calls.some(call => call.throttling === false));
  for (let i = 0; i < 20; i++) h.window.emit('blur');
  await h.policy.sync(); assert.equal(h.commands().length, 1);
  h.state.focused = true; h.window.emit('focus'); await h.policy.sync();
  assert.equal(h.commands().at(-1).enabled, false);
  assert.equal(h.state.attached, false);
  h.policy.dispose();
});

test('a returning window cannot disconnect the game midway through a translated click', async t => {
  const h = fixture();
  t.after(h.policy.dispose);
  h.state.focused = false;
  await h.policy.sync();
  const release = Promise.withResolvers();
  const click = h.policy.withGameInput(async client => {
    await client.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed' });
    await release.promise;
    assert.equal(client.isAttached(), true);
    await client.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased' });
  });
  h.state.focused = true;
  h.window.emit('focus');
  await h.policy.sync();
  assert.equal(h.commands().at(-1).enabled, false);
  assert.equal(h.state.attached, true);
  release.resolve();
  await click;
  assert.equal(h.commands().at(-1).type, 'mouseReleased');
  assert.equal(h.state.attached, false);
  assert.equal(h.calls.filter(value => value === 'detach').length, 1);
});

test('a new input connection restores background rendering until navigation leaves the game', async t => {
  const h = fixture();
  t.after(h.policy.dispose);
  h.state.focused = false;
  await h.policy.sync();
  h.debuggerApi.detach();
  await h.policy.withGameInput(client => client.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased' }));
  assert.equal(h.commands().at(-1).enabled, true);
  assert.equal(h.state.attached, true);
  h.state.url = 'https://login.test/';
  h.contents.emit('did-navigate');
  await h.policy.sync();
  assert.equal(h.commands().at(-1).enabled, false);
  assert.equal(h.state.attached, false);
});

test('input only releases a connection it owns and never retries an interrupted click', async () => {
  for (const attached of [false, true]) {
    const h = fixture();
    h.state.attached = attached;
    await h.policy.sync();
    let attempts = 0;
    await assert.rejects(h.policy.withGameInput(async client => {
      assert.equal(client.isAttached(), true);
      attempts++;
      throw new Error('interrupted');
    }), /interrupted/);
    assert.equal(attempts, 1);
    assert.equal(h.state.attached, attached);
    h.policy.dispose();
    assert.equal(h.state.attached, attached);
  }
});

test('covers minimize and hide independently of focus while preserving normal window closure', async () => {
  for (const kind of ['minimized', 'visible']) {
    const h = fixture(); await h.policy.sync();
    h.state[kind] = kind === 'minimized';
    h.window.emit(kind === 'minimized' ? 'minimize' : 'hide'); await h.policy.sync();
    assert.equal(h.commands().at(-1).enabled, true);
    h.state[kind] = kind === 'visible';
    h.window.emit(kind === 'minimized' ? 'restore' : 'show'); await h.policy.sync();
    assert.equal(h.commands().at(-1).enabled, false);
    h.window.emit('closed');
    assert.equal(h.window.listenerCount('blur'), 0);
    assert.equal(h.contents.listenerCount('did-navigate'), 0);
    assert.equal(h.debuggerApi.listenerCount('detach'), 0);
    const before = h.calls.length;
    h.window.emit('blur'); await h.policy.sync();
    assert.equal(h.calls.length, before);
  }
});

test('Dock restore keeps game focus through the first frames and rechecks rapid minimize', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = fixture();
  t.after(h.policy.dispose);
  h.state.minimized = true; h.window.emit('minimize'); await h.policy.sync();
  h.state.minimized = false; h.window.emit('restore'); await h.turn();
  if (process.platform !== 'darwin') {
    assert.equal(h.state.attached, false);
    return;
  }
  assert.equal(h.state.attached, true);
  t.mock.timers.tick(40);
  h.state.minimized = true; h.window.emit('minimize'); await h.policy.sync();
  h.state.minimized = false; h.window.emit('restore'); await h.turn();
  h.window.emit('show'); h.window.emit('focus');
  t.mock.timers.tick(319); await h.turn();
  assert.deepEqual(h.commands().map(c => c.enabled), [true]);
  t.mock.timers.tick(1); await h.policy.sync();
  assert.deepEqual(h.commands().map(c => c.enabled), [true, false]);
  assert.equal(h.state.attached, false);
});

test('closing or leaving the game while restoring releases only the owned session', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const action of ['close', 'navigate', 'detach']) {
    const h = fixture();
    h.state.minimized = true; h.window.emit('minimize'); await h.policy.sync();
    h.state.minimized = false; h.window.emit('restore'); await h.turn();
    if (action === 'close') {
      h.state.destroyed = true; h.window.emit('closed');
    } else if (action === 'navigate') {
      h.state.url = 'https://login.test/'; h.contents.emit('did-navigate');
    } else {
      h.debuggerApi.detach();
      h.state.attached = true;
    }
    await h.turn();
    assert.equal(h.state.attached, action === 'detach');
    const calls = h.calls.length;
    t.mock.timers.runAll(); await h.policy.sync();
    h.policy.dispose();
    assert.equal(h.calls.length, calls);
    assert.deepEqual(h.errors, []);
  }
});

test('refreshes replacement frames and removes emulation when leaving the game', async () => {
  const h = fixture(); h.state.focused = false; await h.policy.sync();
  h.contents.emit('did-frame-finish-load'); await h.policy.sync();
  assert.equal(h.commands().length, 2);
  h.state.url = 'https://login.test/'; h.contents.emit('did-navigate'); await h.policy.sync();
  assert.equal(h.commands().at(-1).enabled, false);
  assert.equal(h.state.attached, false);
  const count = h.calls.length;
  h.contents.emit('did-frame-finish-load'); await h.policy.sync();
  assert.equal(h.calls.length, count);
  h.state.url = 'https://game.test/reloaded'; h.contents.emit('did-navigate'); await h.policy.sync();
  assert.equal(h.commands().at(-1).enabled, true);
  h.policy.dispose();
});

test('serializes pending focus changes and does not revive a destroyed window', async () => {
  for (const close of [false, true]) {
    const h = fixture(); await h.policy.sync();
    let finish;
    h.debuggerApi.sendCommand = async (method, params) => {
      h.calls.push({ method, ...params });
      if (params.enabled) await new Promise(resolve => { finish = resolve; });
    };
    h.state.focused = false; h.window.emit('blur'); await h.turn();
    h.state.focused = true; h.window.emit('focus');
    if (close) { h.state.destroyed = true; h.contents.emit('destroyed'); }
    finish(); await h.policy.sync();
    assert.deepEqual(h.commands().map(call => call.enabled), close ? [true] : [true, false]);
    assert.equal(h.state.attached, false);
    h.policy.dispose();
  }
});

test('does not take over another debugger and recovers after devtools close or a command failure', async () => {
  const h = fixture(); await h.policy.sync();
  h.state.focused = false; h.state.attached = true;
  await h.policy.sync(); assert.equal(h.calls.length, 0);
  h.state.attached = false; h.state.devtools = true;
  await h.policy.sync(); assert.equal(h.calls.length, 0);
  h.state.devtools = false; h.contents.emit('devtools-closed'); await h.policy.sync();
  assert.equal(h.commands().at(-1).enabled, true);
  h.debuggerApi.sendCommand = async () => { throw new Error('fixture protocol error'); };
  h.contents.emit('did-navigate'); await h.policy.sync();
  assert.equal(h.errors.length, 1);
  assert.equal(h.state.attached, false);
  await h.turn(); assert.equal(h.errors.length, 1);
  h.debuggerApi.sendCommand = async (method, params) => h.calls.push({ method, ...params });
  h.window.emit('blur'); await h.policy.sync();
  assert.equal(h.commands().at(-1).enabled, true);
  h.policy.dispose();
});

test('only minimize limits game frames and restore immediately lifts the limit', () => {
  const h = fixture();
  h.policy.dispose();
  const changes = [];
  const policy = installGameBackgroundActivity(h.window, h.contents, {
    isGameUrl: () => true, setFrameLimit: value => changes.push(value), onError: assert.fail,
  });
  for (const event of ['blur', 'hide', 'show', 'focus']) h.window.emit(event);
  assert.deepEqual(changes, []);
  h.window.emit('minimize');
  h.window.emit('restore');
  policy.dispose();
  h.window.emit('minimize');
  assert.deepEqual(changes, [true, false]);
});

test('game frame limiter batches callbacks, honors cancellation and restores at the next native frame', t => {
  const vm = require('node:vm');
  const { installGameFrameLimit } = require('../resources/game-audio-preload');
  for (const hz of [60, 90, 120, 144]) {
    const queue = new Map();
    let next = 1, frames = 0, time = 0;
    const window = {
      requestAnimationFrame(fn) { queue.set(next, fn); return next++; },
      cancelAnimationFrame(id) { queue.delete(id); }, reportError: assert.fail,
    };
    vm.runInNewContext('(' + installGameFrameLimit.toString() + ')()', { window });
    function tick() {
      time += 1000 / hz;
      const batch = [...queue.values()];
      queue.clear();
      for (const fn of batch) fn(time);
    }
    function draw() { frames++; window.requestAnimationFrame(draw); }
    window.__MT_GAME_FRAME_LIMIT__(true);
    window.requestAnimationFrame(draw);
    const id = window.requestAnimationFrame(assert.fail);
    window.cancelAnimationFrame(id);
    for (let i = 0; i < hz * 2; i++) tick();
    t.diagnostic(hz + ' Hz: ' + frames + ' draws in 2 s');
    assert.equal(frames, 30);
    window.__MT_GAME_FRAME_LIMIT__(false);
    for (let i = 0; i < hz; i++) tick();
    assert.equal(frames, 30 + hz);
  }
});

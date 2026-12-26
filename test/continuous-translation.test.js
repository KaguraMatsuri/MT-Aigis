const assert = require('node:assert/strict');
const test = require('node:test');
const { createContinuousTranslation } = require('../lib/continuous-translation');
const { gameClickPoint, gameFrame } = require('../lib/game-capture');

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tasks = [], states = [];
  const session = createContinuousTranslation({
    translate() {
      const task = Promise.withResolvers();
      tasks.push(task);
      return task.promise;
    },
    cancel() { tasks.at(-1).cancelled = true; },
    notify(state) { states.push(state); },
  });
  const down = (button = 'left') => session.mouse({ type: 'mouseDown', x: 35, y: 40, button });
  const up = (button = 'left', x = 35) => session.mouse({ type: 'mouseUp', x, y: 40, button });
  return { session, tasks, states, down, up, tick: ms => t.mock.timers.tick(ms) };
}

test('only the last complete click runs after 300 ms, stale work never changes the button', async t => {
  const { session, tasks, states, down, up, tick } = fixture(t);
  const first = session.run();
  assert.equal(tasks.length, 1);
  down();
  assert.equal(tasks[0].cancelled, true);
  tick(1500);
  up();
  tick(299);
  down();
  up();
  tick(299);
  assert.equal(tasks.length, 1);
  tick(1);
  assert.equal(tasks.length, 2);
  tasks[0].resolve({ error: 'failed' });
  await first;
  assert.deepEqual(states.at(-1), { active: true, busy: true });
  tasks[1].resolve({ ok: true });
  await Promise.resolve();
  assert.equal(states.at(-1).busy, false);
  tick(60000);
  assert.equal(tasks.length, 2);
});

test('non-clicks, pauses and cancelled results do not schedule new work', async t => {
  const { session, tasks, states, down, up, tick } = fixture(t);
  up();
  down('right');
  up('right');
  tick(500);
  down();
  up('left', 100);
  tick(500);
  down();
  session.pause();
  up();
  tick(500);
  down();
  up();
  tick(250);
  session.pause();
  tick(1000);
  assert.equal(tasks.length, 0);
  down();
  up();
  tick(300);
  session.pause();
  assert.equal(tasks[0].cancelled, true);
  const count = states.length;
  tasks[0].resolve({ ok: true });
  await Promise.resolve();
  assert.equal(states.length, count);
});

function viewport(width, height, zoom = 1, game = { width: 960, height: 640 }) {
  return { width, height, frame: gameFrame({ width, height }, game, zoom) };
}

test('unchanged game points are invariant across dimensions, zoom and game sizes', () => {
  for (const [width, height] of [[440, 500], [673, 541], [960, 640], [2000, 720], [3840, 2160]]) {
    for (const zoom of [0.75, 1, 1.25, 1.5]) {
      for (const game of [null, { width: 960, height: 640 }, { width: 1280, height: 720 }]) {
        const view = viewport(width, height, zoom, game);
        for (const x of [0, Math.floor(width / 2), width - 1]) {
          for (const y of [0, Math.floor(height / 2), height - 1]) {
            const { frame } = view;
            const inside = x >= frame.x && x < frame.x + frame.width && y >= frame.y && y < frame.y + frame.height;
            assert.deepEqual(gameClickPoint({ x, y }, view, view), inside ? { x, y } : null);
          }
        }
      }
    }
  }
});

test('resized screenshots follow the game rather than its margins and reject offscreen targets', () => {
  const square = viewport(960, 960), wide = viewport(1280, 640);
  assert.deepEqual(gameClickPoint({ x: 480, y: 320 }, square, wide), { x: 400, y: 320 });
  assert.equal(gameClickPoint({ x: 100, y: 320 }, square, wide), null);
  assert.equal(gameClickPoint({ x: 640, y: 40 }, square, wide), null);
  assert.equal(gameClickPoint({ x: 0, y: 100 }, square, viewport(960, 960, 1.5)), null);
  assert.equal(gameClickPoint({ x: NaN, y: 100 }, square, wide), null);
});

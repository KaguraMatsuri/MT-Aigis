const { setTimeout: wait } = require('node:timers/promises');

// The screenshot's press must last across a game frame. While it is held,
// overlapping a second mouseDown with it would merge two distinct clicks.
// Only defer overlapping left-button edges, leaving other input native.
async function forwardGameClick({ window, contents, debuggerApi, point, geometry, current, active }) {
  const queue = [];
  let expected = null;
  let cancelled = false;
  let navigated = false;
  let childCoordinates = !!geometry.game;
  const cancel = () => { cancelled = true; };
  const samePage = () => !navigated && current();
  const allowed = () => !cancelled && samePage() && active();
  function navigate(details, url, inPlace, isMainFrame) {
    if (isMainFrame || details.isMainFrame || (details.frame && details.frame === contents.focusedFrame)) navigated = true;
  }

  function intercept(event, mouse) {
    if (mouse.button !== 'left' || !['mouseDown', 'mouseUp'].includes(mouse.type)) return;
    const { frame, game } = geometry;
    // For an out-of-process iframe Electron reports the target's local
    // coordinates. The debugger expects coordinates in the top-level view.
    const local = game && {
      x: frame.x + mouse.x * frame.width / game.width,
      y: frame.y + mouse.y * frame.height / game.height,
    };
    if (expected?.type === mouse.type) {
      // A rounded iframe pixel can span several viewport pixels at high zoom.
      const near = (p, unit) => Math.abs(p.x - expected.x) < unit && Math.abs(p.y - expected.y) < unit;
      const child = !!local && near(local, Math.max(1, frame.width / game.width));
      if (child || near(mouse, 1)) {
        childCoordinates = child;
        expected = null;
        return;
      }
    }
    if (!allowed()) return;
    event.preventDefault();
    queue.push({ ...mouse, local });
  }

  async function send(type, target, clickCount = 1) {
    const down = type === 'mousePressed';
    expected = { type: down ? 'mouseDown' : 'mouseUp', ...target };
    await debuggerApi.sendCommand('Input.dispatchMouseEvent', {
      ...target, type, button: 'left', buttons: down ? 1 : 0, clickCount,
    });
    // Never replay an unrecognised echo (e.g. a frame moved during dispatch).
    if (expected) cancel();
    expected = null;
  }

  function target(mouse) {
    const { x, y } = childCoordinates ? mouse.local : mouse;
    return { x, y };
  }

  // Never replay stale coordinates against a different viewport.
  const stopEvents = ['hide', 'minimize', 'blur', 'resize'];
  contents.prependListener('before-mouse-event', intercept);
  contents.on('did-start-navigation', navigate);
  contents.on('blur', cancel);
  for (const name of stopEvents) window.on(name, cancel);
  try {
    await debuggerApi.sendCommand('Input.dispatchMouseEvent', {
      ...point, type: 'mouseMoved', button: 'none', buttons: 0, clickCount: 0,
    });
    if (!allowed()) return;
    await send('mousePressed', point);
    await wait(50);
    if (samePage()) await send('mouseReleased', point);

    while (queue.length && allowed()) {
      const down = queue.shift();
      if (down.type !== 'mouseDown') continue;
      // Let frame-polled games see the previous release before the next press.
      await wait(18);
      if (!allowed()) break;
      await send('mousePressed', target(down), down.clickCount);
      // A real hold is still in progress. Leave its future release to
      // Chromium, so a drag or long press isn't turned into a short click.
      if (!queue.length && allowed()) break;
      const up = queue[0]?.type === 'mouseUp' ? queue.shift() : down;
      await wait(18);
      if (samePage()) await send('mouseReleased', target(up), up.clickCount);
    }
  } finally {
    contents.removeListener('before-mouse-event', intercept);
    contents.removeListener('did-start-navigation', navigate);
    contents.removeListener('blur', cancel);
    for (const name of stopEvents) window.removeListener(name, cancel);
  }
}

module.exports = { forwardGameClick };

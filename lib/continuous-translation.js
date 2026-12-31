// Match a primary click in one view. A drag, a lone release or a release
// after the view changed must not activate a control under the screenshot.
function isClick(down, up) {
  return !!down && Math.abs(up.x - down.x) <= 5 && Math.abs(up.y - down.y) <= 5;
}

function createContinuousTranslation({ translate, cancel, notify }) {
  let timer = null;
  let down = null;
  let request = null;
  let turns = [];
  let lastScreen;
  function clearHistory() {
    turns = [];
    lastScreen = undefined;
  }

  function pause() {
    down = null;
    clearTimeout(timer);
    timer = null;
    if (!request) return;
    request = null;
    cancel();
    notify({ active: true, busy: false });
  }

  async function run() {
    timer = null;
    const ticket = {
      turns, lastScreen,
      clear() {
        // Leaving dialogue invalidates history, but this frame can still be cached.
        // External resets replace the array and invalidate the whole ticket.
        if (request !== ticket || ticket.turns !== turns) return;
        turns.length = 0;
        lastScreen = undefined;
        ticket.lastScreen = undefined;
      },
    };
    request = ticket;
    notify({ active: true, busy: true });
    let result;
    try {
      result = await translate(ticket);
    } catch {
      result = { error: 'failed' };
    }
    if (request !== ticket) return;
    if (result?.ok && ticket.turns === turns) {
      lastScreen = ticket.lastScreen;
      if (ticket.pending) {
        turns.push(ticket.pending);
        if (turns.length > 10) turns.shift();
      }
    }
    request = null;
    notify({ active: true, busy: false, error: result.error });
  }

  function mouse(input) {
    if (input.button !== 'left') return;
    if (input.type === 'mouseDown') {
      // Invalidate the old result before it can cover the game's mouseUp.
      pause();
      down = input;
    } else if (input.type === 'mouseUp') {
      if (isClick(down, input)) timer = setTimeout(run, 300);
      down = null;
    }
  }

  return { run, mouse, pause, clearHistory };
}

module.exports = { createContinuousTranslation, isClick };

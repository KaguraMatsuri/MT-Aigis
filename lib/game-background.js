function installGameBackgroundActivity(window, contents, { isGameUrl, onError, setFrameLimit }) {
  const debuggerApi = contents.debugger;
  let disposed = false;
  let owned = false;
  let pendingInputs = 0;
  let applied = null;
  let generation = 0;
  let dirty = false;
  let task = null;
  let wasMinimized = false;
  let cancelRestoreWait = null;

  function detach() {
    if (!owned || (pendingInputs && !disposed)) return;
    owned = false;
    applied = null;
    try { if (debuggerApi.isAttached()) debuggerApi.detach(); } catch (_) {}
  }

  // A focus transition can finish while Chromium is still delivering the
  // click. Keep our connection until the matching release has completed.
  async function withGameInput(send) {
    if (disposed || contents.isDestroyed()) return;
    if (!debuggerApi.isAttached()) {
      debuggerApi.attach('1.3');
      owned = true;
    }
    pendingInputs++;
    try {
      return await send(debuggerApi);
    } finally {
      pendingInputs--;
      if (!task && !pendingInputs && owned && !applied) {
        detach();
        // Restore the window's background policy after a temporary input
        // connection, including when a previous attachment was interrupted.
        await sync();
      }
    }
  }

  function sync() {
    if (disposed) return Promise.resolve();
    if (process.platform === 'darwin' && !window.isDestroyed() && window.isMinimized()) {
      wasMinimized = true;
      cancelRestoreWait?.();
    }
    dirty = true;
    if (task) return task;
    task = Promise.resolve().then(async () => {
      while (dirty && !disposed && !window.isDestroyed() && !contents.isDestroyed()) {
        dirty = false;
        const version = generation;
        const inGame = isGameUrl(contents.getURL());
        const enabled = inGame && (!window.isVisible() || window.isMinimized() || !window.isFocused());
        const restoring = wasMinimized && inGame && !enabled;
        if (!enabled) wasMinimized = false;
        if (applied === enabled) continue;
        if (!owned) {
          if (!enabled || debuggerApi.isAttached() || contents.isDevToolsOpened()) continue;
          debuggerApi.attach('1.3');
          owned = true;
        }
        // AppKit can return focus before the embedded WebGL view is visible.
        // Allow for a late reveal (240 ms in the slow restore test) plus the
        // first frames. Only releasing emulation waits, never showing the view.
        if (restoring) {
          await new Promise(resolve => {
            const timer = setTimeout(resolve, 320);
            cancelRestoreWait = () => { clearTimeout(timer); resolve(); };
          });
          cancelRestoreWait = null;
          dirty = true;
          continue;
        }
        // Reapply after navigation: the native render widget may have been replaced.
        if (enabled) contents.setBackgroundThrottling(false);
        await debuggerApi.sendCommand('Emulation.setFocusEmulationEnabled', { enabled });
        if (disposed) break;
        applied = version === generation ? enabled : null;
      }
    }).catch(error => {
      applied = null;
      if (!disposed && !contents.isDestroyed()) onError(error);
    }).finally(() => {
      task = null;
      if (dirty && !disposed) sync();
      else if (!applied) detach();
    });
    return task;
  }

  function refresh() {
    if (cancelRestoreWait && !contents.isDestroyed() && !isGameUrl(contents.getURL())) cancelRestoreWait();
    generation++;
    applied = null;
    return sync();
  }

  function onDetach() {
    cancelRestoreWait?.();
    wasMinimized = false;
    generation++;
    owned = false;
    applied = null;
  }

  const minimize = () => setFrameLimit?.(true);
  const restore = () => setFrameLimit?.(false);
  window.on('minimize', minimize);
  window.on('restore', restore);
  const windowEvents = ['blur', 'focus', 'minimize', 'restore', 'hide', 'show'];
  const pageEvents = ['did-navigate', 'did-frame-finish-load', 'devtools-closed'];
  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelRestoreWait?.();
    dirty = false;
    for (const event of windowEvents) window.removeListener(event, sync);
    for (const event of pageEvents) contents.removeListener(event, refresh);
    window.removeListener('minimize', minimize);
    window.removeListener('restore', restore);
    window.removeListener('closed', dispose);
    contents.removeListener('destroyed', dispose);
    debuggerApi.removeListener('detach', onDetach);
    detach();
  }

  for (const event of windowEvents) window.on(event, sync);
  for (const event of pageEvents) contents.on(event, refresh);
  window.once('closed', dispose);
  contents.once('destroyed', dispose);
  debuggerApi.on('detach', onDetach);
  sync();
  return { sync, dispose, withGameInput };
}

module.exports = { installGameBackgroundActivity };

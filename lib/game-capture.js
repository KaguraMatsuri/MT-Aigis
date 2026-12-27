const { gameFrame, translationBounds } = require('./translation-geometry');

// Capture only the visible WebContentsView, never the surrounding app or desktop.
async function captureGameImage(view, current, getGeometry, signal) {
  const active = () => !signal?.aborted && current();

  async function capture({ width, height }, canRetry) {
    if (width <= 1 || height <= 1) return null;
    let image, failure;
    try {
      image = await view.webContents.capturePage({ x: 0, y: 0, width, height }, { stayHidden: true });
    } catch (error) {
      // Some compositors reject a capture if the old surface was discarded.
      failure = error;
    }
    if (!active()) return null;
    let end = view.getBounds();
    if (width === end.width && height === end.height) {
      if (failure) throw failure;
      if (image.isEmpty()) return null;
      const shot = { png: image.toPNG(), aspect: width / height };
      if (!active()) return null;
      if (getGeometry) shot.geometry = getGeometry();
      return shot;
    }

    // A resize can also yield an empty frame. Wait for one quiet layout
    // interval, bounded even if the user keeps dragging the window.
    if (!canRetry) return null;
    const timers = require('node:timers/promises');
    for (let sample = 0; sample < 5; sample++) {
      try {
        await timers.setTimeout(90, undefined, { signal });
      } catch (error) {
        if (signal?.aborted) return null;
        throw error;
      }
      if (!active()) return null;
      const next = view.getBounds();
      if (next.width === end.width && next.height === end.height) return capture(next, false);
      end = next;
    }
    return null;
  }

  return active() ? capture(view.getBounds(), true) : null;
}

// Reject margins and parts of a zoomed-in game missing from the snapshot.
function gameClickPoint(mouse, captured, current) {
  if (!(mouse.x >= 0 && mouse.x < current.width && mouse.y >= 0 && mouse.y < current.height)) return null;
  const bounds = translationBounds(captured, current);
  const x = (mouse.x - bounds.x) * captured.width / bounds.width;
  const y = (mouse.y - bounds.y) * captured.height / bounds.height;
  if (!(x >= 0 && y >= 0 && x < captured.width && y < captured.height)) return null;
  const u = (x - captured.frame.x) / captured.frame.width;
  const v = (y - captured.frame.y) / captured.frame.height;
  if (!(u >= 0 && v >= 0 && u < 1 && v < 1)) return null;
  const targetX = Math.round(current.frame.x + u * current.frame.width);
  const targetY = Math.round(current.frame.y + v * current.frame.height);
  if (!(targetX >= 0 && targetX < current.width && targetY >= 0 && targetY < current.height)) return null;
  return { x: targetX, y: targetY };
}

module.exports = { captureGameImage, gameFrame, gameClickPoint };

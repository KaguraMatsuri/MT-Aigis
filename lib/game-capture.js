// Capture only the visible WebContentsView, never the surrounding app or desktop.
async function captureGameImage(view, current) {
  if (!current()) return null;
  const { width, height } = view.getBounds();
  if (width <= 1 || height <= 1) return null;
  const image = await view.webContents.capturePage({ x: 0, y: 0, width, height }, { stayHidden: true });
  if (!current() || image.isEmpty()) return null;
  const end = view.getBounds();
  if (width !== end.width || height !== end.height) return null;
  const png = image.toPNG();
  return current() ? { png, aspect: width / height } : null;
}

// Match the centered iframe in game-focus.js. Ordinary pages use the entire view.
function gameFrame({ width, height }, game, zoom) {
  if (!game) return { x: 0, y: 0, width, height };
  const scale = Math.max(0.1, Math.min(width / game.width, height / game.height) * zoom);
  return {
    x: (width - game.width * scale) / 2,
    y: Math.max(0, Math.floor((height - game.height * scale) / 2)),
    width: game.width * scale, height: game.height * scale,
  };
}

// The overlay contains the old screenshot, fitted inside today's view. Map
// through the old frame first so resized margins never click into the game.
function gameClickPoint(mouse, captured, current) {
  const fit = Math.min(current.width / captured.width, current.height / captured.height);
  const x = (mouse.x - (current.width - captured.width * fit) / 2) / fit;
  const y = (mouse.y - (current.height - captured.height * fit) / 2) / fit;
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

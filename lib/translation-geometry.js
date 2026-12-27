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

// Share the exact source-to-viewport transform between the native overlay
// and its click handler. Scale the game, including any captured margins.
function translationBounds(captured, viewport) {
  if (captured.game) {
    const frame = gameFrame(viewport, captured.game, captured.zoom);
    const scale = frame.width / captured.frame.width;
    return {
      x: frame.x - captured.frame.x * scale, y: frame.y - captured.frame.y * scale,
      width: captured.width * scale, height: captured.height * scale,
    };
  }
  const scale = Math.min(viewport.width / captured.width, viewport.height / captured.height);
  const width = captured.width * scale, height = captured.height * scale;
  return { x: (viewport.width - width) / 2, y: (viewport.height - height) / 2, width, height };
}

if (typeof module !== 'undefined') module.exports = { gameFrame, translationBounds };

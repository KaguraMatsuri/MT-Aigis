// All coordinates here are CSS pixels. Electron chooses the backing pixel
// density for the captured image.
function visibleGameRect(rect, bounds) {
  if (!rect || ![rect.left, rect.top, rect.right, rect.bottom, bounds.width, bounds.height]
    .every(Number.isFinite)) return null;
  const x = Math.max(0, Math.ceil(rect.left));
  const y = Math.max(0, Math.ceil(rect.top));
  const width = Math.floor(Math.min(bounds.width, rect.right)) - x;
  const height = Math.floor(Math.min(bounds.height, rect.bottom)) - y;
  return width > 1 && height > 1 ? { x, y, width, height } : null;
}

async function captureGameImage(view, current) {
  if (!current()) return null;
  const contents = view.webContents;
  const bounds = view.getBounds();
  const rect = await contents.executeJavaScript(`(() => {
    const frame = document.getElementById('game_frame');
    if (!frame || frame.tagName !== 'IFRAME' || !frame.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
    const {left, top, right, bottom} = frame.getBoundingClientRect();
    if (document.elementFromPoint(innerWidth / 2, innerHeight / 2) !== frame) return null;
    return {left, top, right, bottom};
  })()`);
  const area = visibleGameRect(rect, bounds);
  if (!area || !current()) return null;
  const image = await contents.capturePage(area, { stayHidden: true });
  if (!current() || image.isEmpty()) return null;
  const end = view.getBounds();
  if (bounds.width !== end.width || bounds.height !== end.height) return null;
  const png = image.toPNG();
  return current() ? { png, aspect: area.width / area.height } : null;
}

module.exports = { captureGameImage, visibleGameRect };

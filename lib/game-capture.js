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

module.exports = { captureGameImage };

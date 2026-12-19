// All coordinates here are CSS pixels. Electron chooses the backing pixel
// density for the captured image. OCR returns positions relative to that image.
function visibleGameRect(rect, bounds) {
  if (!rect || ![rect.left, rect.top, rect.right, rect.bottom, bounds.width, bounds.height]
    .every(Number.isFinite)) return null;
  const x = Math.max(0, Math.ceil(rect.left));
  const y = Math.max(0, Math.ceil(rect.top));
  const width = Math.floor(Math.min(bounds.width, rect.right)) - x;
  const height = Math.floor(Math.min(bounds.height, rect.bottom)) - y;
  return width > 1 && height > 1 ? { x, y, width, height } : null;
}

// Tesseract reads dark lettering on a light background more reliably.
// Use a grayscale PGM only for recognition and keep the original PNG for display.
async function linuxOcrInput(image, png, current) {
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const bitmap = image.toBitmap();
  if (bitmap.length !== width * height * 4) return png;
  let total = 0, samples = 0;
  for (let i = 0; i < bitmap.length; i += 4 * 251) {
    total += Math.min(bitmap[i], bitmap[i + 1], bitmap[i + 2]);
    samples++;
  }
  if (total > samples * 127) return png;
  const header = Buffer.from(`P5\n${width} ${height}\n255\n`);
  const data = Buffer.allocUnsafe(header.length + width * height);
  header.copy(data);
  for (let start = 0; start < width * height; start += 131072) {
    if (start) await new Promise(setImmediate);
    if (!current()) return null;
    const end = Math.min(width * height, start + 131072);
    for (let i = start; i < end; i++) {
      const p = i * 4;
      const white = Math.min(bitmap[p], bitmap[p + 1], bitmap[p + 2]);
      data[header.length + i] = Math.min(255, (255 - white) * 255 / 205);
    }
  }
  return data;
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
  const input = process.platform === 'linux' ? await linuxOcrInput(image, png, current) : png;
  return input && current() ? { png, input, aspect: area.width / area.height } : null;
}

module.exports = { captureGameImage, visibleGameRect, linuxOcrInput };

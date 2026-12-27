// The screenshot stays in the existing <img>. Only ink inside the original OCR
// regions is replaced. All measurements below are in pixels of the local crop.
function paintDialogue(image, overlays, lines, geometry) {
  'use strict';

  function percentile(histogram, count, fraction) {
    let remaining = count * fraction;
    for (let i = 0; i < 256; i++) {
      remaining -= histogram[i];
      if (remaining <= 0) return i;
    }
    return 255;
  }

  function findInk({ data, width, height }, boxes) {
    const light = new Uint8Array(width * height);
    const mask = new Uint8Array(light.length);
    const histogram = new Uint32Array(256);
    for (let i = 0, p = 0; i < light.length; i++, p += 4) {
      light[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    }
    let count = 0;
    for (const box of boxes) {
      for (let y = box.top; y < box.bottom; y++) {
        for (let x = box.left; x < box.right; x++) histogram[light[y * width + x]]++;
        count += box.right - box.left;
      }
    }
    const mid = percentile(histogram, count, 0.5);
    const low = percentile(histogram, count, 0.03);
    const high = percentile(histogram, count, 0.97);
    const bright = high - mid >= mid - low;
    const edge = bright ? high : low;
    if (Math.abs(edge - mid) < 16) return null;
    const threshold = mid + (edge - mid) * 0.38;
    const rgb = [0, 0, 0];
    let samples = 0;
    const density = new Uint32Array(height);
    for (const box of boxes) {
      // Include the antialiased rim and outline, without painting across gaps
      // between fragments or the ragged end of the last line.
      const radius = Math.max(1, Math.min(10, Math.round((box.bottom - box.top) * 0.145)));
      for (let y = box.top; y < box.bottom; y++) {
        // Neighbouring ink pixels cover overlapping rectangles. Dilate
        // each continuous run once, preserving the same mask.
        let start = -1;
        for (let x = box.left; x <= box.right; x++) {
          const i = y * width + x;
          if (x === box.right || (bright ? light[i] < threshold : light[i] > threshold)) {
            if (start < 0) continue;
            for (let dy = Math.max(0, y - radius); dy <= Math.min(height - 1, y + radius); dy++) {
              mask.fill(1, dy * width + Math.max(0, start - radius), dy * width + Math.min(width, x + radius));
            }
            start = -1;
            continue;
          }
          if (start < 0) start = x;
          density[y]++;
          if (bright ? light[i] >= edge : light[i] <= edge) {
            for (let c = 0; c < 3; c++) rgb[c] += data[i * 4 + c];
            samples++;
          }
        }
      }
    }
    return { mask, density, bright, color: 'rgb(' + rgb.map(c => Math.round(c / samples)).join(',') + ')' };
  }

  function restoreBackground({ data, width, height }, mask, radius) {
    // Summed-area tables let each stroke sample just the surrounding clean
    // background. Expand the neighbourhood only when adjacent lines touch.
    const stride = (width + 1) * 4;
    const sums = new Uint32Array(stride * (height + 1));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x, p = (y + 1) * stride + (x + 1) * 4;
        for (let c = 0; c < 4; c++) {
          const value = mask[i] ? 0 : (c === 3 ? 1 : data[i * 4 + c]);
          sums[p + c] = value + sums[p + c - 4] + sums[p + c - stride] - sums[p + c - stride - 4];
        }
      }
    }
    if (!sums.at(-1)) return false;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) {
        data[i * 4 + 3] = 0;
        continue;
      }
      const x = i % width, y = Math.floor(i / width);
      for (let r = radius; ; r *= 2) {
        const left = Math.max(0, x - r) * 4, right = Math.min(width, x + r + 1) * 4;
        const top = Math.max(0, y - r) * stride, bottom = Math.min(height, y + r + 1) * stride;
        const sum = c => sums[bottom + right + c] - sums[top + right + c] -
          sums[bottom + left + c] + sums[top + left + c];
        const count = sum(3);
        if (count < 0.08 * r * r && r < Math.max(width, height)) continue;
        for (let c = 0; c < 3; c++) data[i * 4 + c] = sum(c) / count;
        break;
      }
    }
    return true;
  }

  function measure(block, line, boxes, ink, width, height) {
    // Fragments sharing a baseline count as one row. Estimate the actual
    // glyph height from ink rather than the detector's padded rectangles.
    const rows = [];
    for (const box of boxes) {
      const prev = rows.at(-1);
      const center = (box.top + box.bottom) / 2;
      if (prev && Math.abs(prev.center - center) < (box.bottom - box.top) * 0.4) {
        prev.left = Math.min(prev.left, box.left);
        prev.right = Math.max(prev.right, box.right);
      } else rows.push({ ...box, center });
    }
    const pitch = rows.length > 1 ? (rows.at(-1).center - rows[0].center) / (rows.length - 1) : height;
    const sizes = rows.map(row => {
      const cutoff = (row.right - row.left) * 0.025;
      let top = Math.max(row.top, Math.round(row.center - pitch / 2));
      let bottom = Math.min(row.bottom, Math.round(row.center + pitch / 2));
      while (top < bottom && ink.density[top] < cutoff) top++;
      while (bottom > top && ink.density[bottom - 1] < cutoff) bottom--;
      return bottom - top;
    }).sort((a, b) => a - b);
    const target = Math.min(pitch, sizes[Math.floor(sizes.length / 2)] * 1.1 || pitch * 0.8);
    const advance = Math.min(pitch, height / rows.length, target * 1.5);
    const unit = line.width * 100 / width;
    if (line.role) block.dataset.role = line.role;
    block.style.color = ink.color;
    block.style.textShadow = '0.04em 0.08em 0.08em ' + (ink.bright ? '#000' : '#fff');
    if (rows.length > 1 && rows.every(r => Math.abs(r.left + r.right - width) < pitch)) {
      block.style.textAlign = 'center';
    }
    // Keep the original anchor. Reserve at most one glyph and one line of
    // spare room, stopping at the game edge and neighbouring text or controls.
    const frame = geometry?.frame;
    const x = line.x + line.width, y = line.y + (line.minHeight ?? line.height);
    let right = Math.min(1, x + target * unit / 100, frame ? (frame.x + frame.width) / geometry.width : 1);
    let bottom = Math.min(1, y + advance * line.height / height, frame ? (frame.y + frame.height) / geometry.height : 1);
    for (const other of lines) {
      if (other === line || other.x >= right || other.y >= bottom ||
          other.x + other.width <= line.x || other.y + other.height <= line.y) continue;
      if (other.x + Number.EPSILON >= x) right = other.x;
      if (other.y + Number.EPSILON >= y) bottom = other.y;
      if (other.x + Number.EPSILON < x && other.y + Number.EPSILON < y) {
        right = x;
        bottom = y;
        break;
      }
    }
    return { block, line, size: target * unit, leading: advance * unit, right, bottom, single: rows.length === 1 };
  }

  const measurements = [];
  const area = lines.reduce((sum, line) => sum + line.width * line.height, 0);
  const scale = Math.min(1, Math.sqrt(2000000 / (image.naturalWidth * image.naturalHeight * area)));
  for (const { line, block } of overlays) {
    try {
      const canvas = document.createElement('canvas');
      const w = line.width * image.naturalWidth, h = line.height * image.naturalHeight;
      const width = canvas.width = Math.max(1, Math.round(w * scale));
      const height = canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;
      const originalY = line.originalY ?? line.y;
      ctx.drawImage(image, line.x * image.naturalWidth, originalY * image.naturalHeight, w, h, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height);
      const boxes = line.regions ? line.regions.map(r => ({
        left: Math.max(0, Math.floor((r.x - line.x) * width / line.width)),
        top: Math.max(0, Math.floor((r.y - originalY) * height / line.height)),
        right: Math.min(width, Math.ceil((r.x + r.width - line.x) * width / line.width)),
        bottom: Math.min(height, Math.ceil((r.y + r.height - originalY) * height / line.height)),
      })) : [{ left: 0, top: 0, right: width, bottom: height }];
      const ink = findInk(pixels, boxes);
      const radius = Math.max(3, Math.round((boxes[0].bottom - boxes[0].top) * 0.55));
      if (!ink || !restoreBackground(pixels, ink.mask, radius)) continue;
      ctx.putImageData(pixels, 0, 0);
      // A live canvas can disappear when the compositor resizes the view.
      // Keep a static transparent crop alongside the screenshot instead.
      const patch = document.createElement('img');
      patch.alt = '';
      const src = canvas.toDataURL();
      if (src === 'data:,') continue;
      patch.src = src;
      patch.style.left = block.style.left;
      patch.style.top = originalY * 100 + '%';
      patch.style.width = block.style.width;
      patch.style.height = line.height * 100 + '%';
      block.parentNode.prepend(patch);
      measurements.push(measure(block, line, boxes, ink, width, height));
    } catch {
      // A failed canvas readback must not hide the rest of the translation.
      delete block.dataset.role;
    } finally {
      block.style.visibility = '';
    }
  }

  function overflows({ block }) {
    return block.scrollHeight > block.clientHeight || block.scrollWidth > block.clientWidth;
  }

  function setSize({ block, size, leading }, scale, compact = true) {
    block.style.setProperty('--text-size', size * scale + 'cqw');
    block.style.setProperty('--row-height', (compact ? Math.min(leading, size) : leading) * scale + 'cqw');
  }

  // Batch layout reads and writes across all labels. Resizes reuse the
  // original patches, glyph sizes and available space.
  function refit() {
    const rect = image.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const rightEdge = (window.innerWidth - rect.x) / rect.width;
    const bottomEdge = (window.innerHeight - rect.y) / rect.height;
    for (const item of measurements) {
      const { block: { style }, line } = item;
      style.width = line.width * 100 + '%';
      style.minHeight = style.maxHeight = (line.minHeight ?? line.height) * 100 + '%';
      setSize(item, 1, false);
    }
    let pending = measurements.filter(overflows);
    for (const item of pending) setSize(item, 1);
    pending = pending.filter(overflows);
    const wider = pending.filter(({ single, block, size, leading }) => single ||
      block.scrollWidth > block.clientWidth ||
      block.scrollHeight - block.clientHeight >= Math.min(size, leading) * rect.width / 100);
    for (const { block, line, right } of wider) {
      const width = Math.min(right, rightEdge) - line.x;
      if (width > line.width) block.style.width = width * 100 + '%';
    }
    pending = pending.filter(overflows);
    for (const item of pending) {
      item.extra = (item.block.scrollHeight - item.block.clientHeight) / rect.height;
    }
    for (const { block, line, bottom, extra } of pending) {
      const height = line.minHeight ?? line.height;
      const available = Math.min(bottom, bottomEdge) - line.y;
      if (available > height && extra > 0) {
        block.style.minHeight = block.style.maxHeight = Math.min(height + extra, available) * 100 + '%';
      }
    }
    // The previous 60% floor could still leave a scrollbar. Check actual
    // line breaks, reducing the font only after all free space is used.
    const smaller = pending.filter(overflows).map(item => ({ item, low: 0, high: 1 }));
    if (!smaller.length) return;
    for (let i = 0; i < 7; i++) {
      for (const { item, low, high } of smaller) setSize(item, (low + high) / 2);
      for (const range of smaller) {
        const mid = (range.low + range.high) / 2;
        if (overflows(range.item)) range.high = mid;
        else range.low = mid;
      }
    }
    for (const { item, low, high } of smaller) setSize(item, low || high);
  }
  refit();
  return refit;
}

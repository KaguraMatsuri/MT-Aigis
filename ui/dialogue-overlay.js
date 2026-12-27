// The screenshot stays in the existing <img>. Only ink inside the original OCR
// regions is replaced. All measurements below are in pixels of the local crop.
function paintDialogue(image, story) {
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
        for (let x = box.left; x < box.right; x++) {
          const i = y * width + x;
          if (bright ? light[i] < threshold : light[i] > threshold) continue;
          density[y]++;
          if (bright ? light[i] >= edge : light[i] <= edge) {
            for (let c = 0; c < 3; c++) rgb[c] += data[i * 4 + c];
            samples++;
          }
          for (let dy = Math.max(0, y - radius); dy <= Math.min(height - 1, y + radius); dy++) {
            mask.fill(1, dy * width + Math.max(0, x - radius), dy * width + Math.min(width, x + radius + 1));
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

  function typeset(block, line, boxes, ink, width, height) {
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
    block.dataset.role = line.role;
    block.style.color = ink.color;
    block.style.textShadow = '0.04em 0.08em 0.08em ' + (ink.bright ? '#000' : '#fff');
    if (rows.length > 1 && rows.every(r => Math.abs(r.left + r.right - width) < pitch)) {
      block.style.textAlign = 'center';
    }
    function setSize(scale) {
      block.style.setProperty('--text-size', target * unit * scale + 'cqw');
      block.style.setProperty('--row-height', advance * unit * scale + 'cqw');
    }
    function fits() {
      return block.scrollHeight <= block.clientHeight + 1 && block.scrollWidth <= block.clientWidth + 1;
    }
    setSize(1);
    if (fits()) return;
    // Use the browser's real CJK and Latin wrapping. Only shrink when the
    // translation needs it, retaining scrolling for unusually long output.
    let low = 0.6, high = 1;
    for (let i = 0; i < 5; i++) {
      const size = (low + high) / 2;
      setSize(size);
      if (fits()) low = size;
      else high = size;
    }
    setSize(low);
  }

  const area = story.reduce((sum, { line }) => sum + line.width * line.height, 0);
  const scale = Math.min(1, Math.sqrt(2000000 / (image.naturalWidth * image.naturalHeight * area)));
  for (const { line, block } of story) {
    try {
      const canvas = document.createElement('canvas');
      const w = line.width * image.naturalWidth, h = line.height * image.naturalHeight;
      const width = canvas.width = Math.max(1, Math.round(w * scale));
      const height = canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;
      ctx.drawImage(image, line.x * image.naturalWidth, line.y * image.naturalHeight, w, h, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height);
      const boxes = line.regions.map(r => ({
        left: Math.max(0, Math.floor((r.x - line.x) * width / line.width)),
        top: Math.max(0, Math.floor((r.y - line.y) * height / line.height)),
        right: Math.min(width, Math.ceil((r.x + r.width - line.x) * width / line.width)),
        bottom: Math.min(height, Math.ceil((r.y + r.height - line.y) * height / line.height)),
      }));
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
      patch.style.top = block.style.top;
      patch.style.width = block.style.width;
      patch.style.height = block.style.minHeight;
      block.parentNode.prepend(patch);
      typeset(block, line, boxes, ink, width, height);
    } catch {
      // A failed canvas readback must not hide the rest of the translation.
      delete block.dataset.role;
    } finally {
      block.style.visibility = '';
    }
  }
}

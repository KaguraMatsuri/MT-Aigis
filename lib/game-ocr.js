const { execFile } = require('node:child_process');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);

function parseTesseractTsv(tsv) {
  const lines = [];
  let pageWidth, pageHeight, line;
  for (const row of tsv.split(/\r?\n/)) {
    const fields = row.split('\t');
    // Tesseract's page and line rows contain the boxes. Only word rows carry text.
    if (fields[0] === '1') {
      pageWidth = Number(fields[8]);
      pageHeight = Number(fields[9]);
      if (!(pageWidth > 0 && pageHeight > 0)) throw new Error('OCR_INVALID_PAGE');
      line = null;
    } else if (fields[0] === '4') {
      line = {
        text: '',
        x: Number(fields[6]) / pageWidth, y: Number(fields[7]) / pageHeight,
        width: Number(fields[8]) / pageWidth, height: Number(fields[9]) / pageHeight,
      };
      lines.push(line);
    } else if (fields[0] === '5' && line) {
      const word = fields[11]?.trim();
      if (!word) continue;
      if (/[a-z0-9]$/i.test(line.text) && /^[a-z0-9]/i.test(word)) line.text += ' ';
      line.text += word;
    }
  }
  if (!pageWidth) throw new Error('OCR_INVALID_PAGE');
  return lines;
}

async function recognizeGameText(png, { executable, platform = process.platform, signal } = {}) {
  signal?.throwIfAborted();
  if (!Buffer.isBuffer(png) || !png.length || typeof executable !== 'string' ||
      !path.isAbsolute(executable) || executable.includes('\0') ||
      (platform !== 'darwin' && platform !== 'linux')) throw new Error('OCR_INVALID_INPUT');
  const args = platform === 'linux'
    ? ['stdin', 'stdout', '-l', 'jpn', '--psm', '11', '-c', 'tessedit_create_tsv=1']
    : [];
  try {
    const pending = run(executable, args, { env: {}, signal });
    const child = pending.child;
    // Missing language data or cancellation may close the pipe mid-image.
    child.stdin.on('error', () => child.kill());
    child.stdin.end(png);
    const { stdout } = await pending;
    const lines = platform === 'linux' ? parseTesseractTsv(stdout) : JSON.parse(stdout);
    return lines.flatMap(({ text, x, y, width, height }) => {
      if (typeof text !== 'string' || !text.trim() || ![x, y, width, height].every(Number.isFinite)) return [];
      const left = Math.max(0, x), top = Math.max(0, y);
      const right = Math.min(1, x + width), bottom = Math.min(1, y + height);
      if (right <= left || bottom <= top) return [];
      return [{ text: text.trim(), x: left, y: top, width: right - left, height: bottom - top }];
    });
  } catch {
    signal?.throwIfAborted();
    // Child stderr and JSON parse errors can include private screenshot text.
    throw new Error('OCR_FAILED');
  }
}

module.exports = { recognizeGameText };

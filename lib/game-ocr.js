const { execFile } = require('node:child_process');
const fs = require('node:fs');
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

function recognizeLocalGameText(png, { signal } = {}) {
  let executable;
  switch (process.platform) {
    case 'darwin':
      executable = path.basename(path.dirname(__dirname)) === 'app.asar'
        ? path.join(process.resourcesPath, '..', 'Helpers', 'game-ocr')
        : '/usr/bin/swift';
      break;
    case 'win32':
      executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      break;
    case 'linux':
      executable = '/usr/bin/tesseract';
      break;
    default:
      return Promise.reject(new Error('OCR_UNAVAILABLE'));
  }
  return recognizeGameText(png, { executable, signal });
}

async function recognizeGameText(png, { executable, platform = process.platform, signal } = {}) {
  signal?.throwIfAborted();
  if (!Buffer.isBuffer(png) || !png.length || typeof executable !== 'string' ||
      !path.isAbsolute(executable) || executable.includes('\0') ||
      !['darwin', 'linux', 'win32'].includes(platform)) throw new Error('OCR_INVALID_INPUT');
  try {
    const env = {};
    let args = [];
    if (platform === 'linux') {
      args = ['stdin', 'stdout', '-l', 'jpn', '--psm', '11', '-c', 'tessedit_create_tsv=1'];
    } else if (platform === 'win32') {
      // Only the static application script is a command. Pass the PNG solely over stdin.
      const script = fs.readFileSync(path.join(__dirname, 'game-ocr.ps1'), 'utf8');
      args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script];
      for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE']) {
        if (process.env[key]) env[key] = process.env[key];
      }
    } else if (executable === '/usr/bin/swift') {
      args = [path.join(__dirname, '..', 'scripts', 'game-ocr.swift')];
    }
    const pending = run(executable, args, { env, signal, timeout: 20000, windowsHide: true });
    const child = pending.child;
    // On early exit the pipe can close before we receive the recognizer's error.
    child.stdin.on('error', error => { if (error.code !== 'EPIPE') child.kill(); });
    child.stdin.end(png);
    const { stdout } = await pending;
    signal?.throwIfAborted();
    const lines = platform === 'linux' ? parseTesseractTsv(stdout) : JSON.parse(stdout);
    return lines.flatMap(({ text, x, y, width, height }) => {
      if (typeof text !== 'string' || !text.trim() || ![x, y, width, height].every(Number.isFinite)) return [];
      const left = Math.max(0, x), top = Math.max(0, y);
      const right = Math.min(1, x + width), bottom = Math.min(1, y + height);
      if (right <= left || bottom <= top) return [];
      return [{ text: text.trim(), x: left, y: top, width: right - left, height: bottom - top }];
    });
  } catch (error) {
    signal?.throwIfAborted();
    if (error.code === 'ENOENT' || error.code === 'EACCES' ||
        (platform === 'win32' && error.code === 2) ||
        (platform === 'linux' && /failed loading language|couldn.t load any languages|jpn\.traineddata/i.test(error.stderr))) {
      throw new Error('OCR_UNAVAILABLE');
    }
    // Child stderr and JSON parse errors can include private screenshot text.
    throw new Error('OCR_FAILED');
  }
}

module.exports = { recognizeLocalGameText, recognizeGameText };

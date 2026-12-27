// Exercise the installed helper with repository images and no provider or credentials.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.resolve(process.argv[2]);
const windows = process.platform === 'win32';
const worker = path.join(dir, windows ? 'mt-ocr.exe' : 'mt-ocr');
for (const file of ['Rust', 'PaddleOCR', 'ONNX-Runtime', 'ONNX-ThirdPartyNotices']) {
  assert.ok(fs.statSync(path.join(dir, 'licenses', file + '.txt')).size > 0);
}
function read(name) {
  const input = fs.readFileSync(path.join(__dirname, '..', '.github', 'assets', name + '.png'));
  const rows = JSON.parse(execFileSync(worker, [], {
    input, windowsHide: true, timeout: 30000,
    env: windows ? { SystemRoot: process.env.SystemRoot } : {},
  }));
  for (const { text, x, y, width, height, score } of rows) {
    assert.ok(text.trim() && x >= 0 && y >= 0 && width > 0 && height > 0);
    assert.ok(x + width <= 1 + Number.EPSILON && y + height <= 1 + Number.EPSILON);
    assert.ok(Number.isFinite(score) && score >= 0.5 && score <= 1);
  }
  return (expected, cx, cy) => {
    assert.ok(rows.some(({ text, x, y, width, height }) =>
      text === expected && cx >= x && cy >= y && cx <= x + width && cy <= y + height), expected);
  };
}

const game = read('readme-screenshot-macos');
game('ミッション', 0.17, 0.28);
game('神殿', 0.16, 0.48);
game('交換所', 0.17, 0.56);
game('ショップ', 0.17, 0.645);
game('王子の仕事も手伝ってあげる。', 0.38, 0.55);
const news = read('notice-translation');
news('いつもご利用いただきありがとうございます。', 0.23, 0.30);
news('キャンペーン', 0.17, 0.35);

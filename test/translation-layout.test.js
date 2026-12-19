const assert = require('node:assert/strict');
const test = require('node:test');
const { groupTextLines } = require('../lib/translation-layout');

function box(text, x, y, width, height, scale = 1) {
  return Object.freeze({
    text, x: x * scale / (1920 * scale), y: y * scale / (1280 * scale),
    width: width * scale / (1920 * scale), height: height * scale / (1280 * scale),
  });
}

test('merges the overlapping dialogue rows in reading order across source pixel densities', () => {
  for (const scale of [0.5, 1, 1.25, 1.5, 2, 3]) {
    const first = box('プレゼント配りの合間に、', 689, 904, 414, 47, scale);
    const second = box('王子の仕事も手伝ってあげる。', 686, 938, 492, 55, scale);
    const input = Object.freeze([second, first]);
    const [paragraph, ...others] = groupTextLines(input);
    assert.equal(others.length, 0);
    assert.equal(paragraph.text, first.text + '\n' + second.text);
    assert.equal(paragraph.x, second.x);
    assert.equal(paragraph.y, first.y);
    assert.equal(paragraph.x + paragraph.width, second.x + second.width);
    assert.equal(paragraph.y + paragraph.height, second.y + second.height);
  }
});

test('keeps parallel columns and separate buttons out of the dialogue', () => {
  const blocks = [
    box('right', 1050, 820, 260, 50),
    box('next', 465, 980, 120, 65),
    box('left', 465, 820, 140, 50),
    box('2', 1050, 856, 140, 50),
    box('1', 460, 854, 260, 50),
    box('3', 464, 894, 220, 50),
  ];
  assert.deepEqual(groupTextLines(blocks).map(item => item.text), ['left\n1\n3', 'right\n2', 'next']);
});

test('separates overlapping objects with incompatible height, alignment, or row position', () => {
  const first = box('header', 80, 60, 300, 120);
  for (const other of [
    box('counter', 80, 170, 120, 25),
    box('adjacent', 360, 144, 150, 120),
    box('same-row', 100, 72, 90, 120),
    box('below', 80, 181, 280, 120),
  ]) {
    assert.deepEqual(groupTextLines([other, first]), [first, other]);
  }
  assert.deepEqual(groupTextLines([]), []);
});

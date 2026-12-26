const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/native-overlay.js'), 'utf8');

function render(lines) {
  const nodes = new Map();
  let show;
  function element() {
    return {
      dataset: {}, style: { setProperty(key, value) { this[key] = value; } },
      addEventListener() {}, showModal() {}, removeAttribute() {}, setAttribute() {},
      replaceChildren(fragment) { this.children = fragment.children; },
    };
  }
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }
  vm.runInNewContext(source, {
    window: { mtAigisOverlay: { onState(listener) { show = listener; } } },
    document: {
      getElementById: node, querySelector: node, documentElement: {}, createElement: element,
      createDocumentFragment() {
        return { children: [], appendChild(child) { this.children.push(child); },
          get childElementCount() { return this.children.length; } };
      },
    },
  });
  show({ kind: 'game-translation', image: 'data:image/png;base64,AA==', aspect: 960 / 660, lines });
  return node('translation-lines').children;
}

function row(text, x, y, width, height = 34.5) {
  return Object.freeze({ text, x: x / 960, y: y / 660, width: width / 960, height: height / 660 });
}

function bounds(block) {
  const px = (key, scale) => Math.round(parseFloat(block.style[key]) * scale / 100);
  return [px('left', 960), px('top', 660), px('width', 960), px('minHeight', 660)];
}

test('overlapping dialogue rows share one background, union bounds, line breaks and font size', () => {
  const upper = row('虽然这么想着，我还是在空闲时间里调查着关于魔物的事', 30, 510, 623);
  const lower = row('但面对那庞大的数量，我不禁叹了口气。', 30, 534.5, 582);
  const blocks = render(Object.freeze([lower, upper]));
  assert.equal(blocks.length, 1);
  assert.deepEqual(bounds(blocks[0]), [30, 510, 623, 59]);
  assert.equal(blocks[0].textContent, upper.text + '\n' + lower.text);
  assert.ok(parseFloat(blocks[0].style['--text-size']) > 0);
});

test('successive rows compare with their immediate neighbour, not the combined height', () => {
  const rows = [row('first dialogue row', 35, 480, 582), row('second dialogue row', 30, 505, 623, 36),
    row('last dialogue row', 33, 530, 520, 35)];
  const blocks = render(rows);
  assert.equal(blocks.length, 1);
  assert.deepEqual(bounds(blocks[0]), [30, 480, 623, 85]);
  assert.equal(blocks[0].textContent, rows.map(r => r.text).join('\n'));
});

test('separate columns, distinct labels, menu items, uneven heights and separated rows stay independent', () => {
  for (const rows of [
    [row('left', 30, 510, 420), row('right', 500, 511, 420)],
    [row('left 1', 30, 510, 420), row('left 2', 30, 535, 420), row('right', 500, 560, 420)],
    [row('item 1', 30, 510, 180), row('item 2', 30, 535, 180)],
    [row('dialogue', 30, 510, 623), row('button', 30, 535, 180)],
    [row('title', 30, 510, 580, 50), row('detail', 30, 550, 580, 28)],
    [row('label', 30, 510, 580), row('label', 30, 513, 580)],
    [row('label', 30, 510, 580), row('other', 92, 535, 580)],
    [row('first', 30, 510, 580), row('touching', 30, 544.5, 580)],
    [row('first', 30, 510, 580), row('second', 30, 550, 580)],
  ]) {
    assert.deepEqual(render(rows).map(block => block.textContent), rows.map(r => r.text));
  }
});

test('long translations retain the next control as their scrolling boundary', () => {
  const text = 'long translation '.repeat(100);
  const blocks = render([row(text, 30, 510, 623, 35), row('next control', 30, 570, 120)]);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].textContent, text);
  assert.deepEqual(bounds(blocks[0]), [30, 510, 623, 35]);
  assert.equal(Math.round(parseFloat(blocks[0].style.maxHeight) * 6.6), 60);
});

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

test('offset dialogue with a taller second row sorts below the speaker for every input order', () => {
  const speaker = row('name', 32, 547.5, 145, 28);
  const first = row('first', 41, 577, 539, 28);
  const second = row('second', 30, 593.5, 740, 42.5);
  for (const order of [
    [speaker, first, second], [speaker, second, first], [first, second, speaker],
    [first, speaker, second], [second, speaker, first], [second, first, speaker],
  ]) {
    const blocks = render(Object.freeze(order));
    assert.deepEqual(blocks.map(b => b.textContent), ['name', 'first\nsecond']);
    assert.deepEqual(bounds(blocks[0]), [32, 548, 145, 28]);
    assert.deepEqual(bounds(blocks[1]), [30, 577, 740, 59]);
  }
});

test('independent labels stack only in the affected column and preserve room for wrapping', () => {
  const blocks = render([
    row('third', 10, 170, 160, 35), row('right', 190, 145, 130, 50),
    row('first', 10, 130, 180, 30), row('second', 15, 145, 165, 30),
    row('separate', 12, 300, 100, 30),
  ]);
  const byText = Object.fromEntries(blocks.map(b => [b.textContent, b]));
  assert.deepEqual(bounds(byText.first), [10, 130, 180, 30]);
  assert.deepEqual(bounds(byText.second), [15, 160, 165, 30]);
  assert.deepEqual(bounds(byText.third), [10, 190, 160, 35]);
  assert.deepEqual(bounds(byText.right), [190, 145, 130, 50]);
  assert.deepEqual(bounds(byText.separate), [12, 300, 100, 30]);
  assert.equal(Math.round(parseFloat(byText.third.style.maxHeight) * 6.6), 110);
});

test('bottom overflow pushes the intersecting rows up across both columns', () => {
  const rows = [
    row('a', 30, 560, 250, 40), row('b', 490, 566, 260, 38),
    row('wide', 150, 588, 520, 48), row('menu', 810, 600, 100, 54),
    row('c', 40, 619, 160, 35), row('d', 590, 624, 190, 30),
  ];
  for (const order of [rows, rows.slice().reverse()]) {
    const positions = Object.fromEntries(render(order).map(b => [b.textContent, bounds(b)[1]]));
    assert.deepEqual(positions, { a: 537, b: 539, wide: 577, menu: 600, c: 625, d: 630 });
  }
});

test('a short last line does not extend the dialogue background over an adjacent button', () => {
  const blocks = render([
    row('first', 30, 500, 760, 40), row('second', 30, 530, 350, 40),
    row('button', 570, 546, 150, 28),
  ]);
  assert.deepEqual(blocks.map(bounds), [[30, 500, 760, 40], [30, 540, 350, 40], [570, 546, 150, 28]]);
});

test('a label in another column does not split a paragraph or move with it', () => {
  const blocks = render([
    row('second', 30, 530, 510, 40), row('menu', 720, 520, 150, 28),
    row('first', 30, 500, 580, 40), row('last', 30, 560, 350, 40),
  ]);
  assert.deepEqual(blocks.map(b => b.textContent), ['first\nsecond\nlast', 'menu']);
  assert.deepEqual(blocks.map(bounds), [[30, 500, 580, 100], [720, 520, 150, 28]]);
});

test('oversized stacks keep every scrollable label within the image', () => {
  const blocks = render([row('a', 30, 0, 180, 300), row('b', 30, 100, 180, 300), row('c', 30, 200, 180, 300)]);
  assert.equal(blocks.length, 3);
  let bottom = 0;
  for (const b of blocks) {
    const y = parseFloat(b.style.top);
    const min = parseFloat(b.style.minHeight);
    const max = parseFloat(b.style.maxHeight);
    assert.ok(y >= bottom - 1e-9 && min > 0 && min <= max + 1e-9);
    bottom = y + max;
    assert.ok(bottom <= 100 + 1e-9);
  }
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

test('local dialogue and menu positions stay fixed, even when OCR bounding boxes intersect', () => {
  const upper = row('a', 30, 510, 650);
  const lower = row('b', 30, 534, 335);
  const dialogue = { ...row('translated', 30, 510, 650, 58.5), role: 'dialogue', regions: [upper, lower] };
  const button = row('menu', 555, 546, 112, 28);
  const blocks = render([dialogue, button]);
  assert.deepEqual(blocks.map(bounds), [[30, 510, 650, 59], [555, 546, 112, 28]]);
  assert.equal(blocks[0].style.visibility, 'hidden');
  assert.equal(blocks[1].style.visibility, undefined);
});

test('only valid, bounded dialogue regions reach the local overlay', () => {
  const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  const normalize = vm.runInNewContext(main.slice(main.indexOf('function normalizeOverlayState('),
    main.indexOf('function isUpdateOverlay(')) + 'normalizeOverlayState', {
    appText: () => '', effectiveLanguage: () => 'zh',
  });
  const box = { x: 0.1, y: 0.6, width: 0.5, height: 0.2 };
  const part = { ...box, height: 0.1 };
  const base = { ...box, text: 'a' };
  const dialogue = { ...base, role: 'dialogue', regions: [part] };
  const read = lines => JSON.parse(JSON.stringify(normalize({
    kind: 'game-translation', aspect: 1.5, image: 'data:image/png;base64,AA==', lines,
  }).lines));
  assert.deepEqual(read([{ ...dialogue, regions: [{ ...part, text: 'private', score: 1 }] }]), [dialogue]);
  for (const bad of [null, { ...part, x: -1 }, { ...part, height: NaN }, { ...part, y: 0.8 }]) {
    assert.deepEqual(read([{ ...dialogue, regions: [bad] }]), [base]);
  }
  assert.deepEqual(read([{ ...dialogue, role: 'other' }]), [base]);
  assert.deepEqual(read([{ ...dialogue, regions: Array(257).fill(part) }]), [base]);
  assert.deepEqual(read([{ ...dialogue, regions: Array(256).fill(part) }, dialogue])[1], base);
});

// Coordinates are fractions of the captured frame. Compare spacing to the
// local line height so a scaled game keeps the same reading order.
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const hiragana = /\p{Script=Hiragana}/u;
const punctuation = /[「」『』。、！？…]/u;
const end = /[」』。！？!?]$/u;
const openQuote = /「[^」]*$|『[^』]*$/u;
const quoteFragment = /^(?:[「『][…・.。!?！？]*|[…・.。!?！？]*[」』])$/u;
const shortName = /^[\p{Script=Katakana}\p{Script=Han}ー]{2,8}$/u;
const center = box => box.y + box.height / 2;

function bounds(boxes) {
  if (boxes.length === 1) {
    const { x, y, width, height } = boxes[0];
    return { x, y, width, height };
  }
  const x = Math.min(...boxes.map(box => box.x));
  const y = Math.min(...boxes.map(box => box.y));
  const right = Math.max(...boxes.map(box => box.x + box.width));
  const bottom = Math.max(...boxes.map(box => box.y + box.height));
  return { x, y, width: right - x, height: bottom - y };
}

function makeRows(boxes) {
  const bands = [];
  for (const box of [...boxes].sort((a, b) => center(a) - center(b))) {
    const band = bands.at(-1);
    if (band && center(box) - center(band[0]) < 0.4 * Math.min(box.height, band[0].height)) {
      band.push(box);
    } else bands.push([box]);
  }
  const rows = [];
  for (const band of bands) {
    let row;
    for (const box of band.sort((a, b) => a.x - b.x)) {
      const last = row?.boxes.at(-1);
      const gap = last && box.x - last.x - last.width;
      const h = last && Math.min(box.height, last.height);
      // After a sentence boundary require evidence of another prose fragment.
      // Short buttons and noun labels can be immediately beside the dialogue.
      const continuation = (box.text.length >= 5 && box.width >= 2 * box.height &&
        (punctuation.test(box.text) || /\p{Script=Hiragana}$/u.test(box.text))) ||
        (last && openQuote.test(row.text) && (hiragana.test(box.text) || /[」』]$/u.test(box.text)));
      if (!last || gap > 1.4 * h || gap < -0.5 * h || /^[「『]/u.test(box.text) ||
          (end.test(last.text) && !continuation) ||
          Math.max(box.height, last.height) > 1.6 * h) {
        row = { boxes: [], text: '' };
        rows.push(row);
      }
      row.boxes.push(box);
      row.text += box.text;
    }
  }
  return rows.filter(row => japanese.test(row.text)).map(row => ({ ...row, ...bounds(row.boxes) }));
}

function follows(a, b) {
  const h = Math.min(a.height, b.height);
  const step = center(b) - center(a);
  return Math.max(a.height, b.height) <= 1.8 * h && step > 0.4 * h &&
    step <= 0.85 * (a.height + b.height) && Math.abs(a.x - b.x) <= 2.5 * h;
}

function isDialogue({ text, width, y, boxes }) {
  if (y < 0.45 && width < 0.2) return false;
  if (punctuation.test(text) && (hiragana.test(text) || /[「」『』。]/u.test(text))) return true;
  // A row of short menu labels can be as wide as a sentence when combined.
  return y >= 0.56 && width >= 0.22 && boxes.some(box => box.text.length >= 9) && hiragana.test(text);
}

function alignedName(row, next) {
  // The detector can split a name into individual glyphs. Only combine
  // adjacent fragments directly above the reply, never a row of options.
  return row.y >= 0.58 && row.x < 0.35 && Math.abs(row.x - next.x) <= row.height &&
    shortName.test(row.text) && row.boxes.every((box, i, boxes) => {
      if (!i) return true;
      const prev = boxes[i - 1];
      return box.x - prev.x - prev.width <= Math.min(box.height, prev.height);
    });
}

function isolatedPattern(box, boxes) {
  // Repeated strokes in scenery can look like a tiny label. Require several
  // independent signals; retain real short words, button groups and unknown scores.
  if (!(box.score < 0.75) || center(box) >= 0.5 || !/^(\p{Script=Han})\1$/u.test(box.text)) return false;
  return !boxes.some(other => {
    if (box === other) return false;
    const gap = Math.min(box.height, other.height) * 2;
    return other.x < box.x + box.width + gap && box.x < other.x + other.width + gap &&
      other.y < box.y + box.height + gap && box.y < other.y + other.height + gap;
  });
}

function segment(rows, role) {
  const regions = rows.flatMap(row => row.boxes.map(({ x, y, width, height }) => ({ x, y, width, height })));
  return { text: rows.map(row => row.text).join(''), ...bounds(regions), role, regions };
}

function groupOcrDialogue(boxes) {
  const lines = boxes.filter(box => japanese.test(box.text));
  const rows = makeRows(boxes.filter(box => box.height <= 0.14 &&
    (japanese.test(box.text) || quoteFragment.test(box.text))));
  // Search in the same column. Side buttons can fall between two baselines.
  const below = new Map(rows.map(row => [row, rows.find(other => follows(row, other))]));
  const dialogue = new Set(rows.filter(isDialogue));
  const speakers = new Set();
  // Within a matched quote a question mark can be a pause, and a short
  // nominal fragment can be part of the sentence rather than a new name.
  // An unmatched opening mark alone must not absorb controls below it.
  const continuations = new Set();
  for (const first of dialogue) {
    const opening = first.text.match(openQuote)?.[0][0];
    if (!opening) continue;
    const close = opening === '「' ? '」' : '』';
    const parts = [];
    for (let row = below.get(first); row && !/^[「『]/u.test(row.text); row = below.get(row)) {
      parts.push(row);
      if (row.text.includes(close)) {
        for (const part of parts) continuations.add(part);
        break;
      }
    }
  }
  // Propagate evidence backwards when only the last line has punctuation.
  for (const row of [...rows].sort((a, b) => center(b) - center(a))) {
    const next = below.get(row);
    if (!next || continuations.has(row)) continue;
    const name = alignedName(row, next);
    if (name && next.boxes.length === 1 && /^\p{Script=Hiragana}{1,2}$/u.test(next.text)) {
      speakers.add(row);
      dialogue.add(next);
    } else if (dialogue.has(next)) {
      const quoted = /^[「『]/u.test(next.text);
      if ((row.boxes.length === 1 || name) && row.text.length <= 8 && !punctuation.test(row.text) &&
          (quoted || (!hiragana.test(row.text) && row.width < next.width * 0.65))) {
        speakers.add(row);
      } else if (!quoted && row.text.length >= 4 && hiragana.test(row.text)) dialogue.add(row);
    }
  }
  const used = new Set();
  const story = [];
  for (const first of rows) {
    if (used.has(first.boxes[0])) continue;
    const next = below.get(first);
    if (speakers.has(first)) {
      story.push(segment([first], 'speaker'));
      for (const box of first.boxes) used.add(box);
      continue;
    }
    if (!dialogue.has(first)) continue;
    const paragraph = [first];
    for (let row = next; row; row = below.get(row)) {
      if (used.has(row.boxes[0]) || speakers.has(row) || /^[「『]/u.test(row.text)) break;
      if (!continuations.has(row) && !dialogue.has(row) &&
          (end.test(paragraph.at(-1).text) || (!hiragana.test(row.text) && !punctuation.test(row.text)))) break;
      paragraph.push(row);
    }
    for (const row of paragraph) for (const box of row.boxes) used.add(box);
    story.push(segment(paragraph, 'dialogue'));
  }
  // A lone weak stroke just under a wide sentence is often a frame edge.
  // Keep isolated menu characters, absent confidence and real short replies.
  const hasStory = story.some(part => part.role === 'dialogue' && part.y >= 0.58);
  const labels = lines.filter(box => !used.has(box) && !(hasStory && isolatedPattern(box, boxes)) &&
    !(box.text.length === 1 && box.score < 0.75 && box.width <= box.height &&
      story.some(part => part.role === 'dialogue' && part.width >= 0.25 && follows(part.regions.at(-1), box))));
  return labels.map(({ text, x, y, width, height }) => ({ text, x, y, width, height })).concat(story);
}

module.exports = { groupOcrDialogue };

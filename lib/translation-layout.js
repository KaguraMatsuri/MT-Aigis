// OCR reports fractions of the cropped image. Compare adjacent rows rather than
// the growing paragraph, so nearby buttons and parallel columns stay separate.
function follows(previous, line) {
  const short = Math.min(previous.height, line.height);
  if (short * 2 < Math.max(previous.height, line.height)) return false;
  const step = line.y - previous.y;
  if (step < short / 3 || line.y > previous.y + previous.height) return false;
  const narrow = Math.min(previous.width, line.width);
  return Math.abs(previous.x - line.x) <= narrow / 5;
}

function groupTextLines(lines) {
  const groups = [];
  const ordered = [...lines].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const line of ordered) {
    const group = groups.findLast(item => follows(item.last, line));
    if (!group) {
      groups.push({ last: line, box: { ...line } });
      continue;
    }
    const box = group.box;
    const right = Math.max(box.x + box.width, line.x + line.width);
    const bottom = Math.max(box.y + box.height, line.y + line.height);
    box.x = Math.min(box.x, line.x);
    box.width = right - box.x;
    box.height = bottom - box.y;
    box.text += '\n' + line.text;
    group.last = line;
  }
  return groups.map(group => group.box);
}

module.exports = { groupTextLines };

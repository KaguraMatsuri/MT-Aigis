// Loaded only for local OCR dialogue. Each row is [ja, zh, zh-Hant, en].
// Japanese names follow aigis1000.jp and wikiwiki.jp/aigiszuki. Localizations
// include community usage (e.g. gamer.com.tw, board 27417, thread 1352).
const terms = require('./aigis-terms.json');
const column = { ja: 0, zh: 1, 'zh-Hant': 2, en: 3 };
const names = new Map();
const byInitial = new Map();
const katakana = /[\p{Script=Katakana}ー]/u;

for (const [category, rows] of Object.entries(terms)) {
  const speaker = ['characters', 'aliases', 'titles'].includes(category);
  for (const row of rows) {
    const source = row[0];
    if (speaker) names.set(source, row);
    const first = source.charCodeAt(0);
    if (!byInitial.has(first)) byInitial.set(first, []);
    byInitial.get(first).push(row);
  }
}
for (const rows of byInitial.values()) rows.sort((a, b) => b[0].length - a[0].length);

function speakerName(text, language) {
  return names.get(text)?.[column[language]] ?? text;
}

// Only bundled pairs can enter the system message. Never interpolate unknown OCR text.
function sceneTerms(scene, language) {
  const target = column[language];
  if (!target) return null;
  const matches = Object.create(null);
  let found = false;
  for (const [role, text] of scene) {
    if (role === 'speaker') {
      const row = names.get(text);
      if (row) {
        matches[row[0]] = row[target];
        found = true;
      }
      continue;
    }
    if (role !== 'dialogue') continue;
    for (let i = 0; i < text.length; i++) {
      const rows = byInitial.get(text.charCodeAt(i));
      if (!rows) continue;
      for (const row of rows) {
        const source = row[0];
        if (!text.startsWith(source, i)) continue;
        // Do not extract a name from a longer katakana word.
        if ((katakana.test(source[0]) && katakana.test(text[i - 1])) ||
            (katakana.test(source.at(-1)) && katakana.test(text[i + source.length]))) continue;
        matches[source] = row[target];
        found = true;
        i += source.length - 1;
        break;
      }
    }
  }
  return found ? JSON.stringify(matches) : null;
}

module.exports = { speakerName, sceneTerms, isSpeaker: text => names.has(text) };

// Run with electron --headless test/electron-dialogue.cjs. No provider or game session.
const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { groupOcrDialogue } = require('../lib/ocr-dialogue');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-dialogue-'));
app.setPath('appData', scratch);
app.setPath('userData', scratch);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
if (process.platform === 'darwin') {
  app.commandLine.appendSwitch('use-mock-keychain');
  app.setActivationPolicy('prohibited');
}
const output = process.env.MT_AIGIS_TEST_OUTPUT;
if (output) fs.mkdirSync(output, { recursive: true });
const root = path.resolve(__dirname, '..');

function fixture(light) {
  const image = document.createElement('canvas');
  image.width = 1920;
  image.height = 1280;
  const ctx = image.getContext('2d');
  ctx.scale(2, 2);
  const bg = ctx.createLinearGradient(0, 460, 0, 640);
  bg.addColorStop(0, light ? '#e4dfcf' : '#342625');
  bg.addColorStop(1, light ? '#f7f3ea' : '#0e1015');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 960, 640);
  ctx.font = '22px sans-serif';
  const boxes = [];
  function line(text, x, y, color) {
    ctx.fillStyle = color || (light ? '#241813' : '#ffffff');
    ctx.fillText(text, x, y);
    boxes.push({ text, x: (x - 3) / 960, y: (y - 23) / 640,
      width: (Math.ceil(ctx.measureText(text).width) + 6) / 960, height: 31 / 640 });
  }
  if (light) {
    line('ア', 34, 503, '#792311');
    line('ンナ', 60, 503, '#792311');
    boxes.push({ text: '几几', x: 0.92, y: 0.23, width: 0.07, height: 0.066, score: 0.53 });
  } else line('アンナ', 34, 503, '#ffda85');
  line('ご機嫌な鼻歌が聞こえてくる！', 34, 538);
  line('その先を追うと', 378, 538);
  line('猫が飛び跳ねながら歩いていた。', 48, 566);
  line('交換所', 822, 534);
  return { image: image.toDataURL(), boxes };
}

// The narrow game window can fit two lines, yet a single pixel of extra
// leading used to trigger a scrollbar that stole another 11px of width.
async function verifyStoryFit(win, run) {
  const image = await run(`(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1040;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#130e0c';
    ctx.fillRect(0, 0, 1080, 1040);
    ctx.font = '27px sans-serif';
    ctx.fillStyle = 'white';
    ctx.fillText('猫が飛び跳ねながら歩いていた。', 25, 779);
    ctx.fillText('その先を追うと', 25, 809);
    return canvas.toDataURL();
  })()`);
  const geometry = { width: 540, height: 520, game: { width: 960, height: 640 }, zoom: 1,
    frame: { x: 0, y: 80, width: 540, height: 360 } };
  const row = (y, w) => ({ x: 24 / 1080, y: y / 1040, width: w / 1080, height: 32 / 1040 });
  const body = { ...row(753, 524), height: 62 / 1040, role: 'dialogue', regions: [row(753, 524), row(783, 280)] };
  const text = '但考虑到她以往的种种经历，怀疑她也是没有办法的事。';
  const measure = () => run(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
    const el = document.querySelector('[data-role=dialogue]');
    const rect = node => {
      const b = node.getBoundingClientRect();
      return [b.x, b.y, b.width, b.height].map(n => Math.round(n * 2) / 2);
    };
    const style = getComputedStyle(el);
    resolve({ words: el.textContent, text: rect(el), patch: rect(document.querySelector('#translation-lines > img')),
      font: parseFloat(style.fontSize), overflow: style.overflow, dx: el.scrollWidth - el.clientWidth,
      dy: el.scrollHeight - el.clientHeight });
  })))`);
  function check(result, words) {
    assert.equal(result.words, words);
    assert.ok(result.dx <= 0 && result.dy <= 0 && result.font > 0, JSON.stringify(result));
    assert.ok(!['auto', 'scroll'].includes(result.overflow));
    assert.deepEqual(result.text.slice(0, 2), result.patch.slice(0, 2));
  }
  let original;
  for (const [words, blocked] of [[text, false], [text.repeat(2).slice(0, 41), false], [text.repeat(3), true]]) {
    win.setContentSize(540, 520);
    const lines = [{ ...body, text: words }];
    if (blocked) {
      lines.push({ ...row(753, 100), x: body.x + body.width, text: '交換所' },
        { ...row(815, 100), y: body.y + body.height, text: '神殿' });
    }
    win.webContents.send('native-overlay:state', { kind: 'game-translation', image, lines, geometry, aspect: 540 / 520, language: 'zh' });
    await run(`new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('missing story text')), 4000);
      function check() {
        if (!document.querySelector('[data-role=dialogue]')) return requestAnimationFrame(check);
        clearTimeout(timeout);
        resolve(true);
      }
      check();
    })`);
    const result = await measure();
    check(result, words);
    assert.deepEqual(result.patch, [12, 376.5, 262, 31]);
    if (!original) {
      original = result;
      assert.deepEqual(result.text, result.patch);
      assert.ok(result.font >= 13, JSON.stringify(result));
    } else if (blocked) {
      assert.deepEqual(result.text, result.patch);
      assert.ok(result.font < original.font);
    } else {
      assert.ok(result.text[2] <= 262 + original.font + 0.25 && result.text[3] <= 31 + 15);
      assert.ok(result.text[2] > 262 || result.text[3] > 31);
      assert.equal(result.font, original.font);
    }
    for (const width of [675, 960, 540]) {
      win.setContentSize(width, Math.round(width * 520 / 540));
      check(await measure(), words);
    }
    win.webContents.send('native-overlay:state', null);
    await run('new Promise(resolve => requestAnimationFrame(() => resolve(true)))');
  }
  // An image provider returns plain boxes. Their collision adjustment must
  // not move the source patches away from the ink.
  const labels = [{ ...row(753, 524), text: '交换所' }, { ...row(783, 280), text: '神殿' }];
  win.webContents.send('native-overlay:state', { kind: 'game-translation', image, lines: labels,
    geometry, aspect: 540 / 520, language: 'zh' });
  await run(`new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('missing menu patches')), 4000);
    function check() {
      if (document.querySelectorAll('#translation-lines > img').length !== 2) return requestAnimationFrame(check);
      clearTimeout(timeout);
      resolve(true);
    }
    check();
  })`);
  const positions = await run(`['img', 'div'].map(tag => Array.from(document.querySelectorAll('#translation-lines > ' + tag),
    el => el.getBoundingClientRect().top).sort((a, b) => a - b))`);
  assert.deepEqual(positions, [[376.5, 391.5], [376.5, 392.5]]);
}

async function verify() {
  const win = new BrowserWindow({
    show: false, width: 960, height: 640, useContentSize: true,
    webPreferences: { offscreen: true, backgroundThrottling: false, preload: path.join(root, 'resources/native-overlay-preload.js') },
  });
  const web = win.webContents;
  const run = code => web.executeJavaScript(code);
  async function capture(width) {
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    let frame = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('offscreen paint timed out')), 4000);
      function onPaint(_, dirty, image) {
        if (!image.isEmpty() && image.getSize().width !== width) {
          web.invalidate();
          return;
        }
        web.removeListener('paint', onPaint);
        clearTimeout(timeout);
        resolve(image);
      }
      web.on('paint', onPaint);
      web.invalidate();
    });
    // Software offscreen paint can arrive before Chromium has committed its
    // new surface. Read back on the next frame, outside the paint callback.
    if (frame.isEmpty()) {
      await run('new Promise(resolve => requestAnimationFrame(() => resolve(true)))');
      frame = await web.capturePage(undefined, { stayHidden: true });
    }
    const size = frame.getSize().width;
    assert.equal(size, width);
    const shot = frame.crop({ x: 0, y: Math.round(size * 0.47), width: size, height: Math.round(size * 0.19) });
    assert.ok(!shot.isEmpty());
    return shot;
  }
  await web.loadFile(path.join(root, 'ui/native-overlay.html'));
  for (const light of [false, true]) {
    const { image, boxes } = await run(`(${fixture})(${light})`);
    const lines = groupOcrDialogue(boxes);
    assert.deepEqual(lines.map(l => l.role), [undefined, 'speaker', 'dialogue']);
    assert.equal(lines[1].text, 'アンナ');
    assert.equal(lines[1].regions.length, light ? 2 : 1);
    assert.equal(lines[2].regions.length, 3);
    lines[0].text = '交换所';
    lines[1].text = '安娜';
    lines[2].text = light ? '循着轻快的哼唱声走去，只见一只猫正蹦蹦跳跳地往前走。' :
      'Following the sound of cheerful humming, I saw a cat skipping down the path.';
    const game = { width: 960, height: 640 };
    const geometry = { ...game, game, zoom: 1, frame: { x: 0, y: 0, ...game } };
    web.send('native-overlay:state', { kind: 'game-translation', image, lines, geometry, aspect: 1.5, language: light ? 'zh' : 'en' });
    await run(`new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('dialogue did not paint')), 4000);
      function check() {
        if (document.querySelectorAll('#translation-lines > img').length !== 3) return requestAnimationFrame(check);
        clearTimeout(timeout);
        document.fonts.ready.then(() => resolve(true));
      }
      check();
    })`);
    let initialSize;
    for (const width of [960, 672, 1296]) {
      win.setContentSize(width, width / 1.5);
      const shot = await capture(width);
      const stats = await run(`Array.from(document.querySelectorAll('#translation-lines > div'), el => {
        const rect = el.getBoundingClientRect(), style = getComputedStyle(el);
        return { x: rect.x / innerWidth, y: rect.y / innerHeight, color: style.color, bg: style.backgroundColor,
          size: parseFloat(style.fontSize), overflow: el.scrollHeight - el.clientHeight, text: el.textContent };
      })`);
      if (output) fs.writeFileSync(path.join(output, (light ? 'light-' : 'dark-') + width + '.png'), shot.toPNG());
      for (const [i, item] of stats.entries()) {
        assert.equal(item.text, lines[i].text);
        assert.ok(Math.abs(item.x - lines[i].x) < 0.001 && Math.abs(item.y - lines[i].y) < 0.001);
        assert.ok(item.overflow <= 1, JSON.stringify(stats));
        assert.equal(item.bg, 'rgba(0, 0, 0, 0)');
        assert.ok(item.size > width * 0.01 && item.size < width * 0.03);
      }
      initialSize ??= stats[2].size;
      assert.ok(Math.abs(stats[2].size - initialSize * width / 960) < 0.1);
      assert.equal(stats[2].color, light ? 'rgb(36, 24, 19)' : 'rgb(255, 255, 255)');
      // A composited layer can disappear on resize while DOM bounds stay
      // correct. Hide translated glyphs and check for original ink on screen.
      await run("document.querySelectorAll('#translation-lines > div').forEach(el => el.style.visibility = 'hidden')");
      const clean = await capture(width);
      const pixels = clean.toBitmap();
      const translated = shot.toBitmap();
      const { width: w, height: h } = clean.getSize();
      assert.equal(pixels.length, w * h * 4);
      let translatedPixels = 0;
      for (let y = 0; y < h; y++) {
        const background = pixels[y * w * 4 + 1];
        for (let x = 0; x < w; x++) {
          const index = (y * w + x) * 4 + 1;
          if (Math.abs(translated[index] - background) >= 45) translatedPixels++;
          assert.ok(Math.abs(pixels[index] - background) < 45, [width, x, y].join(','));
        }
      }
      assert.ok(translatedPixels > w, 'missing translated glyphs at ' + w);
      await run("document.querySelectorAll('#translation-lines > div').forEach(el => el.style.visibility = '')");
    }
    for (const [w, h, x, y, width, height] of [[1000, 500, 125, 0, 750, 500], [600, 580, 0, 90, 600, 400]]) {
      win.setContentSize(w, h);
      await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
      const result = await run(`(() => {
        const frame = document.querySelector('#translation-frame').getBoundingClientRect();
        const dialogue = document.querySelector('[data-role=dialogue]');
        const text = dialogue.getBoundingClientRect();
        return { frame: [frame.x, frame.y, frame.width, frame.height], x: text.x, y: text.y,
          size: parseFloat(getComputedStyle(dialogue).fontSize), overflow: dialogue.scrollHeight - dialogue.clientHeight };
      })()`);
      assert.deepEqual(result.frame, [x, y, width, height]);
      assert.ok(Math.abs(result.x - x - lines[2].x * width) < 1 && Math.abs(result.y - y - lines[2].y * height) < 1);
      assert.ok(Math.abs(result.size - initialSize * width / 960) < 0.1);
      assert.ok(result.overflow <= 1);
    }
    web.send('native-overlay:state', null);
    await run('new Promise(resolve => requestAnimationFrame(() => resolve(true)))');
    assert.ok(await run("!document.querySelector('#translation-lines > *') && !document.querySelector('#translation-image').hasAttribute('src')"));
    assert.equal(await run("document.querySelector('#translation-frame').style.width"), '');
  }
  await verifyStoryFit(win, run);
  win.destroy();
}

app.whenReady().then(verify).then(() => app.exit(0), err => {
  console.error(err);
  app.exit(1);
});

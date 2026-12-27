// Run with electron test/electron-translation.cjs. Only --visible opens a desktop window.
// Add --ocr after npm run ocr:build to exercise the real worker against the local fixture.
const { app, BrowserWindow, session, webContents } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const root = path.join(__dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-aigis-translation-'));
const source = path.join(scratch, 'application');
const visible = process.argv.includes('--visible');
const localR = process.argv.includes('--aigis-r');
const output = process.env.MT_AIGIS_TEST_OUTPUT || scratch;
const mac = process.platform === 'darwin';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await wait(40);
  }
  throw new Error('Timed out: ' + label);
}
fs.mkdirSync(output, { recursive: true });
fs.mkdirSync(source);
if (localR) {
  fs.mkdirSync(path.join(source, '.user-data'));
  fs.writeFileSync(path.join(source, '.user-data', 'aigis-r'), '');
}
for (const file of ['main.js', 'preload.js', 'lib', 'resources', 'ui']) {
  fs.cpSync(path.join(root, file), path.join(source, file), { recursive: true });
}
fs.symlinkSync(path.join(root, 'node_modules'), path.join(source, 'node_modules'),
  process.platform === 'win32' ? 'junction' : 'dir');
app.setPath('appData', scratch);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.commandLine.appendSwitch('preview-update-progress');
if (!visible) {
  BrowserWindow.prototype.show = function () {};
  BrowserWindow.prototype.focus = function () {};
}
if (mac) {
  if (!visible) app.setActivationPolicy('prohibited');
  app.commandLine.appendSwitch('use-mock-keychain');
  fs.writeFileSync(path.join(scratch, 'security'), '#!/bin/sh\necho ' + Buffer.alloc(32, 4).toString('base64') + '\n', { mode: 0o700 });
  process.env.PATH = scratch + path.delimiter + process.env.PATH;
}

const key = 'placeholder-test-secret';
const requests = [];
let probes = 0, confirmations = 0, images = 0;
let screenshotGate = Promise.withResolvers();
const detailGate = Promise.withResolvers();
const finishGate = Promise.withResolvers();
require('electron').dialog.showMessageBox = async (_, options) => {
  assert.equal(options.message, '测试回向您的API发送一次请求, 可能会产生Token消耗, 请知悉!');
  return { response: confirmations++ === 0 ? 0 : 1 };
};
const server = http.createServer(async (request, response) => {
  let data = '';
  for await (const chunk of request) data += chunk;
  assert.equal(request.url, '/v1/chat/completions');
  assert.equal(request.headers.authorization, 'Bearer ' + key);
  assert.equal(request.headers.cookie, undefined);
  assert.doesNotMatch(data, /placeholder-test-secret/);
  const { messages, stream } = JSON.parse(data);
  if (messages.length === 1) {
    probes++;
    assert.deepEqual(messages, [{ role: 'user', content: '请只回复：API接入成功!' }]);
    response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'API接入成功!' } }] }));
    return;
  }
  if (stream) {
    assert.equal(messages[1].content, '更新内容');
    requests.push([messages[1].content]);
    response.setHeader('Content-Type', 'text/event-stream');
    const part = (content, finish_reason = null) => 'data: ' + JSON.stringify({
      choices: [{ delta: { content }, finish_reason }],
    }) + '\n\n';
    await detailGate.promise;
    response.write(part('更新内容已'));
    await finishGate.promise;
    return response.end(part('翻译', 'stop') + 'data: [DONE]\n\n');
  }
  const screenshot = Array.isArray(messages[1].content);
  let rows;
  if (screenshot) {
    images++;
    await screenshotGate.promise;
    const image = messages[1].content.find(part => part.type === 'image_url')?.image_url?.url;
    assert.match(image || '', /^data:image\/png;base64,/);
    const png = Buffer.from(image.slice('data:image/png;base64,'.length), 'base64');
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    rows = [{ id: 0, text: 'おかえりなさい' }];
  } else {
    assert.doesNotMatch(data, /image_url|base64|data:image/);
    rows = JSON.parse(messages[1].content);
    for (const row of rows) assert.deepEqual(Object.keys(row).sort(), ['id', 'text']);
  }
  requests.push(rows.map(row => row.text));

  const result = rows.map(({ id, text }) => ({ id,
    text: text === 'お知らせ' ? '公告' : text === '更新内容' ? '更新内容已翻译' : '欢迎回来',
    ...(screenshot ? { x: 0.2, y: 0.6, width: 0.6, height: 0.2 } : {}),
  }));
  response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result.reverse()) } }] }));
});
const gameUrl = localR ? 'https://play.games.dmm.co.jp/game/aigis' : 'https://play.games.dmm.com/game/aigisc';
const frameUrl = 'https://drc1bk94f7rq8.cloudfront.net/00/html/aigis_all.html';
const canvas = `<meta charset="utf-8"><style>body{margin:0}canvas{width:960px;height:640px}</style><canvas id="canvas" width="1920" height="1280"></canvas>
<script>
const canvas = document.querySelector('canvas'), ctx = canvas.getContext('2d');
window.Module={canvas,calledRun:true};
ctx.fillStyle='#20324c';ctx.fillRect(0,0,1920,1280);
ctx.fillStyle='#fff';ctx.font='88px sans-serif';ctx.fillText('おかえりなさい',320,850);
window.ticks=0;function step(){ticks++;requestAnimationFrame(step)}step();
</script>`;
let gameLoads = 0;
app.whenReady().then(() => {
  for (const name of ['mt-aigis-temporary', 'persist:mt-aigis-view']) {
    session.fromPartition(name).protocol.handle('https', request => {
      const url = new URL(request.url);
      let html = '';
      if (request.url === gameUrl) {
        if (!request.headers.get('range')) gameLoads++;
        html = '<iframe id="game_frame" width=960 height=640 src="' + frameUrl + '"></iframe>';
      } else if (request.url === frameUrl) html = canvas;
      else if (url.hostname === 'aigis1000.jp') {
        html = url.pathname.includes('list')
          ? '<li><a href="/notification/detail/id/1"><h2 class="text-title">お知らせ</h2><span class="created">2026-12-15</span></a></li>'
          : '<h2 class="title-2">お知らせ</h2><div class="body">更新内容</div></div><div class="to-list">';
      } else if (url.hostname === 'accounts.dmm.com') html = '<input type="password">';
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    });
  }
});
require(path.join(source, 'main.js'));

async function verify() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1/chat/completions';
  const win = await until(() => BrowserWindow.getAllWindows()[0], 'window');
  const ui = code => win.webContents.executeJavaScript(code);
  const click = selector => ui(`document.querySelector(${JSON.stringify(selector)}).click()`);
  function press(contents, x, y, drift = 0) {
    for (const type of ['mouseDown', 'mouseUp']) {
      contents.sendInputEvent({ type, x: type === 'mouseUp' ? x + drift : x, y, button: 'left', clickCount: 1 });
    }
  }
  const config = () => ui("mtAigis.invoke('config:get').then(c => c.translation)");
  const overlay = () => webContents.getAllWebContents().find(w => w.getURL().endsWith('/native-overlay.html'));
  const modal = async code => (await until(() => {
    const contents = overlay();
    return contents && !contents.isLoading() && contents;
  }, 'overlay ready')).executeJavaScript(code);
  const button = '#btn-translate-screen';
  const pressed = () => ui("document.querySelector('#btn-translate-screen').ariaPressed === 'true'");
  const opened = () => modal("document.querySelector('#translation-image').naturalWidth > 0");
  async function toggleMode(enabled) {
    await click('.tab[data-page=settings]');
    await click('#translation-continuous');
    await click('#translation-save');
    await until(async () => (await config()).continuous === enabled, 'save continuous mode');
    await click('.tab[data-page=game]');
  }
  const picture = async (name, contents) => {
    await wait(220);
    if (visible && mac && process.env.MT_AIGIS_TEST_OUTPUT) {
      const id = win.getMediaSourceId().split(':')[1];
      assert.match(id, /^\d+$/);
      try {
        require('node:child_process').execFileSync('/usr/sbin/screencapture', [
          '-x', '-l' + id, path.join(output, name + '-window.png'),
        ]);
      } catch (error) {
        // Window capture can be unavailable when the desktop compositor is
        // switching surfaces. The contents capture below still validates the
        // rendered Electron surface and keeps the test deterministic.
        console.warn('window screenshot unavailable', name, error.status || error.code || 'error');
      }
    }
    let image;
    try {
      image = await until(async () => {
        try { return await contents.capturePage(undefined, { stayHidden: !visible }); }
        catch (error) {
          if (!error.message.includes('display surface not available')) throw error;
          contents.invalidate();
        }
      }, name + ' capture', 3000);
    } catch (error) {
      // A hidden or compositor-transitioning window can have no display
      // surface. Functional assertions below still exercise the same overlay
      // state, while a visible run will retain screenshots when available.
      if (error.message === 'Timed out: ' + name + ' capture' ||
          /UnknownVizError|display surface not available/i.test(error.message || '')) {
        console.warn('surface screenshot unavailable', name);
        return false;
      }
      throw error;
    }
    assert.ok(!image.isEmpty());
    fs.writeFileSync(path.join(output, name + '.png'), image.toPNG());
  };
  await until(() => win.webContents.getURL().startsWith('file:') && !win.webContents.isLoading(), 'app');
  if ((await ui("mtAigis.invoke('config:get').then(c => c.telemetry.consent)")) === null) {
    await until(() => ui("document.querySelector('#telemetry-consent-dialog').open"), 'consent');
    await click('#btn-telemetry-deny');
  }
  await until(() => ui("!document.querySelector('#telemetry-consent-dialog').open"), 'consent closed');
  await until(() => ui("!!document.querySelector('.game-news-title') && !document.querySelector('#translation-fields').disabled"), 'news');
  const game = await until(() => webContents.getAllWebContents().find(w => w.getURL() === gameUrl), 'game');
  const frame = await until(() => game.mainFrame.framesInSubtree.find(f => f.url === frameUrl), 'game frame');
  await until(() => frame.executeJavaScript('!!window.__MT_AIGIS_CLICKER__'), 'canvas');
  assert.equal(await ui("mtAigis.invoke('browser:state').then(s => s.homeUrl)"), gameUrl);
  assert.equal((await config()).autoNews, false);
  assert.equal((await config()).continuous, false);
  assert.equal((await config()).localOcr, true);
  await click('#btn-translate-screen');
  await until(() => ui("!!document.querySelector('#translation-screen-message').textContent"), 'missing config');
  await click('.tab[data-page=settings]');
  assert.ok(await ui("document.querySelector('#translation-local-ocr').checked"));
  await click('#translation-local-ocr');
  assert.equal((await config()).localOcr, true);
  await click('#translation-cancel');
  assert.ok(await ui("document.querySelector('#translation-local-ocr').checked"));
  for (const language of ['en', 'ja', 'zh-Hant', 'zh']) {
    await ui(`document.querySelector('#language-select').value='${language}';
      document.querySelector('#language-select').dispatchEvent(new Event('change'));`);
    const lang = language === 'zh' ? 'zh-CN' : language;
    await until(() => ui(`document.documentElement.lang === '${lang}'`), 'language ' + lang);
    assert.ok(await ui(`(() => {
      const control = document.querySelector('#translation-local-ocr');
      const ocr = control.getBoundingClientRect();
      const toggle = document.querySelector('#translation-continuous');
      const continuous = toggle.getBoundingClientRect();
      const news = document.querySelector('#translation-auto-news').getBoundingClientRect();
      const actions = document.querySelector('.game-actions');
      const boxes = [...actions.children].filter(el => el.offsetWidth).map(el => el.getBoundingClientRect());
      return control.checked && control.labels[0].textContent === 'OCR' &&
        boxes.every((box, i) => !i || box.left >= boxes[i - 1].right) &&
        boxes.at(-1).right <= actions.getBoundingClientRect().right &&
        !toggle.checked && toggle.labels[0].textContent.trim() && ocr.bottom < continuous.top &&
        continuous.right === news.right && continuous.width === news.width && continuous.bottom < news.top &&
        ocr.width > 0 && ocr.width === news.width && ocr.right === news.right && ocr.bottom < news.top;
    })()`));
  }
  await ui(`
    for(const [id,value] of Object.entries(${JSON.stringify({ endpoint, key, model: 'fixture' })})){
      const f=document.getElementById('translation-'+id);f.value=value;f.dispatchEvent(new Event('input',{bubbles:true}));
    }
    document.querySelector('#translation-auto-news').click();`);
  assert.equal(requests.length, 0);
  await click('#translation-test');
  await until(() => ui("!document.querySelector('#translation-fields').disabled"), 'cancel test');
  assert.equal(confirmations, 1);
  assert.equal(probes, 0);
  await click('#translation-test');
  await until(() => ui("document.querySelector('#translation-message').textContent === 'API接入成功!'"), 'test result');
  assert.equal(probes, 1);
  assert.equal((await config()).autoNews, false);
  await click('#translation-save');
  await until(async () => (await config()).autoNews, 'saved translation settings');
  assert.deepEqual(await config(), { endpoint, hasKey: true, model: 'fixture', autoNews: true, localOcr: true, continuous: false });
  assert.equal(await ui("document.querySelector('#translation-key').value"), '');
  await until(() => ui("document.querySelector('.game-news-title').textContent === '公告'"), 'translated title');
  await ui("document.querySelector('#translation-settings').scrollIntoView({block:'center',behavior:'instant'})");
  await picture('settings', win.webContents);
  assert.deepEqual(requests, [['お知らせ']]);
  await click('.tab[data-page=game]');
  await click('.game-news-row');
  await until(() => modal("document.querySelector('#native-overlay-body').textContent === '更新内容' && document.querySelector('#news-loading').offsetWidth > 0"), 'loading');
  assert.ok(await modal("document.querySelector('#native-overlay-body').getBoundingClientRect().right < document.querySelector('#news-translation').getBoundingClientRect().left"));
  detailGate.resolve();
  await until(() => modal("document.querySelector('#news-translated-body').textContent === '更新内容已' && document.querySelector('#news-loading').hidden"), 'partial notice');
  finishGate.resolve();
  await until(() => modal("document.querySelector('#news-translated-body').textContent === '更新内容已翻译'"), 'opened detail');
  assert.ok(await modal("document.querySelector('#native-overlay-body').textContent === '更新内容' && document.querySelector('#news-loading').hidden"));
  await picture('news', overlay());
  assert.deepEqual(requests, [['お知らせ'], ['更新内容']]);
  await modal("document.querySelector('#native-overlay-close').click()");
  await until(() => modal("!document.querySelector('dialog').open"), 'close translated notice');
  await click('.game-news-row');
  await until(() => modal("document.querySelector('dialog').open && document.querySelector('#news-translated-body').textContent === '更新内容已翻译'"), 'cached notice');
  assert.deepEqual(requests, [['お知らせ'], ['更新内容']]);
  await modal("document.querySelector('#native-overlay-close').click()");
  await click('.tab[data-page=settings]');
  await click('#translation-auto-news');
  await click('#translation-save');
  await until(async () => !(await config()).autoNews, 'auto off');
  await click('.tab[data-page=game]');
  assert.equal(await ui("document.querySelector('.game-news-title').textContent"), 'お知らせ');
  await click('.game-news-row');
  await until(() => modal("document.querySelector('dialog').open && document.querySelector('#native-overlay-body').textContent === '更新内容' && document.querySelector('#news-translation').hidden"), 'original');
  await modal("document.querySelector('#native-overlay-close').click()");
  assert.equal(requests.length, 2);
  await wait(250);
  // Late DMM campaigns must not leak into the margins of a game capture.
  assert.deepEqual(await game.executeJavaScript(`(() => {
    const frame = document.getElementById('game_frame');
    const before = frame.getBoundingClientRect();
    const wrapper = document.createElement('div');
    wrapper.innerHTML = '<ul class="_widgetContainer_abc_1"><li><button></button></li></ul>' +
      '<ul class="_widgetContainer_other_2"><li>Menu</li></ul>';
    document.body.append(wrapper);
    const [campaign, menu] = wrapper.children;
    campaign.querySelector('button').setAttribute('data-gtm-creative-id', 'fixture');
    const after = frame.getBoundingClientRect();
    const result = {
      campaignHidden: getComputedStyle(campaign).display === 'none',
      menuVisible: menu.getClientRects().length > 0,
      frameStable: before.width > 0 && ['x', 'y', 'width', 'height'].every(k => before[k] === after[k]),
    };
    wrapper.remove();
    return result;
  })()`), { campaignHidden: true, menuVisible: true, frameStable: true });
  await picture('game', game);
  // The isolated copy initially has no OCR binary. A failure must never upload the image.
  await click('#btn-translate-screen');
  await until(() => ui("!document.querySelector('#btn-translate-screen').disabled"), 'failed local OCR');
  assert.ok(await ui("document.querySelector('#translation-screen-message').textContent"));
  assert.equal(images, 0);
  assert.equal(requests.length, 2);
  if (process.argv.includes('--ocr')) {
    fs.mkdirSync(path.join(source, 'build'));
    fs.symlinkSync(path.join(root, 'build', 'ocr'), path.join(source, 'build', 'ocr'),
      process.platform === 'win32' ? 'junction' : 'dir');
    await click('#btn-translate-screen');
    await until(() => ui("!document.querySelector('#btn-translate-screen').disabled"), 'local OCR', 20000);
    assert.equal(images, 0);
    assert.deepEqual(requests.slice(2), [['おかえりなさい']]);
    await until(() => modal("document.querySelector('#translation-lines').textContent === '欢迎回来'"), 'local overlay');
    await modal("document.querySelector('#translation-lines > div').click()");
    await until(() => modal("!document.querySelector('dialog').open"), 'close local overlay');
    await toggleMode(true);
    await click(button);
    await until(opened, 'continuous local OCR', 20000);
    assert.equal(await pressed(), true);
    const { width, height } = win.contentView.children.find(v => v.webContents === game).getBounds();
    await frame.executeJavaScript("window.localClicks = 0; document.addEventListener('click', () => localClicks++); void 0");
    press(overlay(), Math.floor(width / 2), Math.floor(height / 2));
    await until(() => frame.executeJavaScript('localClicks === 1'), 'OCR click on canvas');
    await until(async () => !(await opened()), 'dismiss local screenshot');
    await until(opened, 'cached local OCR result');
    assert.equal(images, 0);
    assert.deepEqual(requests.slice(2), [['おかえりなさい'], ['おかえりなさい']]);
    await toggleMode(false);
    await until(async () => !(await opened()) && !(await pressed()), 'disable from preferences');
  }
  const imageIndex = requests.length;
  await click('.tab[data-page=settings]');
  await click('#translation-local-ocr');
  await click('#translation-save');
  await until(async () => (await config()).localOcr === false, 'saved full-image mode');
  await click('.tab[data-page=game]');
  const ticks = await frame.executeJavaScript('ticks');
  const start = Date.now();
  await click('#btn-translate-screen');
  assert.ok(await ui(`(() => {
    const button = document.querySelector('#btn-translate-screen');
    const style = getComputedStyle(button);
    return button.ariaBusy === 'true' && !button.querySelector('svg').getClientRects().length &&
      style.borderWidth === '1px' && style.borderColor !== 'rgba(0, 0, 0, 0)' &&
      style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
      (matchMedia('(prefers-reduced-motion: reduce)').matches ||
       getComputedStyle(button, '::after').animationName === 'reload-turn');
  })()`));
  screenshotGate.resolve();
  await until(() => ui("!document.querySelector('#btn-translate-screen').disabled"), 'screen response', 35000);
  const status = await ui("document.querySelector('#translation-screen-message').textContent");
  assert.equal(status, '');
  await until(() => modal("document.querySelector('#translation-image').naturalWidth > 0"), 'overlay image');
  assert.equal(images, 1);
  assert.equal(requests.length, imageIndex + 1);
  assert.equal(probes, 1);
  assert.ok(requests[imageIndex].some(text => text.includes('おかえりなさい')), JSON.stringify(requests[imageIndex]));
  assert.ok(await modal("document.querySelector('#translation-lines').textContent.includes('欢迎回来')"));
  const elapsed = Date.now() - start;
  await picture('overlay', overlay());
  const firstImage = await modal("document.querySelector('#translation-image').src");
  // A canvas game can poll the held button on each frame, missing a DOM
  // click completely when press and release arrive in the same frame.
  await frame.executeJavaScript(`
    window.gameClicks = [];
    document.addEventListener('click', event => gameClicks.push([event.clientX, event.clientY, event.isTrusted]));
    canvas.dataset.page = '0';
    let held = false;
    canvas.addEventListener('mousedown', event => {
      if (!event.isTrusted || event.button !== 0) return;
      held = true;
      requestAnimationFrame(() => {
        if (held) canvas.dataset.page = String(Number(canvas.dataset.page) + 1);
      });
    });
    document.addEventListener('mouseup', () => { held = false; });
  `);
  await modal("document.querySelector('#translation-lines > div').click()");
  await until(() => modal("!document.querySelector('#translation-image').hasAttribute('src')"), 'close before reuse');
  assert.deepEqual(await frame.executeJavaScript('gameClicks'), []);
  await click('#btn-translate-screen');
  await until(() => modal("document.querySelector('#translation-image').naturalWidth > 0"), 'cached screenshot');
  assert.ok(await modal("document.querySelector('#translation-image').src") === firstImage);
  assert.ok(await modal("document.querySelector('#translation-lines').textContent.includes('欢迎回来')"));
  assert.equal(requests.length, imageIndex + 1);
  const view = win.contentView.children.find(v => v.webContents === game);
  const layer = win.contentView.children.find(v => v.webContents === overlay());
  assert.deepEqual(layer.getBounds(), view.getBounds());
  const target = await game.executeJavaScript(`(() => {
    const rect = document.querySelector('#game_frame').getBoundingClientRect();
    return [(rect.left + rect.width * 0.25) / innerWidth, (rect.top + rect.height * 0.7) / innerHeight];
  })()`);
  win.setContentSize(1032, 640);
  await wait(400);
  assert.deepEqual(layer.getBounds(), view.getBounds());
  await picture('resized', overlay());
  if (visible) {
    win.minimize();
    await until(() => win.isMinimized(), 'minimized');
    await wait(480);
    win.restore();
    await until(() => win.isVisible() && !win.isMinimized(), 'restored');
    await picture('restored', overlay());
    assert.deepEqual(layer.getBounds(), view.getBounds());
    assert.ok(await modal("document.querySelector('dialog').open"));
  }
  assert.ok(await modal("!document.querySelector('#native-overlay-close').getClientRects().length"));
  const [x, y] = await modal(`(() => {
    const rect = document.querySelector('#translation-image').getBoundingClientRect();
    return [Math.round(rect.left + rect.width * ${target[0]}), Math.round(rect.top + rect.height * ${target[1]})];
  })()`);
  // Exercise the foreground case too, with no preexisting debugger connection.
  if (game.debugger.isAttached()) game.debugger.detach();
  press(overlay(), x, y, 8);
  await until(() => modal("!document.querySelector('#translation-image').hasAttribute('src')"), 'release image');
  await until(() => frame.executeJavaScript('gameClicks.length'), 'forwarded click after resize');
  const clicks = await frame.executeJavaScript('gameClicks');
  assert.equal(clicks.length, 1);
  assert.equal(await frame.executeJavaScript('canvas.dataset.page'), '1');
  assert.ok(clicks[0][2] && Math.abs(clicks[0][0] - 240) <= 2 && Math.abs(clicks[0][1] - 448) <= 2, JSON.stringify(clicks));
  await wait(400);
  assert.equal(await modal("document.querySelector('dialog').open"), false);
  assert.equal(images, 1);
  assert.ok(await ui("document.querySelector('#btn-translate-screen svg').getClientRects().length > 0"));
  assert.ok(await frame.executeJavaScript('ticks') > ticks);
  assert.equal(gameLoads, 1);
  assert.equal(requests.length, imageIndex + 1);

  const count = () => frame.executeJavaScript('gameClicks.length');
  await toggleMode(true);
  assert.equal(await pressed(), false);
  assert.equal(images, 1);
  await click(button);
  await until(opened, 'immediate translation');
  assert.equal(await pressed(), true);
  assert.equal(images, 2);
  await picture('continuous', win.webContents);
  let captures = 0;
  const capture = game.capturePage.bind(game);
  game.capturePage = (...args) => { captures++; return capture(...args); };
  await wait(400);
  assert.equal(captures, 0);
  // Forward the first click through a translated label. Two more clicks on
  // the live cross-origin canvas must not be dropped or cause extra captures.
  press(overlay(), 300, 360, 10);
  await until(async () => (await count()) === 2, 'continuous click');
  assert.equal(await frame.executeJavaScript('canvas.dataset.page'), '2');
  if (!game.debugger.isAttached()) game.debugger.attach('1.3');
  async function gameClick() {
    for (const [type, buttons] of [['mousePressed', 1], ['mouseReleased', 0]]) {
      await game.debugger.sendCommand('Input.dispatchMouseEvent', { type, x: 300, y: 360, button: 'left', buttons, clickCount: 1 });
    }
  }
  await gameClick();
  await gameClick();
  await until(async () => (await count()) === 4, 'rapid canvas clicks');
  assert.equal(captures, 0);
  await until(opened, 'cached translation after rapid clicks');
  assert.equal(captures, 1);
  assert.equal(images, 2);
  press(overlay(), 300, 360);
  await until(async () => (await count()) === 5, 'click before minimize');
  win.emit('minimize');
  await wait(400);
  win.emit('restore');
  await wait(350);
  assert.equal(captures, 1);
  assert.equal(await opened(), false);
  assert.equal(await pressed(), true);
  await frame.executeJavaScript("ctx.fillStyle = '#4a3322'; ctx.fillRect(0, 0, 200, 200)");
  await gameClick();
  await until(opened, 'translation resumed by next click');
  assert.equal(images, 3);
  assert.equal(captures, 2);
  await click(button);
  await until(async () => !(await pressed()) && !(await opened()), 'stop clears overlay');
  await gameClick();
  await wait(400);
  assert.equal(await count(), 7);
  assert.equal(captures, 2);
  // Hold the provider response so the real button has to cancel an in-flight request.
  await frame.executeJavaScript("ctx.fillStyle = '#331122'; ctx.fillRect(0, 0, 200, 200)");
  await wait(100);
  screenshotGate = Promise.withResolvers();
  await click(button);
  await until(() => images === 4, 'request in flight');
  assert.ok(await ui("document.querySelector('#btn-translate-screen:enabled[aria-pressed=true][aria-busy=true]') !== null"));
  await click(button);
  await until(async () => !(await pressed()), 'stop during request');
  screenshotGate.resolve();
  await wait(400);
  assert.equal(await opened(), false);
  assert.equal(captures, 3);
  assert.equal(requests.length, imageIndex + 4);
  game.capturePage = capture;
  await toggleMode(false);

  // Hold a response across several story advances without navigating the iframe.
  for (const continuous of [false, true]) {
    if (continuous) await toggleMode(true);
    const startClicks = await count();
    const before = images;
    screenshotGate = Promise.withResolvers();
    await click(button);
    await until(() => images === before + 1, 'delayed story request');
    for (let i = 0; i < 5; i++) await gameClick();
    await until(async () => (await count()) === startClicks + 5, 'skip while waiting');
    await until(() => ui("document.querySelector('#btn-translate-screen').ariaBusy !== 'true'"), 'obsolete request cancelled');
    await frame.executeJavaScript("ctx.fillStyle = '#584232'; ctx.fillRect(0, 0, 200, 200)");
    screenshotGate.resolve();
    await wait(80);
    assert.equal(await opened(), false);
    assert.equal(images, before + 1);
    assert.equal(await ui("document.querySelector('#translation-screen-message').textContent"), '');
    if (!continuous) {
      await wait(350);
      assert.equal(await opened(), false);
      assert.equal(images, before + 1);
    }
  }
  await until(opened, 'translation of final story page');
  assert.equal(images, 7);
  // Start the next click inside the 50 ms press forwarded by the overlay.
  const down = Promise.withResolvers();
  function onDown(_, mouse) {
    if (mouse.type === 'mouseDown') down.resolve();
  }
  game.on('before-mouse-event', onDown);
  press(overlay(), 265, 360);
  await down.promise;
  game.removeListener('before-mouse-event', onDown);
  for (let i = 0; i < 3; i++) {
    await gameClick();
    await wait(25);
  }
  await until(opened, 'reopen after overlapping clicks');
  assert.equal(await count(), 21);
  const burst = await frame.executeJavaScript('gameClicks.slice(-4)');
  assert.ok(burst.every((p, i) => p[2] && Math.abs(p[0] - (i ? 300 : 265) * 960 / view.getBounds().width) <= 2),
    JSON.stringify(burst));
  assert.equal(images, 7);
  await click(button);
  await until(async () => !(await pressed()) && !(await opened()), 'end story');
  await toggleMode(false);

  // Resize once during capture and again during inference. Only the local
  // capture should repeat. The remote request must be reused at the new size.
  const held = Promise.withResolvers(), release = Promise.withResolvers();
  screenshotGate = Promise.withResolvers();
  let shots = 0;
  game.capturePage = async (...args) => {
    const image = await capture(...args);
    if (++shots === 1) {
      held.resolve();
      await release.promise;
    }
    return image;
  };
  await click(button);
  await held.promise;
  win.setContentSize(1080, 680);
  await wait(240);
  release.resolve();
  await until(() => images === 8, 'request after resize');
  assert.equal(shots, 2);
  const sourceSize = view.getBounds();
  win.setContentSize(1580, 960);
  await wait(240);
  screenshotGate.resolve();
  await until(opened, 'resize while waiting for translation');
  assert.deepEqual(layer.getBounds(), view.getBounds());
  const size = view.getBounds();
  assert.notEqual(size.width, sourceSize.width);
  const rect = await modal("document.querySelector('#translation-frame').getBoundingClientRect().toJSON()");
  const scale = Math.min(size.width / 960, size.height / 640) /
    Math.min(sourceSize.width / 960, sourceSize.height / 640);
  assert.ok(Math.abs(rect.width - sourceSize.width * scale) < 1, JSON.stringify({ rect, size, sourceSize }));
  assert.ok(Math.abs(rect.height - sourceSize.height * scale) < 1);
  assert.equal(shots, 2);
  game.capturePage = capture;
  await modal("document.querySelector('#translation-lines > div').click()");
  await until(async () => !(await opened()), 'close after resize');
  await game.loadURL('https://accounts.dmm.com/login');
  assert.equal(await game.executeJavaScript("!!document.querySelector('input[type=password]')"), true);
  assert.equal(requests.length, imageIndex + 8);
  assert.ok(await ui(`(() => {
    const button = document.querySelector('#btn-translate-screen');
    const icon = button.querySelector('svg').getBoundingClientRect();
    return button.nextElementSibling.matches('.volume-control') && button.offsetWidth === 40 &&
      button.offsetHeight === 40 && icon.width === 20 && icon.height === 20 &&
      !button.textContent.trim() && button.getBoundingClientRect().right <= button.nextElementSibling.getBoundingClientRect().left;
  })()`));
  await click('#btn-translate-screen');
  await until(() => modal("document.querySelector('#translation-image').naturalWidth > 0"), 'login translation');
  const imageAspect = await modal("document.querySelector('#translation-image').naturalWidth / document.querySelector('#translation-image').naturalHeight");
  assert.ok(Math.abs(imageAspect - view.getBounds().width / view.getBounds().height) < 0.01);
  assert.equal(requests.length, imageIndex + 9);
  assert.equal(images, 9);
  assert.deepEqual(layer.getBounds(), view.getBounds());
  assert.equal(probes, 1);
  overlay().sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  overlay().sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await until(() => modal("!document.querySelector('dialog').open"), 'escape dismissal');
  console.log(JSON.stringify({ platform: process.platform, arch: process.arch, visible, elapsed,
    requests: requests.length, gameLoads, output, scratch }));
}

const deadline = setTimeout(() => app.exit(2), 65000);
app.whenReady().then(verify).then(() => finish(0)).catch(error => { console.error(error); finish(1); });
function finish(code) {
  clearTimeout(deadline);
  server.close();
  server.closeAllConnections();
  app.exit(code);
}

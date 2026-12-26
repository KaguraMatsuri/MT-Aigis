(function () {
  'use strict';

  var api = window.mtAigisOverlay;
  var dialog = document.getElementById('native-overlay-dialog');
  var progress = document.getElementById('native-overlay-progress');
  var closeButton = document.getElementById('native-overlay-close');
  var openButton = document.getElementById('native-overlay-open');
  var currentUrl = '';
  var currentKind = '';
  if (!api || !dialog) return;

  function clearTranslation() {
    document.getElementById('translation-image').removeAttribute('src');
    document.getElementById('translation-lines').replaceChildren();
    dialog.setAttribute('aria-describedby', 'native-overlay-body');
  }

  function groupDialogueRows(lines, aspect) {
    // Providers can return rows out of order. Only reorder text inside a
    // paragraph, preserving the stacking order of unrelated labels.
    var rows = lines.slice().sort(function (a, b) { return a.y - b.y; });
    var merged = new Map();
    for (var i = 1; i < rows.length; i++) {
      var upper = rows[i - 1];
      var lower = rows[i];
      var height = Math.min(upper.height, lower.height);
      var step = lower.y - upper.y;
      // Require distinct baselines with overlapping boxes. Compare the
      // original neighbours, never the height of the entire paragraph.
      if (step < upper.height * 0.5 || step + Number.EPSILON >= upper.height ||
          Math.max(upper.height, lower.height) > height * 1.25 ||
          Math.abs(upper.x - lower.x) * aspect > height * 0.25) continue;
      // A wide leading row distinguishes dialogue from columns and menus.
      // The final row may be shorter, but not a button-sized label.
      if (upper.width < 0.5 || upper.width * aspect < upper.height * 8 ||
          lower.width * aspect < lower.height * 6 ||
          upper.text.includes('\n') || lower.text.includes('\n')) continue;
      var block = merged.get(upper) || upper;
      var left = Math.min(block.x, lower.x);
      merged.set(upper, null);
      merged.set(lower, {
        text: block.text + '\n' + lower.text,
        x: left, y: block.y,
        width: Math.max(block.x + block.width, lower.x + lower.width) - left,
        height: lower.y + lower.height - block.y,
      });
    }
    return lines.map(function (line) { return merged.has(line) ? merged.get(line) : line; }).filter(Boolean);
  }

  function renderTranslation(state) {
    if (!Number.isFinite(state.aspect) || state.aspect <= 0 || !Array.isArray(state.lines) ||
        typeof state.image !== 'string' || !state.image.startsWith('data:image/png;base64,')) return false;
    var lines = document.getElementById('translation-lines');
    var fragment = document.createDocumentFragment();
    var visible = state.lines.filter(function (line) {
      return line && typeof line.text === 'string' && line.text.trim() &&
        [line.x, line.y, line.width, line.height].every(Number.isFinite) &&
        line.x >= 0 && line.y >= 0 && line.x < 1 && line.y < 1 && line.width > 0 && line.height > 0;
    });
    visible = groupDialogueRows(visible, state.aspect);
    for (var line of visible) {
      var block = document.createElement('div');
      block.textContent = line.text;
      var width = Math.min(1 - line.x, line.width);
      var height = Math.min(1 - line.y, line.height);
      block.style.left = (line.x * 100) + '%';
      block.style.top = (line.y * 100) + '%';
      block.style.width = (width * 100) + '%';
      // Use spare space below a short label for wrapping, stopping before
      // the next row in its column or the lower edge of the image.
      var bottom = 1;
      for (var next of visible) {
        if (next.y > line.y && next.x < line.x + width && next.x + next.width > line.x) {
          bottom = Math.min(bottom, next.y);
        }
      }
      block.style.minHeight = (height * 100) + '%';
      block.style.maxHeight = (Math.max(height, bottom - line.y) * 100) + '%';
      // Size to the available area in image-relative units. Very long translations
      // can scroll within their box instead of covering neighbouring controls.
      var rows = line.text.split('\n').length;
      // Two Latin characters take roughly the width of one CJK character.
      var units = line.text.replace(/[\x20-\x7e]{2}/g, 'x').length;
      var size = Math.min(height / (rows * state.aspect), Math.sqrt(width * height / (units * state.aspect)));
      block.style.setProperty('--text-size', (size * 80) + 'cqw');
      fragment.appendChild(block);
    }
    if (!fragment.childElementCount) return false;
    document.getElementById('translation-frame').style.setProperty('--image-aspect', state.aspect);
    document.getElementById('translation-image').src = state.image;
    lines.replaceChildren(fragment);
    dialog.setAttribute('aria-describedby', 'translation-lines');
    return true;
  }

  function closeOverlay() {
    if (dialog.open) dialog.close();
    currentUrl = '';
    if (currentKind === 'game-translation') clearTranslation();
    if (currentKind === 'app-update') api.respondUpdate('later');
    else if (currentKind === 'clicker-consent') api.respondClicker('deny');
    else api.close();
    currentKind = '';
  }

  api.onState(function (state) {
    if (!state && currentKind === 'game-translation') {
      clearTranslation();
      if (dialog.open) dialog.close();
      currentKind = '';
      return;
    }
    if (!state || !['game-news', 'app-update', 'app-update-progress', 'clicker-consent', 'game-translation'].includes(state.kind)) return;
    var translation = state.kind === 'game-translation';
    if (currentKind === 'game-translation') clearTranslation();
    if (translation && !renderTranslation(state)) {
      api.close();
      return;
    }
    var focusClose = !dialog.open || currentKind !== state.kind;
    currentKind = state.kind;
    var updateProgress = currentKind === 'app-update-progress';
    dialog.dataset.kind = currentKind;
    document.documentElement.lang = state.language === 'zh' ? 'zh-CN' : state.language || 'en';
    document.querySelector('.update-dialog-mark').textContent = currentKind === 'app-update' || updateProgress ? '↑' : 'i';
    document.getElementById('native-overlay-kicker').textContent = state.kicker || '';
    document.getElementById('native-overlay-kicker').hidden = !state.kicker || currentKind === 'clicker-consent';
    document.getElementById('native-overlay-title').textContent = state.title || 'MT-Aigis';
    document.getElementById('native-overlay-date').textContent = state.date || '';
    document.getElementById('native-overlay-date').hidden = currentKind === 'clicker-consent' || (updateProgress && !state.date);
    var body = document.getElementById('native-overlay-body');
    var right = document.getElementById('news-translation');
    if (body.textContent !== state.body || currentUrl !== state.url || focusClose) {
      body.textContent = state.body || '';
      body.scrollTop = right.scrollTop = 0;
    }
    dialog.dataset.bilingual = String(!!state.bilingual);
    right.hidden = !state.bilingual;
    document.getElementById('news-loading').hidden = !!state.translatedBody;
    document.getElementById('news-translated-body').textContent = state.translatedBody || '';
    progress.hidden = !updateProgress || state.progress === undefined;
    if (Number.isFinite(state.progress)) progress.value = state.progress;
    else progress.removeAttribute('value');
    closeButton.textContent = state.closeLabel || 'Close';
    openButton.textContent = state.visitLabel || 'Open';
    openButton.hidden = updateProgress || translation;
    currentUrl = state.url || '';
    openButton.disabled = currentKind !== 'app-update' && currentKind !== 'clicker-consent' && !currentUrl;
    if (!dialog.open) dialog.showModal();
    if (focusClose && !translation) closeButton.focus();
  });

  closeButton.addEventListener('click', closeOverlay);
  openButton.addEventListener('click', function () {
    if (currentKind === 'clicker-consent') {
      if (dialog.open) dialog.close();
      api.respondClicker('allow');
      currentKind = '';
      return;
    }
    if (currentKind === 'app-update') {
      if (dialog.open) dialog.close();
      api.respondUpdate('install');
      currentKind = '';
      return;
    }
    if (currentUrl) api.openExternal(currentUrl);
  });
  dialog.addEventListener('click', function (event) {
    if (currentKind === 'game-translation') {
      event.stopPropagation();
      if (event.isTrusted && event.button === 0 && event.detail > 0 && !window.getSelection()?.toString()) {
        api.close(true);
      } else {
        closeOverlay();
      }
      return;
    }
    if (currentKind !== 'game-news') return;
    var rect = dialog.getBoundingClientRect();
    var outside = event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom;
    if (outside) closeOverlay();
  });
  dialog.addEventListener('cancel', function (event) {
    event.preventDefault();
    closeOverlay();
  });
})();

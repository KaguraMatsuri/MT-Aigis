(function () {
  'use strict';

  var api = window.mtAigisOverlay;
  var dialog = document.getElementById('native-overlay-dialog');
  var progress = document.getElementById('native-overlay-progress');
  var closeButton = document.getElementById('native-overlay-close');
  var openButton = document.getElementById('native-overlay-open');
  var currentUrl = '';
  var currentKind = '';
  var capturedGame = null;
  var refitDialogue = null;
  if (!api || !dialog) return;

  function fitTranslation() {
    if (capturedGame) {
      var rect = translationBounds(capturedGame, { width: window.innerWidth, height: window.innerHeight });
      var style = document.getElementById('translation-frame').style;
      style.inset = 'auto';
      style.left = rect.x + 'px';
      style.top = rect.y + 'px';
      style.width = rect.width + 'px';
      style.height = rect.height + 'px';
    }
    if (refitDialogue) refitDialogue();
  }

  function clearTranslation() {
    if (capturedGame || refitDialogue) {
      window.removeEventListener('resize', fitTranslation);
      document.getElementById('translation-frame').removeAttribute('style');
      capturedGame = null;
      refitDialogue = null;
    }
    var image = document.getElementById('translation-image');
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    document.getElementById('translation-lines').replaceChildren();
    dialog.setAttribute('aria-describedby', 'native-overlay-body');
  }

  function sameColumn(a, b) {
    return a.x + a.width > b.x + Number.EPSILON && b.x + b.width > a.x + Number.EPSILON;
  }

  function overlaps(a, b) {
    return sameColumn(a, b) && a.y + a.height > b.y + Number.EPSILON && b.y + b.height > a.y + Number.EPSILON;
  }

  function sameDialogue(upper, lower, aspect) {
    var step = lower.y - upper.y;
    var height = Math.min(upper.height, lower.height);
    // OCR may indent a line or give the last line a deeper box. Compare
    // adjacent baselines, never the height of the combined paragraph.
    if (step < upper.height * 0.5 || step + Number.EPSILON >= upper.height ||
        upper.height > lower.height * 1.25 || lower.height > upper.height + step ||
        Math.abs(upper.x - lower.x) * aspect > height * 0.5) return false;
    return upper.width >= 0.5 && upper.width * aspect >= upper.height * 8 &&
      lower.width * aspect >= lower.height * 6 &&
      !upper.text.includes('\n') && !lower.text.includes('\n');
  }

  function groupDialogueRows(rows, aspect) {
    var grouped = [];
    for (var lower of rows) {
      // A label in a separate column may fall between two dialogue rows.
      var index = grouped.findLastIndex(function (row) { return sameColumn(row, lower); });
      var block = grouped[index];
      if (!block || !sameDialogue(block.lastRow || block, lower, aspect)) {
        grouped.push(lower);
        continue;
      }
      var left = Math.min(block.x, lower.x);
      var merged = {
        text: block.text + '\n' + lower.text,
        lastRow: lower,
        regions: (block.regions || [block]).concat(lower),
        x: left, y: block.y,
        width: Math.max(block.x + block.width, lower.x + lower.width) - left,
        height: lower.y + lower.height - block.y,
      };
      // A shorter last line can leave a button beside the dialogue.
      var coversControl = rows.some(function (other) {
        return overlaps(merged, other) && !overlaps(block, other) && !overlaps(lower, other);
      });
      if (coversControl) grouped.push(lower);
      else grouped[index] = merged;
    }
    return grouped;
  }

  function arrangeRows(lines, aspect) {
    // Work on copies: the same OCR result may be displayed again from cache.
    var ordered = lines.map(function (line) {
      return { text: line.text, x: line.x, y: line.y,
        width: Math.min(1 - line.x, line.width), height: Math.min(1 - line.y, line.height) };
    }).sort(function (a, b) { return a.y - b.y || a.x - b.x; });
    var rows = groupDialogueRows(ordered, aspect);
    // Move each collision down just far enough. A wide box can span several
    // columns, so its nearest neighbour need not be the previous row.
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      // Collision handling only moves the translation. Repair the source
      // pixels where the original text actually appeared.
      row.originalY = row.y;
      var above = 0;
      for (var j = 0; j < i; j++) {
        var previous = rows[j];
        if (!sameColumn(row, previous)) continue;
        row.y = Math.max(row.y, previous.y + previous.height);
        above = Math.max(above, previous.required);
      }
      row.required = above + row.height;
    }
    // Push overflow back up. Boxes share the available height only if
    // their column is taller than the image.
    for (var k = rows.length - 1; k >= 0; k--) {
      var current = rows[k];
      var bottom = 1;
      for (var n = k + 1; n < rows.length; n++) {
        if (sameColumn(current, rows[n])) bottom = Math.min(bottom, rows[n].y);
      }
      current.minHeight = current.height * Math.min(1, bottom / current.required);
      current.y = Math.max(0, Math.min(current.y, bottom - current.minHeight));
      current.maxHeight = bottom - current.y;
    }
    return rows;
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
    var overlays = [];
    // Local paragraphs already have their full bounds. Moving any of these
    // blocks would uncover the original ink or move a menu over the dialogue.
    var anchored = visible.some(function (line) { return line.regions?.length; });
    var placed = anchored ? visible : arrangeRows(visible, state.aspect);
    for (var line of placed) {
      var block = document.createElement('div');
      block.textContent = line.text;
      var width = line.width;
      var height = line.height;
      block.style.left = (line.x * 100) + '%';
      block.style.top = (line.y * 100) + '%';
      block.style.width = (width * 100) + '%';
      block.style.minHeight = ((line.minHeight ?? height) * 100) + '%';
      block.style.maxHeight = ((line.maxHeight ?? height) * 100) + '%';
      if (line.regions?.length) block.style.visibility = 'hidden';
      overlays.push({ block, line });
      // Initial sizing also covers unavailable canvas readback.
      var rows = line.text.split('\n').length;
      // Two Latin characters take roughly the width of one CJK character.
      var units = line.text.replace(/[\x20-\x7e]{2}/g, 'x').length;
      var size = 0.8 * Math.min(height / (rows * state.aspect), Math.sqrt(width * height / (units * state.aspect)));
      if (anchored && !line.regions && rows === 1) size = Math.min(size, width / units);
      block.style.setProperty('--text-size', (size * 100) + 'cqw');
      fragment.appendChild(block);
    }
    if (!fragment.childElementCount) return false;
    document.getElementById('translation-frame').style.setProperty('--image-aspect', state.aspect);
    if (state.geometry?.game) {
      capturedGame = state.geometry;
      fitTranslation();
      window.addEventListener('resize', fitTranslation);
    }
    lines.replaceChildren(fragment);
    var image = document.getElementById('translation-image');
    image.onload = image.onerror = function () {
      if (!image.complete) return;
      image.onload = image.onerror = null;
      if (image.naturalWidth) {
        refitDialogue = paintDialogue(image, overlays, placed, state.geometry);
        if (!capturedGame) window.addEventListener('resize', fitTranslation);
      } else for (var item of overlays) item.block.style.visibility = '';
    };
    image.src = state.image;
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

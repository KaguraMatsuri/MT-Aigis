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

  function closeOverlay() {
    if (dialog.open) dialog.close();
    currentUrl = '';
    if (currentKind === 'app-update') api.respondUpdate('later');
    else if (currentKind === 'clicker-consent') api.respondClicker('deny');
    else api.close();
    currentKind = '';
  }

  api.onState(function (state) {
    if (!state || ['game-news', 'app-update', 'app-update-progress', 'clicker-consent'].indexOf(state.kind) < 0) return;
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
    document.getElementById('native-overlay-body').textContent = state.body || '';
    progress.hidden = !updateProgress || state.progress === undefined;
    if (Number.isFinite(state.progress)) progress.value = state.progress;
    else progress.removeAttribute('value');
    closeButton.textContent = state.closeLabel || 'Close';
    openButton.textContent = state.visitLabel || 'Open';
    openButton.hidden = updateProgress;
    currentUrl = state.url || '';
    openButton.disabled = currentKind !== 'app-update' && currentKind !== 'clicker-consent' && !currentUrl;
    if (!dialog.open) dialog.showModal();
    if (focusClose) closeButton.focus();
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

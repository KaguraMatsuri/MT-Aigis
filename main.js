const {
  app,
  BrowserWindow,
  WebContentsView,
  Menu,
  clipboard,
  dialog,
  ipcMain,
  screen,
  shell,
  nativeTheme,
  safeStorage,
} = require('electron');
const log = require('electron-log/main');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isIP } = require('node:net');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { pathToFileURL } = require('node:url');

const { SecureConfigStore, defaultConfig } = require('./lib/secure-config');
const { PlainVault, emptyVault } = require('./lib/plain-vault');
const { createDesktopKeyProvider } = require('./lib/desktop-key');
const { chromeUserAgent, getDesktopCapabilities, normalizeScrollMode } = require('./lib/desktop-platform');
const { installGameBackgroundActivity } = require('./lib/game-background');
const { getGameProxyConfig } = require('./lib/game-proxy');
const { createMiniWindowControls } = require('./lib/mini-window');
const { CONNECTION_TESTS, createGameTranslator, resolveTranslationSettings, publicTranslationSettings } = require('./lib/game-translation');
const { captureGameImage, gameFrame, gameClickPoint } = require('./lib/game-capture');
const { forwardGameClick } = require('./lib/translation-input');
const { createContinuousTranslation } = require('./lib/continuous-translation');
const {
  getAutofillSuggestion,
  getAutofillValues,
  isTrustedAutofillUrl,
} = require('./lib/autofill');
const {
  DEFAULT_URL,
  isAdaptedPage,
  isSafeExternalUrl,
  isWebUrl,
  normalizeCustomUrl,
} = require('./lib/navigation');
const {
  getUpdateSeed,
  isValidUpdateVersion,
  matchesSha512,
  normalizeGithubRelease,
  resolveUpdateAssetUrl,
} = require('./lib/update-notification');
const {
  desktopUpdateTarget, legacyUpdatesAvailable, LEGACY_TAG_SUFFIX, manifestName, readLinuxDistribution,
  updateManifestUrl, validateDesktopManifest,
} = require('./lib/update-targets');
const { verifyWindowsInstaller } = require('./lib/windows-installer');
const {
  buildGameNewsDiskCache,
  GAME_NEWS_LIST_URL,
  latestGameNewsItems,
  normalizeGameNewsDiskCache,
  parseGameNewsDetail,
  parseGameNewsList,
  pruneGameNewsDetailCache,
  trustedGameNewsUrl,
} = require('./lib/game-news');
const {
  createAnonymousUsageClient,
  createInstallationId,
  isValidInstallationId,
} = require('./lib/anonymous-usage');

const WINDOW_W = 1320;
const WINDOW_H = 760;
const TOP_BAR_H = 48;
const BOTTOM_BAR_H = 52;
const MIN_WINDOW_W = 900;
const MIN_WINDOW_H = 620;
const SIDEBAR_OPEN_WIDTH = 360;
const SIDEBAR_CLOSED_WIDTH = 44;
const SIDEBAR_TRANSITION_TIMEOUT = 600;
// loadFile and pathToFileURL can encode the same path differently (e.g. RUNNER~1).
const MAIN_WINDOW_URL = pathToFileURL(path.join(__dirname, 'ui', 'index.html')).href;
const VIEW_PARTITION = 'persist:mt-aigis-view';
const TEMPORARY_VIEW_PARTITION = 'mt-aigis-temporary';
const CHROME_VERSION = process.versions.chrome || '144.0.0.0';
const CHROME_UA = chromeUserAgent(CHROME_VERSION);
const IS_MAC = process.platform === 'darwin';
const IS_WINDOWS = process.platform === 'win32';
const IS_WINDOWS_X86 = IS_WINDOWS && process.arch === 'ia32';
const DESKTOP = getDesktopCapabilities(process.platform, process.env, app.commandLine.getSwitchValue('ozone-platform'));
const NATIVE_TITLE_BAR = IS_MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 16 } } : {
  autoHideMenuBar: true,
};
// Worktree-only preference. Packaged clients always use the ordinary default.
const GAME_URL = !app.isPackaged && fs.existsSync(path.join(__dirname, '.user-data', 'aigis-r'))
  ? 'https://play.games.dmm.co.jp/game/aigis' : DEFAULT_URL;
const ZOOM_STEP = 0.1;
const ZOOM_MIN = 0.7;
const ZOOM_MAX = 2.5;
const APP_DISPLAY_VERSION = '1.9.1';
const AUTHOR_NAME = 'No.zomu (KaguraMatsuri)';
const CONTACT_EMAIL = 'SeaRoach@proton.me';
const QQ_GROUP = '1283962190';
const GITHUB_REPO = 'https://github.com/KaguraMatsuri/MT-Aigis';
const GITHUB_RELEASES_API_URL = 'https://api.github.com/repos/KaguraMatsuri/MT-Aigis/releases';
const GITHUB_RELEASE_API_URL = `${GITHUB_RELEASES_API_URL}/latest`;
const UPDATE_TARGET = desktopUpdateTarget(
  process.platform, process.arch, process.platform === 'linux' ? readLinuxDistribution() : '',
  Boolean(process.env.APPIMAGE && process.env.APPDIR && path.dirname(process.execPath) === process.env.APPDIR)
);
const GAME_NEWS_CACHE_MS = 30 * 60 * 1000;
const GAME_NEWS_LIMIT = 3;
const TELEMETRY_ENDPOINT = process.env.MT_AIGIS_TELEMETRY_ENDPOINT ||
  'https://mt-aigis-telemetry.mt-aigis-telemetry-worker.workers.dev';
const TELEMETRY_START_FALLBACK_MS = 20_000;
const THEME_COLORS = {
  dark: '#101011',
  light: '#f2f2f7',
  ringDark: 'rgba(255,255,255,0.16)',
  ringLight: 'rgba(60,60,67,0.20)',
};
const NETWORK_REQUEST_TIMEOUT_MS = 5_000;
const NETWORK_TARGETS = {
  proton: { label: 'proton.me', url: 'https://proton.me/favicon.ico' },
  google: { label: 'google.com', url: 'https://www.google.com/' },
  dmm: {
    label: 'dmm.com',
    probes: [
      DEFAULT_URL,
      'https://accounts.dmm.com/favicon.ico',
    ],
  },
  bilibili: { label: 'bilibili.com', url: 'https://www.bilibili.com/' },
};
const ALLOWED_HOST_PARTS = [
  'dmm.com',
  'dmm.co.jp',
  'games.dmm.com',
  'activate.games.dmm.com',
  'personal.games.dmm.com',
  'cloudfront.net',
  'millennium-war.net',
];
const TRACKER_RULES = [
  '*://*.google-analytics.com/*',
  '*://*.googletagmanager.com/*',
  '*://*.googleadservices.com/*',
  '*://*.doubleclick.net/*',
  '*://*.googlesyndication.com/*',
  '*://*.scorecardresearch.com/*',
  '*://*.facebook.net/*',
  '*://*.facebook.com/tr/*',
  '*://*.criteo.com/*',
  '*://*.hotjar.com/*',
];
const GAME_AUXILIARY_FRAME_RULES = [
  'https://drc1bk94f7rq8.cloudfront.net/00/html/main.htm',
  'https://drc1bk94f7rq8.cloudfront.net/00/html/main_all.htm',
];
const CACHE_STATS_TTL_MS = 15_000;
const APP_TEXT = {
  zh: {
    aboutMenu: '关于 MT-Aigis',
    quitMenu: '退出 MT-Aigis',
    aboutTitle: '关于 MT-Aigis',
    subtitle: '千年战争 Aigis',
    contact: '联系方式',
    qq: 'QQ',
    copyright: `作者 ${AUTHOR_NAME}`,
    ready: '准备就绪',
    clickerAllow: '允许',
    clickerDeny: '不允许',
    clickerTitle: '跳过剧情',
    clickerWarning: '剧情跳过功能实现方式为在游戏中进行的随机散布自动点击, 可能会有一定的风险, 请谨慎考虑后使用. 此功能可在设置页彻底关闭.',
    updateChecking: '检查中',
    updateAvailable: '发现新版本 {version}',
    updatePreparing: '正在连接下载服务器',
    updateDownloadingPercent: '正在下载 {percent}%...',
    updateVerifying: '正在校验安装包',
    updateProgressTitle: '更新进度',
    updatePreviewTitle: '更新进度预览',
    updatePreviewOffer: 'MT-Aigis {version} 更新预览',
    updatePreviewNotes: '这是模拟更新。选择「下载更新」可查看进度弹窗，不会下载或安装任何文件。',
    updatePreviewFinished: '预览完成',
    updateProgressHide: '隐藏进度',
    updateProgressClose: '关闭',
    translateScreen: '截图翻译',
    updateCurrent: '未检测到更新',
    updateDeferred: '已暂缓本次更新',
    updateOpening: '正在打开安装器',
    updateOpened: '安装器已打开',
    updateAppImageReady: '下载已验证。 {file}',
    updatePackageReady: '下载已验证。请用系统软件包管理器安装 {file}。',
    updateUnsupported: '当前系统没有可用的应用内更新通道。',
    updateLegacyArchived: 'Windows 32 位版已归档，应用内更新已停止。',
    updateFailed: '更新失败',
    updatePromptKicker: '下个版本',
    updatePromptDownload: '下载更新',
    updatePromptLater: '稍后',
    updateNotesEmpty: '无法显示更新内容, 可能 Github 调用额度已用完. 但更新仍然可以继续.',
    updateSeedShown: '已显示 Seed 更新通知',
    updateSeedDownload: '已验证 Seed 下载操作（开发版未下载安装）',
  },
  'zh-Hant': {
    aboutMenu: '關於 MT-Aigis',
    quitMenu: '結束 MT-Aigis',
    aboutTitle: '關於 MT-Aigis',
    subtitle: '千年戰爭 Aigis',
    contact: '聯絡方式',
    qq: 'QQ',
    copyright: `作者 ${AUTHOR_NAME}`,
    ready: '準備就緒',
    clickerAllow: '允許',
    clickerDeny: '不允許',
    clickerTitle: '跳過劇情',
    clickerWarning: '劇情跳過功能透過在遊戲中隨機分布的自動點擊實現, 可能有一定風險, 請審慎考慮後使用. 可在設定頁完全關閉此功能.',
    updateChecking: '檢查中',
    updateAvailable: '發現新版本 {version}',
    updatePreparing: '正在連線至下載伺服器',
    updateDownloadingPercent: '正在下載 {percent}%...',
    updateVerifying: '正在驗證安裝套件',
    updateProgressTitle: '更新進度',
    updatePreviewTitle: '更新進度預覽',
    updatePreviewOffer: 'MT-Aigis {version} 更新預覽',
    updatePreviewNotes: '這是模擬更新。選擇「下載更新」可查看進度彈窗，不會下載或安裝任何檔案。',
    updatePreviewFinished: '預覽完成',
    updateProgressHide: '隱藏進度',
    updateProgressClose: '關閉',
    translateScreen: '截圖翻譯',
    updateCurrent: '未偵測到更新',
    updateDeferred: '已暫緩本次更新',
    updateOpening: '正在開啟安裝程式',
    updateOpened: '安裝程式已開啟',
    updateAppImageReady: '下載已驗證。 {file}',
    updatePackageReady: '下載已驗證。請使用系統套件管理員安裝 {file}。',
    updateUnsupported: '目前系統沒有可用的應用程式內更新管道。',
    updateLegacyArchived: 'Windows 32 位元版已封存，應用程式內更新已停止。',
    updateFailed: '更新失敗',
    updatePromptKicker: '下個版本',
    updatePromptDownload: '下載更新',
    updatePromptLater: '稍後',
    updateNotesEmpty: '無法顯示更新內容, 可能 Github 呼叫額度已用完. 但更新仍然可以繼續.',
    updateSeedShown: '已顯示 Seed 更新通知',
    updateSeedDownload: '已驗證 Seed 下載操作（開發版未下載安裝）',
  },
  en: {
    aboutMenu: 'About MT-Aigis',
    quitMenu: 'Quit MT-Aigis',
    aboutTitle: 'About MT-Aigis',
    subtitle: 'Millennium War Aigis',
    contact: 'Contact',
    qq: 'QQ',
    copyright: `Author ${AUTHOR_NAME}`,
    ready: 'Ready',
    clickerAllow: 'Allow',
    clickerDeny: 'Don’t Allow',
    clickerTitle: 'Skip Story',
    clickerWarning: 'Story skipping automatically clicks at random positions in the game. This may carry some risk, so consider it carefully before using it. You can turn this feature off completely in Settings.',
    updateChecking: 'Checking',
    updateAvailable: 'Version {version} is available',
    updatePreparing: 'Connecting to the download server',
    updateDownloadingPercent: 'Downloading {percent}%...',
    updateVerifying: 'Verifying the installer',
    updateProgressTitle: 'Update progress',
    updatePreviewTitle: 'Update progress preview',
    updatePreviewOffer: 'MT-Aigis {version} update preview',
    updatePreviewNotes: 'This is a simulated update. Choose Download Update to preview the progress dialog. No files will be downloaded or installed.',
    updatePreviewFinished: 'Preview complete',
    updateProgressHide: 'Hide progress',
    updateProgressClose: 'Close',
    translateScreen: 'Translate screenshot',
    updateCurrent: 'No update found',
    updateDeferred: 'Update postponed for this launch',
    updateOpening: 'Opening installer',
    updateOpened: 'Installer opened',
    updateAppImageReady: 'Download verified. {file}',
    updatePackageReady: 'Download verified. Install {file} with your system package manager.',
    updateUnsupported: 'In-app updates are unavailable for this system.',
    updateLegacyArchived: 'The 32-bit Windows build is archived and in-app updates have ended.',
    updateFailed: 'Update failed',
    updatePromptKicker: 'Next Version',
    updatePromptDownload: 'Download Update',
    updatePromptLater: 'Later',
    updateNotesEmpty: 'Unable to display update details. The Github API rate limit may have been reached. You can still continue the update.',
    updateSeedShown: 'Seed update notice shown',
    updateSeedDownload: 'Seed download action verified (nothing was downloaded in development)',
  },
  ja: {
    aboutMenu: 'MT-Aigis について',
    quitMenu: 'MT-Aigis を終了',
    aboutTitle: 'MT-Aigis について',
    subtitle: '千年戦争アイギス',
    contact: '連絡先',
    qq: 'QQ',
    copyright: `作者 ${AUTHOR_NAME}`,
    ready: '準備完了',
    clickerAllow: '許可する',
    clickerDeny: '許可しない',
    clickerTitle: 'ストーリースキップ',
    clickerWarning: 'ストーリースキップ機能は、ゲーム内のランダムな位置を自動でクリックします。利用にはリスクが伴う場合があるため、慎重に検討してから使用してください。設定から完全に無効化できます。',
    updateChecking: '確認中',
    updateAvailable: '新しいバージョン {version} があります',
    updatePreparing: 'ダウンロードサーバーに接続しています',
    updateDownloadingPercent: 'ダウンロード中 {percent}%...',
    updateVerifying: 'インストーラを検証しています',
    updateProgressTitle: 'アップデートの進行状況',
    updatePreviewTitle: 'アップデート進行状況のプレビュー',
    updatePreviewOffer: 'MT-Aigis {version} アップデートのプレビュー',
    updatePreviewNotes: 'これはアップデートのプレビューです。ダウンロードを選ぶと進行状況を確認できます。ファイルのダウンロードやインストールは行いません。',
    updatePreviewFinished: 'プレビュー完了',
    updateProgressHide: '進行状況を非表示',
    updateProgressClose: '閉じる',
    translateScreen: 'スクリーンショット翻訳',
    updateCurrent: '更新はありません',
    updateDeferred: '今回の更新を延期しました',
    updateOpening: 'インストーラを開いています',
    updateOpened: 'インストーラを開きました',
    updateAppImageReady: 'ダウンロードを確認しました。 {file}',
    updatePackageReady: 'ダウンロードを確認しました。システムのパッケージマネージャーで {file} をインストールしてください。',
    updateUnsupported: 'このシステムではアプリ内アップデートを利用できません。',
    updateLegacyArchived: 'Windows 32 ビット版はアーカイブされ、アプリ内アップデートを終了しました。',
    updateFailed: '更新に失敗しました',
    updatePromptKicker: '次のバージョン',
    updatePromptDownload: 'アップデートをダウンロード',
    updatePromptLater: '後で',
    updateNotesEmpty: '更新内容を表示できません. Github API の呼び出し上限に達した可能性があります. 更新は引き続き実行できます.',
    updateSeedShown: 'Seed 更新通知を表示しました',
    updateSeedDownload: 'Seed のダウンロード操作を確認しました（開発版では未実行）',
  },
};

app.commandLine.appendSwitch('disable-translate');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-breakpad');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-features',
  'ChromeWhatsNewUI,TranslateUI,MediaRouter,PrivacySandboxSettings4,' +
  'SafeBrowsing,OptimizationHints,NetworkTimeServiceQuerying,' +
  'AutofillServerCommunication,PasswordLeakDetection,' +
  'LookalikeUrlNavigationSuggestions,MediaFeeds,InterestCohortAPI,' +
  'Fledge,Topics,SharedStorageAPI,PrivateAggregationAPI,AttributionReporting,' +
  'HttpsUpgrades,OmniboxDocumentProvider,DnsOverHttps,CalculateNativeWinOcclusion,' +
  'GlobalMediaControls,CastMediaRouteProvider,WebRtcHideLocalIpsWithMdns,' +
  'TracingServiceInProcess,BackgroundTracing,CertificateTransparencyAuditing'
);
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
app.commandLine.appendSwitch('disk-cache-size', String(1024 * 1024 * 1024));
app.commandLine.appendSwitch('media-cache-size', String(256 * 1024 * 1024));

const PRODUCT_NAME = IS_WINDOWS_X86 ? 'MT-Aigis 32-bit' : 'MT-Aigis';
app.setName(PRODUCT_NAME);
if (IS_WINDOWS) app.setAppUserModelId(IS_WINDOWS_X86 ? 'com.matsuri.mt-aigis.x86' : 'com.matsuri.mt-aigis');
const LEGACY_USER_DATA = path.join(__dirname, '.user-data');
const USER_DATA = path.join(app.getPath('appData'), PRODUCT_NAME);
app.setPath('userData', USER_DATA);
app.setPath('sessionData', USER_DATA);
if (!app.requestSingleInstanceLock()) app.exit(0);
const LOG_DIR = path.join(USER_DATA, 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });
const DEBUG_LOG = path.join(LOG_DIR, 'debug.log');
const GAME_NEWS_CACHE_FILE = path.join(USER_DATA, 'cache', 'game-news.json');

let store;
let vault;
let temporaryProfile = false;
let currentConfig = normalizeConfig(defaultConfig());
let mainWindow = null;
let miniWindowMode = null;
let miniWindowTask = null;
let miniWindowOpacity = 100;
let gameBackgroundActivity = null;
let gameView = null;
let gameProxyBlocked = false;
let gameProxyTask = null;
let gameProxyChange = null;
let gameProxyReload = null;
let gameSessionStartup = null;
let overlayView = null;
let overlayReady = null;
let overlayState = null;
let aboutWindow = null;
let focusSource = '';
let scrollSource = '';
let containerFocusSource = '';
let gameClickerSource = '';
const clickerFrames = new Map();
let clickerPointerHeld = false;
let clickerKeyHeld = false;
let clickerKeyActive = false;
let clickerKeySequence = 0;
let unitScrollHold = null;
let clickerWarningTask = null;
let clickerWarningAbort = null;
let clickerWarningRespond = null;
let navigationMode = 'boot';
let sessionFlushTimer = null;
let sessionFlushTask = null;
let clipboardClearTimer = null;
let clipboardTask = Promise.resolve();
let gameContentReady = false;
let gameContentSize = null;
let gameContentEpoch = 0;
let gameViewLoadingMasked = true;
let gameViewFallbackHidden = normalizeTelemetryConsent(currentConfig.telemetry.consent) === null;
let quitAfterFlush = false;
let quitFlushComplete = false;
let sidebarCollapsed = !!currentConfig.view.sidebarCollapsed;
let gameAudioVolume = normalizeAudioVolume(currentConfig.view.audioVolume);
let gameAudioRevision = 0;
let layoutPresentationTimer = null;
let sidebarTransitionActive = false;
let sidebarTransition = null;
let sidebarTransitionSequence = 0;
let cacheStatsCache = null;
let cacheStatsAt = 0;
let cacheStatsTask = null;
let cacheClearTask = null;
let authCookieSession = null;
const networkProbeTasks = new Map();
let networkStatusTask = null;
let gameViewAttached = false;
let updateState = {
  status: 'idle',
  message: '',
  version: '',
  error: '',
};
let updateMessage = null;
let updateDownloadTask = null;
let updatePrompt = null;
let updateProgressFallback = false;
let telemetryStartFallbackTimer = null;
const telemetryConsentWaiters = new Set();
let gameNewsCache = { items: [], fetchedAt: 0 };
let gameNewsTask = null;
let gameNewsForceDetails = false;
let gameNewsDiskCacheContent = '';
const gameNewsDetailCache = new Map();
const gameNewsDetailTasks = new Map();
let gameNewsDetailUrls = new Set();

const anonymousUsage = createAnonymousUsageClient({
  endpoint: TELEMETRY_ENDPOINT,
  getInstallationId: () => currentConfig.telemetry.installationId,
  onState: (state) => sendToRenderer('telemetry:state', getPublicTelemetryState(state)),
});

let debugLogTask = Promise.resolve();
let debugLogSize = null;
log.initialize();
loadGameNewsDiskCache();

function debugLog(...parts) {
  const safeParts = parts.map((part) => {
    let text;
    try { text = typeof part === 'string' ? part : JSON.stringify(part); } catch { text = String(part); }
    return String(text).replace(/\bhttps?:\/\/[^\s"'<>\\]+/gi, (url) => {
      try {
        const parsed = new URL(url);
        return `${parsed.origin}${parsed.pathname}`;
      } catch {
        return '';
      }
    });
  });
  const line = `[${new Date().toISOString()}] ${safeParts.join(' ')}\n`;
  debugLogTask = debugLogTask.then(async () => {
    if (debugLogSize === null) {
      debugLogSize = await fs.promises.stat(DEBUG_LOG).then(stat => stat.size).catch(() => 0);
    }
    if (debugLogSize > 2 * 1024 * 1024) {
      try {
        await fs.promises.rename(DEBUG_LOG, `${DEBUG_LOG}.1`);
        debugLogSize = 0;
      } catch {}
    }
    await fs.promises.appendFile(DEBUG_LOG, line);
    debugLogSize += Buffer.byteLength(line);
  }).catch(() => { debugLogSize = null; });
  console.log('[MT-Aigis]', ...safeParts);
}

async function flushDebugLog() {
  const pending = debugLogTask;
  let timeout;
  try {
    await Promise.race([
      pending,
      new Promise(resolve => { timeout = setTimeout(resolve, 2000); }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

function loadGameNewsDiskCache() {
  try {
    if (!fs.existsSync(GAME_NEWS_CACHE_FILE)) return;
    const cached = normalizeGameNewsDiskCache(
      JSON.parse(fs.readFileSync(GAME_NEWS_CACHE_FILE, 'utf8'))
    );
    if (!cached) {
      debugLog('game-news-cache-invalid');
      return;
    }
    gameNewsCache = { items: cached.items, fetchedAt: cached.fetchedAt };
    cached.details.forEach((detail) => gameNewsDetailCache.set(detail.url, detail));
    gameNewsDetailUrls = pruneGameNewsDetailCache(
      gameNewsDetailCache,
      cached.items,
      GAME_NEWS_LIMIT
    );
    gameNewsDiskCacheContent = `${JSON.stringify(buildGameNewsDiskCache(
      gameNewsCache.items,
      gameNewsCache.fetchedAt,
      gameNewsDetailCache,
      GAME_NEWS_LIMIT
    ))}\n`;
    debugLog('game-news-cache-loaded', {
      items: cached.items.length,
      details: gameNewsDetailCache.size,
    });
  } catch (error) {
    debugLog('game-news-cache-read-error', error && error.message ? error.message : String(error));
  }
}

function saveGameNewsDiskCache() {
  try {
    const payload = buildGameNewsDiskCache(
      gameNewsCache.items,
      gameNewsCache.fetchedAt,
      gameNewsDetailCache,
      GAME_NEWS_LIMIT
    );
    const content = `${JSON.stringify(payload)}\n`;
    if (content === gameNewsDiskCacheContent) return;
    const directory = path.dirname(GAME_NEWS_CACHE_FILE);
    const temporaryFile = `${GAME_NEWS_CACHE_FILE}.tmp`;
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(temporaryFile, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporaryFile, GAME_NEWS_CACHE_FILE);
    gameNewsDiskCacheContent = content;
  } catch (error) {
    debugLog('game-news-cache-write-error', error && error.message ? error.message : String(error));
  }
}

function loadResource(name) {
  try {
    return fs.readFileSync(path.join(__dirname, 'resources', name), 'utf8');
  } catch {
    return '';
  }
}

function initializeProfile() {
  const directory = path.join(USER_DATA, 'secure');
  const vaultPath = path.join(directory, 'vault.json');
  const keyProvider = IS_MAC ? null : createDesktopKeyProvider(directory, safeStorage);
  const hasProtectedVault = () => [vaultPath, ...existingLegacyCredentialFiles()].some(PlainVault.usesUserKey);
  store = new SecureConfigStore(directory, { keyProvider, hasProtectedVault });
  currentConfig = normalizeConfig(store.load());
  currentConfig.translation = resolveTranslationSettings(currentConfig.translation).value || defaultConfig().translation;
  const existingProfile = fs.existsSync(store.filePath) || fs.existsSync(vaultPath) || keyProvider?.hasKey();
  if (process.platform === 'linux' && !store.getStatus().healthy && !existingProfile) {
    temporaryProfile = true;
    store = new SecureConfigStore(directory, { temporary: true });
  }
  if (temporaryProfile || !store.getStatus().healthy) currentConfig.telemetry.consent = false;
  else vault = openProfileVault(vaultPath);
  gameViewFallbackHidden = normalizeTelemetryConsent(currentConfig.telemetry.consent) === null;
  sidebarCollapsed = !!currentConfig.view.sidebarCollapsed;
  gameAudioVolume = normalizeAudioVolume(currentConfig.view.audioVolume);
}

function currentScheme() {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

function gameFillColor() {
  return THEME_COLORS[currentScheme()];
}

function gameRingColor() {
  return currentScheme() === 'dark' ? THEME_COLORS.ringDark : THEME_COLORS.ringLight;
}

function desktopTitleBarOverlay() {
  const dark = nativeTheme.shouldUseDarkColors;
  return {
    color: dark ? '#1c1c1e' : '#f2f2f7',
    symbolColor: dark ? '#f5f5f7' : '#1c1c1e',
    height: TOP_BAR_H,
  };
}

function updateNativeAppearance() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(gameFillColor());
    if (!IS_MAC) mainWindow.setTitleBarOverlay(desktopTitleBarOverlay());
  }
  if (gameView && !gameView.webContents.isDestroyed()) {
    gameView.setBackgroundColor(gameFillColor());
    applyGamePresentation();
  }
}

function applyPreferredAppearance() {
  const view = currentConfig.view;
  const expanded = mainWindow && !mainWindow.isDestroyed() &&
    (mainWindow.isFullScreen() || (!IS_MAC && mainWindow.isMaximized()));
  const source = view.darkFullscreen && expanded ? 'dark' : view.themeSource;
  if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
}

function configureAboutPanel() {
  if (process.platform !== 'darwin') return;
  const lang = effectiveLanguage();
  app.setAboutPanelOptions({
    applicationName: 'MT-Aigis',
    applicationVersion: APP_DISPLAY_VERSION,
    version: APP_DISPLAY_VERSION,
    copyright: appText('copyright', {}, lang),
    authors: [AUTHOR_NAME],
    website: GITHUB_REPO,
    iconPath: path.join(__dirname, 'resources', 'icon.png'),
    credits: [
      appText('subtitle', {}, lang),
      `${appText('contact', {}, lang)}: ${CONTACT_EMAIL}`,
      `${appText('qq', {}, lang)}: ${QQ_GROUP}`,
    ].join('\n'),
  });
}

function showAboutDialog() {
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    aboutWindow.show();
    aboutWindow.focus();
    return;
  }
  aboutWindow = new BrowserWindow({
    width: 460,
    height: 520,
    minWidth: 460,
    maxWidth: 460,
    minHeight: 520,
    maxHeight: 520,
    resizable: false,
    minimizable: false,
    fullscreenable: false,
    title: appText('aboutTitle'),
    ...NATIVE_TITLE_BAR,
    backgroundColor: gameFillColor(),
    parent: mainWindow || undefined,
    modal: false,
    show: false,
    icon: path.join(__dirname, 'resources', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  aboutWindow.setMenu(null);
  aboutWindow.once('ready-to-show', () => aboutWindow.show());
  aboutWindow.on('closed', () => { aboutWindow = null; });
  aboutWindow.loadFile(path.join(__dirname, 'ui', 'about.html'), {
    query: {
      lang: effectiveLanguage(),
      scheme: currentScheme(),
      version: APP_DISPLAY_VERSION,
      author: AUTHOR_NAME,
      contact: CONTACT_EMAIL,
      qq: QQ_GROUP,
    },
  }).catch((error) => {
    debugLog('about-window-error', error && error.message ? error.message : String(error));
  });
}

function buildAppMenu() {
  return Menu.buildFromTemplate([
    {
      label: 'MT-Aigis',
      submenu: [
        { label: appText('aboutMenu'), click: showAboutDialog },
        { type: 'separator' },
        { role: 'quit', label: appText('quitMenu') },
      ],
    },
  ]);
}

function appText(key, values = {}, language = effectiveLanguage()) {
  const table = APP_TEXT[language] || APP_TEXT.en;
  const template = table[key] || APP_TEXT.en[key] || key;
  return template.replace(/\{(\w+)\}/g, (_, name) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : ''
  );
}

function setUpdateState(status, messageKey, extra = {}, values = {}) {
  updateMessage = { key: messageKey, values };
  const message = appText(messageKey, values);
  updateState = {
    ...updateState,
    status,
    message,
    percent: status === 'downloading' ? values.percent : null,
    error: status === 'error' ? message : '',
    ...extra,
  };
  sendToRenderer('update:state', updateState);
  if (overlayState?.kind === 'app-update-progress') {
    const progress = updateProgressOverlayState();
    if (!progress) closeOverlay();
    else if (!updateOverlay(progress)) recoverUpdateProgress(overlayView);
  } else if (updateProgressFallback) {
    const progress = updateProgressOverlayState();
    if (progress) sendToRenderer('update:progress', progress);
    else closeUpdateProgressFallback();
  }
  debugLog('update-state', updateState);
}

function updateProgressOverlayState() {
  const { status, message, version, percent, preview } = updateState;
  const finished = ['opened', 'package-ready', 'preview-complete'].includes(status);
  const ending = status === 'opening' || finished;
  const failed = status === 'error';
  if (!ending && !failed && !['preparing', 'downloading', 'verifying'].includes(status)) return null;
  const progress = ending ? 100 : percent ?? null;
  return {
    kind: 'app-update-progress',
    language: effectiveLanguage(),
    title: appText(preview ? 'updatePreviewTitle' : 'updateProgressTitle'),
    date: version ? `v${version}` : '',
    body: message,
    closeLabel: appText(failed || finished ? 'updateProgressClose' : 'updateProgressHide'),
    progress: failed ? undefined : progress,
  };
}

function showUpdateProgress() {
  const owner = mainWindow;
  const initialState = updateState;
  const reportError = (error) => debugLog('update-overlay-error', error && error.message ? error.message : String(error));
  showOverlay(updateProgressOverlayState()).catch((error) => {
    reportError(error);
    return false;
  }).then((opened) => {
    if (!owner || mainWindow !== owner || owner.isDestroyed()) return;
    const progress = updateProgressOverlayState();
    if (opened) {
      if (overlayState?.kind !== 'app-update-progress' || updateState === initialState) return;
      if (!progress) closeOverlay();
      else if (!updateOverlay(progress)) recoverUpdateProgress(overlayView);
    } else if (!miniWindowMode) {
      showUpdateProgressFallback(progress);
    }
  }).catch(reportError);
}

function showUpdateProgressFallback(progress) {
  if (!progress) return;
  updateProgressFallback = true;
  gameViewFallbackHidden = true;
  syncGameViewVisibility();
  sendToRenderer('update:progress', progress);
}

function recoverUpdateProgress(view) {
  if (view !== overlayView || !mainWindow || mainWindow.isDestroyed()) return;
  const wasShowingProgress = overlayState?.kind === 'app-update-progress';
  if (overlayState && !wasShowingProgress) return;
  overlayState = null;
  overlayView = null;
  overlayReady = null;
  if (view) {
    const contents = view.webContents;
    mainWindow.contentView.removeChildView(view);
    if (contents && !contents.isDestroyed()) contents.close();
  }
  if (wasShowingProgress) showUpdateProgressFallback(updateProgressOverlayState());
}

function closeUpdateProgressFallback() {
  if (!updateProgressFallback) return false;
  updateProgressFallback = false;
  sendToRenderer('update:progress', null);
  gameViewFallbackHidden = false;
  syncGameViewVisibility();
  return true;
}

function updateErrorMessageKey(error, phase = 'checking') {
  if (phase === 'checking' && error?.code === 'UPDATE_MANIFEST_NOT_FOUND') {
    return 'updateCurrent';
  }
  return 'updateFailed';
}

function parseLatestManifest(source) {
  const manifest = {
    version: '',
    files: [],
  };
  let currentFile = null;
  for (const rawLine of String(source || '').split(/\r?\n/)) {
    const line = rawLine.replace(/\t/g, '  ');
    let match = line.match(/^version:\s*['"]?(.+?)['"]?\s*$/);
    if (match) {
      manifest.version = match[1].trim();
      continue;
    }
    match = line.match(/^\s*-\s+url:\s*['"]?(.+?)['"]?\s*$/);
    if (match) {
      currentFile = { url: match[1].trim(), sha512: '', size: 0 };
      manifest.files.push(currentFile);
      continue;
    }
    if (!currentFile) continue;
    match = line.match(/^\s+sha512:\s*['"]?(.+?)['"]?\s*$/);
    if (match) {
      currentFile.sha512 = match[1].trim();
      continue;
    }
    match = line.match(/^\s+size:\s*(\d+)\s*$/);
    if (match) {
      currentFile.size = Number.parseInt(match[1], 10) || 0;
    }
  }
  return manifest;
}

function compareVersions(a, b) {
  const left = String(a || '').split('.').map((item) => Number.parseInt(item, 10) || 0);
  const right = String(b || '').split('.').map((item) => Number.parseInt(item, 10) || 0);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const l = left[index] || 0;
    const r = right[index] || 0;
    if (l > r) return 1;
    if (l < r) return -1;
  }
  return 0;
}

async function fetchTextWithMeta(url) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
    headers: {
      'user-agent': CHROME_UA,
      accept: 'text/plain, text/yaml, */*',
    },
  });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    if (response.status === 404) error.code = 'UPDATE_MANIFEST_NOT_FOUND';
    throw error;
  }
  return {
    text: await response.text(),
    url: response.url || url,
  };
}

async function fetchBinary(url, signal, offset) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal,
    headers: {
      'user-agent': CHROME_UA,
      accept: 'application/octet-stream,*/*',
      'accept-encoding': 'identity',
      ...(offset ? { Range: `bytes=${offset}-` } : {}),
    },
  });
  if (response.status === 416 && offset) {
    await response.body?.cancel();
    return fetchBinary(url, signal, 0);
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    const error = new Error(`HTTP ${response.status || 0}`);
    error.retryable = response.status === 408 || response.status >= 500;
    throw error;
  }
  return response;
}

function appVersionValue() {
  return app.getVersion ? app.getVersion() : '0.0.0';
}

function pickDmgAsset(manifest) {
  if (!manifest || !Array.isArray(manifest.files)) return null;
  return manifest.files.find((item) => /\.dmg$/i.test(item.url || '')) || null;
}

function validateUpdateManifest(manifest, target = UPDATE_TARGET) {
  if (target !== 'mac-arm64') return validateDesktopManifest(manifest, target);
  if (!manifest || !isValidUpdateVersion(manifest.version)) throw new Error('invalid manifest version');
  const dmg = manifest.dmg || pickDmgAsset(manifest);
  if (!dmg) throw new Error('missing dmg');
  if (!Number.isSafeInteger(dmg.size) || dmg.size <= 0) throw new Error('invalid dmg size');
  if (typeof dmg.sha512 !== 'string' || !matchesSha512(dmg.sha512, dmg.sha512) ||
    Buffer.from(dmg.sha512, 'base64').toString('base64') !== dmg.sha512) throw new Error('invalid dmg checksum');
  const downloadUrl = resolveUpdateAssetUrl(dmg.url || dmg.downloadUrl, manifest.version);
  if (!downloadUrl || !/\.dmg$/i.test(downloadUrl)) throw new Error('invalid dmg URL');
  return {
    ...manifest,
    asset: {
      ...dmg,
      downloadUrl,
      packageType: 'dmg',
      name: `MT-Aigis-${manifest.version}.dmg`,
    },
  };
}

async function readLatestManifest() {
  const result = await fetchTextWithMeta(updateManifestUrl(UPDATE_TARGET));
  const manifest = UPDATE_TARGET === 'mac-arm64' ? parseLatestManifest(result.text) : JSON.parse(result.text);
  return validateUpdateManifest(manifest);
}

async function fetchGithubReleaseData(url) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
    headers: {
      'user-agent': CHROME_UA,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub release HTTP ${response.status}`);
  }
  return response.json();
}

async function readLatestGithubRelease(manifestVersion = '') {
  const release = await fetchGithubReleaseData(GITHUB_RELEASE_API_URL);
  return normalizeGithubRelease(release, manifestVersion, effectiveLanguage());
}

async function readLegacyUpdate() {
  const releases = await fetchGithubReleaseData(`${GITHUB_RELEASES_API_URL}?per_page=100`);
  if (!Array.isArray(releases)) throw new Error('Invalid GitHub releases list.');
  let candidate = null;
  let version = '';
  for (const release of releases) {
    if (release?.draft !== false || release.prerelease !== true || typeof release.tag_name !== 'string' ||
      !release.tag_name.startsWith('v') || !release.tag_name.endsWith(LEGACY_TAG_SUFFIX)) continue;
    const next = release.tag_name.slice(1, -LEGACY_TAG_SUFFIX.length);
    if (!isValidUpdateVersion(next) || (version && compareVersions(next, version) <= 0) ||
      !release.assets?.some?.(asset => asset.name === manifestName(UPDATE_TARGET) && asset.state === 'uploaded')) continue;
    candidate = release;
    version = next;
  }
  if (!candidate || compareVersions(version, appVersionValue()) <= 0) {
    throw Object.assign(new Error('No newer Windows x86 release.'), { code: 'UPDATE_MANIFEST_NOT_FOUND' });
  }
  const result = await fetchTextWithMeta(updateManifestUrl(UPDATE_TARGET, version));
  const manifest = validateUpdateManifest(JSON.parse(result.text));
  if (manifest.version !== version) throw new Error('Legacy release version does not match the manifest.');
  return [manifest, normalizeGithubRelease({ ...candidate, tag_name: `v${version}` }, version, effectiveLanguage())];
}

async function showUpdateNotification(release) {
  const canContinue = await waitForTelemetryConsent();
  if (!canContinue) return 'later';
  if (!mainWindow || mainWindow.isDestroyed()) return Promise.resolve('later');
  return new Promise((resolve) => {
    updatePrompt = { release, resolve, surface: 'overlay' };
    showOverlay({
      kind: 'app-update',
      language: effectiveLanguage(),
      kicker: appText('updatePromptKicker'),
      title: release.title || 'MT-Aigis',
      date: release.displayVersion || release.version || '',
      body: String(release.notes || '').trim() ? release.notes : appText('updateNotesEmpty'),
      closeLabel: appText('updatePromptLater'),
      visitLabel: appText('updatePromptDownload'),
    }).catch((error) => {
      debugLog('update-overlay-error', error && error.message ? error.message : String(error));
      return false;
    }).then((opened) => {
      if (opened || !updatePrompt || updatePrompt.release !== release) return;
      if (miniWindowMode) {
        resolveUpdatePrompt('later');
        return;
      }
      updatePrompt.surface = 'renderer';
      gameViewFallbackHidden = true;
      syncGameViewVisibility();
      sendToRenderer('update:prompt', release);
    });
  });
}

function isUpdateProgressPreview() {
  return !app.isPackaged && app.commandLine?.hasSwitch('preview-update-progress');
}

async function showSeedUpdateNotification() {
  if (isUpdateProgressPreview()) return showUpdateProgressPreview();
  try {
    await readLatestGithubRelease();
  } catch (error) {
    debugLog('github-release-check-error', error && error.message ? error.message : String(error));
  }
  const seed = getUpdateSeed(effectiveLanguage());
  setUpdateState('seed', 'updateAvailable', {
    version: seed.version,
    release: seed,
  }, { version: seed.displayVersion });
  const action = await showUpdateNotification(seed);
  setUpdateState('dev', action === 'install' ? 'updateSeedDownload' : 'updateSeedShown', {
    version: seed.version,
    release: seed,
  });
  return updateState;
}

async function showUpdateProgressPreview() {
  const wait = (duration) => new Promise((resolve) => setTimeout(resolve, duration));
  await wait(450);
  const [major, minor, patch] = appVersionValue().split('.');
  const version = `${major}.${minor}.${Number(patch) + 1}`;
  const release = {
    version,
    displayVersion: `v${version}`,
    title: appText('updatePreviewOffer', { version }),
    notes: appText('updatePreviewNotes'),
  };
  setUpdateState('available', 'updateAvailable', { version, release, preview: true }, { version: release.displayVersion });
  if (await showUpdateNotification(release) !== 'install') {
    setUpdateState('deferred', 'updateDeferred');
    return updateState;
  }
  setUpdateState('preparing', 'updatePreparing');
  showUpdateProgress();
  await wait(850);
  for (let percent = 0; percent < 100; percent += 5) {
    setUpdateState('downloading', 'updateDownloadingPercent', {}, { percent });
    await wait(750);
  }
  setUpdateState('verifying', 'updateVerifying');
  await wait(1250);
  setUpdateState('preview-complete', 'updatePreviewFinished');
  return updateState;
}

async function downloadUpdatePackage({ version, asset }) {
  const updateDir = path.join(app.getPath('downloads') || path.join(os.homedir(), 'Downloads'), 'MT-Aigis Updates');
  const key = crypto.createHash('sha256')
    .update(JSON.stringify([UPDATE_TARGET, version, asset.name, asset.size, asset.sha512])).digest('hex');
  fs.mkdirSync(updateDir, { recursive: true });
  if (path.basename(asset.name) !== asset.name || !asset.name || /^\.{1,2}$/.test(asset.name)) {
    throw new Error('invalid update path');
  }
  const downloadDir = fs.mkdtempSync(path.join(updateDir, `MT-Aigis-${version}-`));
  const finalPath = path.join(downloadDir, asset.name);
  const tempPath = path.join(downloadDir, `${key}-${process.pid}.download`);
  let received = 0;
  let retain = false;

  // Claim only an inactive task's regular file, never another client's directory.
  function recover() {
    for (const dir of fs.readdirSync(updateDir, { withFileTypes: true })) {
      if (!dir.isDirectory() || !/^MT-Aigis-\d+\.\d+\.\d+-[a-zA-Z0-9]{6}$/.test(dir.name)) continue;
      const folder = path.join(updateDir, dir.name);
      if (folder === downloadDir) continue;
      try {
        for (const name of fs.readdirSync(folder)) {
          const match = /^([a-f0-9]{64})-(\d+)\.download$/.exec(name);
          if (!match) continue;
          if (match[2] !== '0') {
            try { process.kill(Number(match[2]), 0); continue; }
            catch (error) { if (error.code !== 'ESRCH') continue; }
          }
          const file = path.join(folder, name);
          const stat = fs.lstatSync(file);
          if (!stat.isFile() || stat.nlink !== 1) continue;
          if (!stat.size || Date.now() - stat.mtimeMs > 7 * 86400000 ||
              (match[1] === key && stat.size > asset.size)) {
            fs.unlinkSync(file);
          } else if (!received && match[1] === key) {
            fs.renameSync(file, tempPath);
            received = stat.size;
          } else continue;
          fs.rmdirSync(folder);
        }
      } catch { /* A concurrent client may already have claimed this file. */ }
    }
  }

  const networkErrors = new Set([
    'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EHOSTUNREACH',
    'EHOSTDOWN', 'ENETDOWN', 'ENETRESET', 'ENETUNREACH', 'EPIPE', 'UND_ERR_SOCKET',
    'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  ]);
  async function transfer() {
    const controller = new AbortController();
    let timeout = setTimeout(() => controller.abort(), 8000);
    let stream;
    try {
      const response = await fetchBinary(asset.downloadUrl, controller.signal, received);
      clearTimeout(timeout);
      if (response.status === 206) {
        const expected = `bytes ${received}-${asset.size - 1}/${asset.size}`;
        if (response.headers.get('content-range') !== expected) throw new Error('invalid update range');
      } else if (received) {
        // A server ignoring Range returned a full response.
        fs.unlinkSync(tempPath);
        received = 0;
      }
      let flags = 'wx';
      if (received) {
        const stat = fs.lstatSync(tempPath);
        if (!stat.isFile() || stat.nlink !== 1 || stat.size !== received) throw new Error('invalid update file');
        flags = fs.constants.O_WRONLY | fs.constants.O_APPEND | (fs.constants.O_NOFOLLOW || 0);
      }
      stream = fs.createWriteStream(tempPath, { flags, mode: 0o600 });
      timeout = setTimeout(() => controller.abort(), 30000);
      let lastPercent = -1;
      let lastProgressAt = 0;
      await pipeline(
        Readable.fromWeb(response.body),
        async function* (source) {
          for await (const chunk of source) {
            clearTimeout(timeout);
            timeout = setTimeout(() => controller.abort(), 30000);
            received += chunk.length;
            if (received > asset.size) throw new Error('update size mismatch');
            const percent = Math.min(99, Math.floor((received / asset.size) * 100));
            const now = Date.now();
            if (percent !== lastPercent && (lastPercent < 0 || now - lastProgressAt >= 100)) {
              setUpdateState('downloading', 'updateDownloadingPercent', { version }, { percent });
              lastPercent = percent;
              lastProgressAt = now;
            }
            yield chunk;
          }
        },
        stream,
        { signal: controller.signal }
      );
      // A close-delimited response can end early without a stream error.
      if (received < asset.size && !response.headers.get('content-length')) {
        throw Object.assign(new Error('update size mismatch'), { retryable: true });
      }
    } catch (error) {
      controller.abort();
      clearTimeout(timeout);
      // An abort can reject the pipeline while the file is still opening.
      if (stream && !stream.closed) {
        await new Promise(resolve => {
          stream.once('close', resolve);
          stream.destroy();
        });
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  try {
    recover();
    for (let attempt = 0; received < asset.size; attempt++) {
      try {
        await transfer();
        break;
      } catch (error) {
        const code = error.cause?.code || error.code;
        if (!error.retryable && error.name !== 'AbortError' && !networkErrors.has(code)) throw error;
        const partial = fs.lstatSync(tempPath, { throwIfNoEntry: false });
        received = partial?.size || 0;
        if (partial && !received) fs.unlinkSync(tempPath);
        if (received === asset.size) break;
        if (attempt >= 3) {
          retain = received > 0 && received < asset.size;
          throw error;
        }
        await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
      }
    }
    const stat = fs.lstatSync(tempPath);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size !== asset.size || received !== asset.size) throw new Error('update size mismatch');
    setUpdateState('verifying', 'updateVerifying');
    const digest = crypto.createHash('sha512');
    const verificationStream = fs.createReadStream(tempPath);
    for await (const chunk of verificationStream) digest.update(chunk);
    if (!matchesSha512(digest.digest('base64'), asset.sha512)) {
      throw new Error('update checksum mismatch');
    }
    if (asset.packageType === 'appimage') fs.chmodSync(tempPath, 0o700);
    fs.renameSync(tempPath, finalPath);
    if (asset.packageType === 'exe') await verifyWindowsInstaller(finalPath);
    return finalPath;
  } catch (error) {
    if (retain) {
      try { fs.renameSync(tempPath, path.join(downloadDir, `${key}-0.download`)); }
      catch { /* Keep the process-owned partial for recovery after restart. */ }
    } else {
      try { fs.rmSync(downloadDir, { recursive: true, force: true }); } catch {}
    }
    throw error;
  }
}

async function finishUpdateDownload(installerPath, packageType) {
  if (packageType === 'deb' || packageType === 'pacman' || packageType === 'appimage') {
    shell.showItemInFolder(installerPath);
    setUpdateState('package-ready', packageType === 'appimage' ? 'updateAppImageReady' : 'updatePackageReady', {}, { file: path.basename(installerPath) });
    return updateState;
  }
  setUpdateState('opening', 'updateOpening');
  await flushSessionData('update-install');
  const result = await shell.openPath(installerPath);
  if (result) throw new Error(result);
  setUpdateState('opened', 'updateOpened');
  setTimeout(() => app.quit(), 600);
  return updateState;
}

function setupAutoUpdater() {
  return true;
}

function checkForUpdates() {
  if (updateDownloadTask) return updateDownloadTask;
  if (app.isPackaged && (!UPDATE_TARGET || (UPDATE_TARGET === 'win-ia32' && !legacyUpdatesAvailable()))) {
    setUpdateState('unavailable', UPDATE_TARGET ? 'updateLegacyArchived' : 'updateUnsupported');
    return Promise.resolve(updateState);
  }
  setUpdateState('checking', 'updateChecking', { version: '', release: null, preview: false });
  if (!app.isPackaged) {
    updateDownloadTask = showSeedUpdateNotification()
      .finally(() => {
        updateDownloadTask = null;
      });
    return updateDownloadTask;
  }

  const check = UPDATE_TARGET === 'win-ia32' ? readLegacyUpdate() : Promise.all([
    readLatestManifest(),
    readLatestGithubRelease().catch((error) => {
      debugLog('github-release-check-error', error && error.message ? error.message : String(error));
      return null;
    }),
  ]);
  updateDownloadTask = check.then(async ([manifest, githubRelease]) => {
      if (compareVersions(manifest.version, appVersionValue()) <= 0) {
        setUpdateState('current', 'updateCurrent', { version: '', release: null });
        return updateState;
      }
      const release = githubRelease && compareVersions(githubRelease.version, manifest.version) === 0
        ? { ...githubRelease, version: manifest.version }
        : normalizeGithubRelease({}, manifest.version);
      setUpdateState('available', 'updateAvailable', {
        version: manifest.version,
        release,
      }, { version: release.displayVersion });
      const action = await showUpdateNotification(release);
      if (action === 'install') {
        setUpdateState('preparing', 'updatePreparing');
        showUpdateProgress();
        const downloaded = await downloadUpdatePackage(manifest);
        return finishUpdateDownload(downloaded, manifest.asset.packageType);
      }
      setUpdateState('deferred', 'updateDeferred', {
        version: manifest.version,
        release,
      });
      return updateState;
    })
    .catch((error) => {
      debugLog('update-error', error.code || error.name);
      const messageKey = updateErrorMessageKey(error, updateState.status);
      const status = messageKey === 'updateCurrent' ? 'current' : 'error';
      setUpdateState(status, messageKey, {
        version: '',
        release: null,
      });
      return updateState;
    })
    .finally(() => {
      updateDownloadTask = null;
    });
  return updateDownloadTask;
}

function isGameContentFrame(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === 'osapi.dmm.com' ||
      host === 'osapi.dmm.co.jp' ||
      host === 'drc1bk94f7rq8.cloudfront.net' ||
      host.endsWith('.millennium-war.net') ||
      host === 'millennium-war.net'
    );
  } catch {
    return false;
  }
}

function isPlayableGameFrame(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    return (
      (
        host === 'drc1bk94f7rq8.cloudfront.net' ||
        host.endsWith('.millennium-war.net') ||
        host === 'millennium-war.net'
      ) &&
      /\/aigis(?:_[a-z0-9-]+)?\.html?$/.test(pathname)
    );
  } catch {
    return false;
  }
}

function windowSizeForDisplay({ width, height }) {
  return {
    width: Math.min(WINDOW_W, width),
    height: Math.min(WINDOW_H, height),
    minWidth: Math.min(MIN_WINDOW_W, width),
    minHeight: Math.min(MIN_WINDOW_H, height),
  };
}

function updateDesktopWindowMinimum() {
  if (!mainWindow || mainWindow.isDestroyed() || miniWindowMode || miniWindowTask) return;
  const { workAreaSize } = screen.getDisplayMatching(mainWindow.getBounds());
  const { minWidth, minHeight } = windowSizeForDisplay(workAreaSize);
  const [width, height] = mainWindow.getMinimumSize();
  if (width !== minWidth || height !== minHeight) mainWindow.setMinimumSize(minWidth, minHeight);
}

function trackWindowVisibility(window) {
  // Native visibility still pauses polling when the page reports "visible".
  let lastVisible;
  function sync() {
    if (window.isDestroyed() || window.webContents.isDestroyed()) return;
    const visible = window.isVisible() && !window.isMinimized();
    if (visible === lastVisible) return;
    lastVisible = visible;
    window.webContents.send('window:visibility', visible);
  }
  function onReveal() {
    sync();
    // Some window managers signal restore before updating the minimized flag.
    if (lastVisible === false) setImmediate(sync);
  }
  for (const event of ['hide', 'minimize', 'focus']) window.on(event, sync);
  for (const event of ['show', 'restore']) window.on(event, onReveal);
  if (IS_MAC) {
    let repaintTimer = null;
    function cancelRepaint() {
      clearTimeout(repaintTimer);
      repaintTimer = null;
    }
    window.on('minimize', () => {
      if (repaintTimer !== null) return;
      // Let macOS finish hiding the window before asking Chromium to paint
      // the shell again. Doing this during hide leaves the Dock snapshot blank.
      repaintTimer = setTimeout(() => {
        repaintTimer = null;
        if (window.isDestroyed() || !window.isMinimized() || window.webContents.isDestroyed()) return;
        window.webContents.setBackgroundThrottling(true);
        window.webContents.setBackgroundThrottling(false);
      }, 250);
    });
    for (const event of ['restore', 'show', 'close', 'closed']) window.on(event, cancelRepaint);
  }
  window.webContents.on('did-finish-load', () => {
    lastVisible = undefined;
    sync();
    // Keep the UI drawing alongside the game throughout macOS Dock animations.
    if (IS_MAC) window.webContents.setBackgroundThrottling(false);
  });
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  applyPreferredAppearance();
  resetGameContent();
  gameViewLoadingMasked = isGameUrl(getHomeUrl());
  gameViewFallbackHidden = normalizeTelemetryConsent(currentConfig.telemetry.consent) === null;
  debugLog('runtime', {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    arch: process.arch,
  });
  mainWindow = new BrowserWindow({
    ...windowSizeForDisplay(screen.getPrimaryDisplay().workAreaSize),
    title: PRODUCT_NAME,
    icon: path.join(__dirname, 'resources', 'icon.png'),
    backgroundColor: gameFillColor(),
    acceptFirstMouse: IS_MAC,
    show: false,
    ...NATIVE_TITLE_BAR,
    ...(!IS_MAC && { titleBarStyle: 'hidden', titleBarOverlay: desktopTitleBarOverlay() }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
    },
  });
  if (DESKTOP.alwaysOnTop) mainWindow.setAlwaysOnTop(!!currentConfig.view.alwaysOnTop);

  trackWindowVisibility(mainWindow);
  mainWindow.once('closed', () => {
    stopContinuousTranslation();
    resetTranslations();
  });
  mainWindow.loadURL(MAIN_WINDOW_URL);
  mainWindow.once('ready-to-show', () => {
    updateLayout(false);
    mainWindow.show();
    mainWindow.focus();
  });
  mainWindow.on('resize', applyPreferredAppearance);
  mainWindow.on('resize', updateLayout);
  mainWindow.on('move', updateDesktopWindowMinimum);
  for (const event of ['enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize', 'restore', 'show']) {
    mainWindow.on(event, applyPreferredAppearance);
  }
  mainWindow.on('blur', () => stopGameClicker(true));
  mainWindow.on('focus', () => {
    if (miniWindowMode && overlayState) overlayView?.webContents.focus();
    syncGameClicker();
  });
  mainWindow.on('hide', () => {
    screenSession?.pause();
    stopUnitScroll();
    if (miniWindowMode) stopGameClicker();
  });
  mainWindow.on('minimize', () => {
    screenSession?.pause();
    stopUnitScroll();
    if (miniWindowMode) stopGameClicker();
    if (sidebarTransitionActive) updateLayout(false);
  });
  for (const eventName of ['restore', 'show']) {
    mainWindow.on(eventName, () => updateLayout(false, eventName));
  }
  for (const eventName of [
    'resized',
    'maximize',
    'unmaximize',
    'enter-full-screen',
    'leave-full-screen',
  ]) {
    mainWindow.on(eventName, () => updateLayout(false));
  }
  if (IS_MAC) mainWindow.webContents.on('before-input-event', (event, input) => {
    forwardNativeEditShortcut(mainWindow.webContents, event, input);
  });
  const window = mainWindow;
  let closeFlushed = false;
  let closing = false;
  mainWindow.on('close', (event) => {
    if (quitFlushComplete || closeFlushed) return;
    event.preventDefault();
    if (quitAfterFlush || closing) return;
    if (miniWindowMode) {
      closeMiniWindow();
      return;
    }
    closing = true;
    flushSessionData('window-close').finally(() => {
      closeFlushed = true;
      if (!quitAfterFlush && !window.isDestroyed()) window.close();
    });
  });
  mainWindow.on('closed', () => {
    miniWindowMode?.controls.dispose();
    miniWindowMode = null;
    miniWindowTask = null;
    gameBackgroundActivity?.dispose();
    gameBackgroundActivity = null;
    stopAnonymousUsageForWindow();
    resolveTelemetryConsentWaiters(false);
    resetGameContent();
    cancelSidebarTransition();
    sidebarTransitionActive = false;
    sidebarCollapsed = !!currentConfig.view.sidebarCollapsed;
    if (layoutPresentationTimer) clearTimeout(layoutPresentationTimer);
    layoutPresentationTimer = null;
    gameViewAttached = false;
    if (updatePrompt) {
      updatePrompt.resolve('later');
      updatePrompt = null;
    }
    updateProgressFallback = false;
    if (gameView && !gameView.webContents.isDestroyed()) {
      gameView.webContents.close();
    }
    if (overlayView && !overlayView.webContents.isDestroyed()) {
      overlayView.webContents.close();
    }
    mainWindow = null;
    gameView = null;
    overlayView = null;
    overlayReady = null;
    overlayState = null;
    applyPreferredAppearance();
  });

  createGameView();
  ensureOverlayView();
  prepareAnonymousUsageForWindow();
}

function canOpenMiniWindow() {
  if (!DESKTOP.miniWindow || !mainWindow || mainWindow.isDestroyed() ||
    !gameView || gameView.webContents.isDestroyed() || gameViewFallbackHidden ||
    overlayState || updatePrompt || clickerWarningTask || sidebarTransitionActive || quitAfterFlush) return false;
  if (gameViewLoadingMasked) return store.getStatus().healthy;
  const url = gameView.webContents.getURL();
  // Windows and X11 reuse the same web view even on login and custom pages.
  return DESKTOP.platform === 'darwin' ? gameContentReady && isGameUrl(url) : isWebUrl(url);
}

function setMiniWindowFullScreen(window, enabled) {
  if (window.isFullScreen() === enabled) return Promise.resolve(true);
  return new Promise((resolve, reject) => {
    const event = enabled ? 'enter-full-screen' : 'leave-full-screen';
    const completed = () => finish(true);
    const cancelled = () => finish(false);
    const timer = setTimeout(cancelled, 3000);
    function finish(result, error) {
      clearTimeout(timer);
      window.removeListener(event, completed);
      window.removeListener('closed', cancelled);
      if (error) reject(error);
      else resolve(result);
    }
    window.once(event, completed);
    window.once('closed', cancelled);
    try {
      window.setFullScreen(enabled);
    } catch (error) {
      finish(false, error);
    }
  });
}

function runMiniWindowTask(action) {
  const task = Promise.resolve().then(action).catch((error) => {
    debugLog('mini-window-error', error.message);
    return false;
  });
  miniWindowTask = task;
  return task.finally(() => {
    if (miniWindowTask === task) miniWindowTask = null;
  });
}

function restoreMiniWindowBounds(window, mode) {
  if (window.isMaximized()) window.unmaximize();
  if (DESKTOP.miniOpacity) window.setOpacity(mode.opacity);
  window.setMinimumSize(...mode.minimumSize);
  window.setBounds(mode.bounds);
  if (mode.maximized && !mode.fullScreen) window.maximize();
  updateLayout(false);
}

function closeMiniWindow() {
  if (miniWindowTask) return miniWindowTask;
  if (!miniWindowMode || !mainWindow || mainWindow.isDestroyed()) return Promise.resolve(false);
  const window = mainWindow;
  const mode = miniWindowMode;
  return runMiniWindowTask(async () => {
    if (window !== mainWindow || window.isDestroyed() || quitAfterFlush) return false;
    const windowed = await setMiniWindowFullScreen(window, false);
    if (!windowed || window !== mainWindow || window.isDestroyed() || quitAfterFlush) return false;
    miniWindowMode = null;
    mode.controls.dispose();
    stopGameClicker(true);
    sendToRenderer('window:mini:state', null);
    restoreMiniWindowBounds(window, mode);
    window.show();
    const contents = (overlayState ? overlayView : gameView)?.webContents;
    if (contents && !contents.isDestroyed()) contents.focus();
    return mode.fullScreen ? setMiniWindowFullScreen(window, true) : true;
  });
}

function openMiniWindow() {
  if (miniWindowMode) return Promise.resolve(true);
  if (miniWindowTask) return miniWindowTask;
  if (!canOpenMiniWindow()) return Promise.resolve(false);
  const window = mainWindow;
  const view = gameView;
  return runMiniWindowTask(() => enterMiniWindow(window, view));
}

async function enterMiniWindow(window, view) {
  if (window !== mainWindow || view !== gameView || !canOpenMiniWindow()) return false;
  const mode = {
    bounds: window.getNormalBounds(),
    minimumSize: window.getMinimumSize(),
    opacity: DESKTOP.miniOpacity ? window.getOpacity() : 1,
    fullScreen: window.isFullScreen(),
    maximized: window.isMaximized(),
  };
  const { workArea } = screen.getDisplayMatching(window.getBounds());
  if (mode.fullScreen) {
    const leftFullScreen = await setMiniWindowFullScreen(window, false);
    if (window !== mainWindow || window.isDestroyed() || quitAfterFlush) return false;
    if (!leftFullScreen || view !== gameView || !canOpenMiniWindow()) {
      window.setFullScreen(true);
      return false;
    }
  }
  try {
    stopGameClicker(true);
    mode.controls = createMiniWindowControls(
      window, screen, currentConfig.view.miniWindowRevealOnHover, view.webContents, miniWindowOpacity, DESKTOP
    );
    miniWindowMode = mode;
    screenSession?.pause();
    if (DESKTOP.miniOpacity) window.setOpacity(miniWindowOpacity / 100);
    sendToRenderer('window:mini:state', { ...mode.controls.update(), desktop: DESKTOP });
    if (window.isMaximized()) window.unmaximize();
    const outer = window.getBounds();
    const content = window.getContentBounds();
    const frameWidth = Math.max(0, outer.width - content.width);
    const frameHeight = Math.max(0, outer.height - content.height);
    const size = gameContentSize || { width: 960, height: 640 };
    const width = Math.max(1, Math.min(480, workArea.width - frameWidth));
    const height = Math.max(1, Math.min(TOP_BAR_H + Math.round(width * size.height / size.width), workArea.height - frameHeight));
    window.setMinimumSize(Math.min(width, 320), Math.min(height, TOP_BAR_H + 180));
    window.setContentBounds({
      x: workArea.x + Math.floor((workArea.width - width - frameWidth) / 2) + content.x - outer.x,
      y: workArea.y + Math.floor((workArea.height - height - frameHeight) / 2) + content.y - outer.y,
      width,
      height,
    });
    updateLayout(false);
    if (!gameViewLoadingMasked && window.isFocused()) view.webContents.focus();
    return true;
  } catch (error) {
    miniWindowMode = null;
    mode.controls?.dispose();
    if (window === mainWindow && !window.isDestroyed()) {
      sendToRenderer('window:mini:state', null);
      restoreMiniWindowBounds(window, mode);
      if (mode.fullScreen && !quitAfterFlush) window.setFullScreen(true);
    }
    throw error;
  }
}

function createGameView() {
  gameView = new WebContentsView({
    webPreferences: {
      partition: temporaryProfile || !store.getStatus().healthy ? TEMPORARY_VIEW_PARTITION : VIEW_PARTITION,
      preload: path.join(__dirname, 'resources', 'dmm-autofill-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: true,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  focusSource = loadResource('game-focus.js');
  scrollSource = loadResource('game-scroll.js');
  containerFocusSource = loadResource('game-container-focus.js');
  gameClickerSource = loadResource('game-clicker.js');

  mainWindow.contentView.addChildView(gameView);
  gameViewAttached = true;
  syncGameViewVisibility();
  gameView.webContents.setUserAgent(CHROME_UA);
  gameView.webContents.setBackgroundThrottling(false);
  gameBackgroundActivity = installGameBackgroundActivity(mainWindow, gameView.webContents, {
    setFrameLimit(enabled) {
      forEachGameFrame(frame => {
        if (!frame.isDestroyed() && !frame.detached && isPlayableGameFrame(frame.url)) {
          frame.send('game:frame-limit', enabled);
        }
      });
    },
    isGameUrl,
    onError: error => debugLog('game-background-error', error.message),
  });
  gameView.setBackgroundColor(gameFillColor());
  const contents = gameView.webContents;
  contents.on('dom-ready', () => {
    // Match late DMM promotions only while game-focus.js isolates the game.
    // Chromium tracks insertions without keeping the startup observer alive.
    const campaignStyle = isGameUrl(contents.getURL()) ? `
      html[data-mt-aigis-style] ul[class*="_widgetContainer_"]:has([data-gtm-creative-id]):not(:has(#game_frame)) {
        display: none !important;
      }
    ` : '';
    contents.insertCSS(`
      ${campaignStyle}
      :not(input):not(textarea):not([contenteditable="true"]) {
        user-select: none !important;
        -webkit-user-select: none !important;
        -webkit-touch-callout: none !important;
      }
      input,
      textarea,
      [contenteditable="true"] {
        user-select: text !important;
        -webkit-user-select: text !important;
        -webkit-touch-callout: default !important;
      }
      ::selection { background: Highlight !important; color: HighlightText !important; }
    `).catch(error => debugLog('game-selection-style-error', error.message));
  });

  gameView.webContents.on('did-frame-finish-load', (event, isMainFrame, frameProcessId, frameRoutingId) => {
    try {
      const view = gameView;
      const epoch = gameContentEpoch;
      const frames = [
        gameView.webContents.mainFrame,
        ...gameView.webContents.mainFrame.framesInSubtree,
      ];
      const frame = isMainFrame
        ? gameView.webContents.mainFrame
        : frames.find((candidate) =>
          candidate.processId === frameProcessId && candidate.routingId === frameRoutingId
        );
      const adapterTask = installGameFrameAdapter(frame);
      if (frame && isPlayableGameFrame(frame.url)) {
        if (mainWindow.isMinimized()) frame.send('game:frame-limit', true);
        adapterTask.finally(() => {
          if (gameView === view && gameContentEpoch === epoch) markGameContentReady();
        });
      }
    } catch (_) {}
  });

  gameView.webContents.on('did-start-navigation', (details, url, isInPlace, isMainFrame) => {
    if (details.isMainFrame || isMainFrame || clickerFrames.has(details.frame) || isPlayableGameFrame(details.url)) {
      screenSession?.clearHistory();
      screenSession?.pause();
      cancelTranslation('screenshot');
      if (overlayState?.kind === 'game-translation') closeOverlay();
    }
    if (!details.isMainFrame && !details.isSameDocument &&
      (isPlayableGameFrame(details.url) || clickerFrames.has(details.frame))) {
      stopGameClicker(true);
      clickerFrames.clear();
      if (clickerWarningAbort) clickerWarningAbort.abort();
    }
    if (!isMainFrame || isInPlace) return;
    resetGameContent();
    gameViewLoadingMasked = isGameUrl(url);
    syncGameViewVisibility();
  });

  gameView.webContents.setZoomFactor(1);
  const gameSession = gameView.webContents.session;
  if (!gameSession.getPreloadScripts().some(script => script.id === 'mt-aigis-audio')) {
    gameSession.registerPreloadScript({
      id: 'mt-aigis-audio', type: 'frame',
      filePath: path.join(__dirname, 'resources', 'game-audio-preload.js'),
    });
  }
  gameSession.setUserAgent(CHROME_UA, 'ja');
  gameSession.setPermissionRequestHandler((_, __, callback) => callback(false));
  initializeGameProxyBlock(gameSession);
  gameSession.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, (details, callback) => {
    details.requestHeaders['Accept-Language'] = 'ja,en-US;q=0.9,en;q=0.8';
    delete details.requestHeaders['X-Requested-With'];
    callback({ requestHeaders: details.requestHeaders });
  });
  const sessionLogUrls = [
    'https://play.games.dmm.com/*',
    'https://play.games.dmm.co.jp/*',
    'https://artemis.games.dmm.com/*',
    'https://artemis.games.dmm.co.jp/*',
    'https://accounts.dmm.com/*',
    'https://accounts.dmm.co.jp/*',
  ];
  gameSession.webRequest.onCompleted({ urls: sessionLogUrls }, (details) => {
    if (details.resourceType === 'mainFrame' || details.url.includes('artemis.games.dmm.')) {
      debugLog('request-completed', {
        statusCode: details.statusCode,
        method: details.method,
        url: details.url,
        resourceType: details.resourceType,
      });
    }
    if (
      details.statusCode === 200 &&
      details.url.includes('/member/pc/init-game-frame/aigis')
    ) {
      navigationMode = 'game';
      scheduleSessionFlush('game-ready');
    }
  });
  gameSession.webRequest.onErrorOccurred({ urls: sessionLogUrls }, (details) => {
    debugLog('request-error', {
      error: details.error,
      method: details.method,
      url: details.url,
      resourceType: details.resourceType,
    });
  });
  observeAuthCookies(gameSession);
  getCacheStats()
    .then((stats) => debugLog('cache-ready', { bytes: stats.diskBytes, path: USER_DATA }))
    .catch(() => {});

  attachNavigationHandlers();
  gameView.webContents.on('blur', () => {
    stopUnitScroll('game');
    releaseGameClickerKey();
  });
  gameView.webContents.on('before-mouse-event', handleUnitScrollMouse);
  contents.on('before-mouse-event', (event, mouse) => {
    // Both ordinary clicks and clicks forwarded from the overlay arrive here.
    if (event.defaultPrevented || mouse.button !== 'left' ||
        (mouse.type !== 'mouseDown' && mouse.type !== 'mouseUp')) return;
    if (gameView?.webContents !== contents || overlayState) return;
    // Advancing a story changes its canvas without changing URL or epoch.
    if (!screenSession) {
      if (mouse.type === 'mouseDown') cancelTranslation('screenshot');
    } else if (canTranslateScreen()) screenSession.mouse(mouse);
  });
  gameView.webContents.on('before-input-event', (event, input) => {
    handleUnitScrollKey(input);
    handleGameClickerKey(input);
    if (IS_MAC) forwardNativeEditShortcut(gameView.webContents, event, input);
    handleBeforeInputEvent(event, input);
  });
  updateLayout(false);
  gameSessionStartup = initializeGameSession();
}

async function initializeGameSession() {
  const view = gameView;
  if (gameProxyTask) await gameProxyTask.catch(() => {});
  if (!view || view !== gameView || view.webContents.isDestroyed()) return false;
  if (!store.getStatus().healthy || gameProxyChange) {
    sendToRenderer('browser:error');
    return false;
  }
  try {
    if (!await applyProxySettings()) return false;
  } catch (error) {
    debugLog('proxy-init-error', error.code || error.name);
    if (!view || view !== gameView) return false;
    if (gameProxyBlocked) {
      sendToRenderer('browser:error');
      return false;
    }
  }
  return startGameSession(view);
}

async function startGameSession(view) {
  if (!view || view !== gameView || view.webContents.isDestroyed() || gameProxyBlocked) return false;
  preconnectGameOrigins();
  await restoreAuthCookies();
  if (view !== gameView || view.webContents.isDestroyed() || gameProxyBlocked) return false;
  loadDirectGame('startup');
  return true;
}

function preconnectGameOrigins() {
  if (!gameView || gameView.webContents.isDestroyed()) return;
  const targetUrl = getHomeUrl();
  if (!isGameUrl(targetUrl)) return;

  const target = new URL(targetUrl);
  const dmmDomain = target.hostname.endsWith('.dmm.co.jp') ? 'dmm.co.jp' : 'dmm.com';
  const origins = [
    target.origin,
    `https://accounts.${dmmDomain}`,
    `https://artemis.games.${dmmDomain}`,
    `https://osapi.${dmmDomain}`,
    'https://drc1bk94f7rq8.cloudfront.net',
  ];

  for (const url of origins) {
    try {
      gameView.webContents.session.preconnect({ url, numSockets: 1 });
    } catch (error) {
      debugLog('game-preconnect-error', {
        url,
        error: error && error.message ? error.message : String(error),
      });
    }
  }
  debugLog('game-preconnect', { origins });
}

function normalizeTelemetryConsent(value) {
  return typeof value === 'boolean' ? value : null;
}

function getPublicTelemetryState(clientState = anonymousUsage.getState()) {
  const consent = normalizeTelemetryConsent(currentConfig.telemetry.consent);
  return {
    consent,
    configured: !!clientState.configured,
    status: consent === null
      ? 'pending'
      : consent
        ? clientState.status
        : 'disabled',
    stats: consent && clientState.stats ? { ...clientState.stats } : null,
  };
}

function ensureTelemetryInstallationId() {
  if (isValidInstallationId(currentConfig.telemetry.installationId)) return false;
  currentConfig.telemetry.installationId = createInstallationId();
  return true;
}

function clearTelemetryStartFallback() {
  if (telemetryStartFallbackTimer) clearTimeout(telemetryStartFallbackTimer);
  telemetryStartFallbackTimer = null;
}

function startAnonymousUsage(initialDelayMs = 0) {
  if (
    currentConfig.telemetry.consent !== true ||
    !mainWindow ||
    mainWindow.isDestroyed()
  ) return anonymousUsage.getState();
  if (ensureTelemetryInstallationId()) store.save(currentConfig);
  clearTelemetryStartFallback();
  return anonymousUsage.start(initialDelayMs);
}

function prepareAnonymousUsageForWindow() {
  clearTelemetryStartFallback();
  if (currentConfig.telemetry.consent !== true) {
    anonymousUsage.stop();
    return;
  }
  if (gameContentReady) {
    startAnonymousUsage(0);
    return;
  }
  telemetryStartFallbackTimer = setTimeout(() => {
    telemetryStartFallbackTimer = null;
    startAnonymousUsage(0);
  }, TELEMETRY_START_FALLBACK_MS);
  if (typeof telemetryStartFallbackTimer.unref === 'function') {
    telemetryStartFallbackTimer.unref();
  }
}

function stopAnonymousUsageForWindow() {
  clearTelemetryStartFallback();
  anonymousUsage.stop();
}

function waitForTelemetryConsent() {
  if (normalizeTelemetryConsent(currentConfig.telemetry.consent) !== null) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => telemetryConsentWaiters.add(resolve));
}

function resolveTelemetryConsentWaiters(canContinue = true) {
  for (const resolve of telemetryConsentWaiters) resolve(canContinue);
  telemetryConsentWaiters.clear();
}

function setTelemetryConsent(allowed) {
  currentConfig.telemetry.consent = allowed === true;
  if (currentConfig.telemetry.consent) {
    ensureTelemetryInstallationId();
  }
  store.save(currentConfig);
  if (currentConfig.telemetry.consent) prepareAnonymousUsageForWindow();
  else stopAnonymousUsageForWindow();
  gameViewFallbackHidden = false;
  syncGameViewVisibility();
  resolveTelemetryConsentWaiters(true);
  const state = getPublicTelemetryState();
  sendToRenderer('telemetry:state', state);
  return state;
}

function normalizeConfig(rawConfig) {
  const base = defaultConfig();
  const source = rawConfig || {};
  const translation = source.translation && typeof source.translation === 'object'
    && !Array.isArray(source.translation) ? source.translation : {};
  const clicker = source.clicker || {};
  const cps = Number(clicker.cps);
  const storyKey = isClickerKeyCode(clicker.keyCode) ? clicker.keyCode : base.clicker.keyCode;
  const unitScroll = source.unitScroll || {};
  // Earlier versions allowed either A or D as the story shortcut. Keep that binding.
  const reserved = new Set([storyKey]);
  function unitKey(field) {
    const code = unitScroll[field];
    if (code === null) return null;
    const key = isClickerKeyCode(code) ? code : base.unitScroll[field];
    if (reserved.has(key)) return null;
    reserved.add(key);
    return key;
  }
  const cleanSource = { ...source };
  delete cleanSource.launchUrl;
  delete cleanSource.storage;
  return {
    ...base,
    ...cleanSource,
    translation: {
      ...base.translation,
      endpoint: typeof translation.endpoint === 'string' ? translation.endpoint : '',
      model: typeof translation.model === 'string' ? translation.model : '',
      apiKey: typeof translation.apiKey === 'string' ? translation.apiKey : '',
      autoNews: translation.autoNews === true,
      localOcr: translation.localOcr !== false,
      continuous: translation.continuous === true,
    },
    proxy: source.proxy?.enabled ? { ...source.proxy } : {
      ...base.proxy,
      ...(source.proxy || {}),
    },
    view: {
      ...(base.view || {}),
      ...(source.view || {}),
      zoomFactor: normalizeZoomFactor(source.view && source.view.zoomFactor),
      scrollLevel: normalizeScrollLevel(source.view && source.view.scrollLevel),
      scrollMode: normalizeScrollMode(source.view?.scrollMode),
      language: normalizeLanguage(source.view && source.view.language),
      themeSource: normalizeThemeSource(source.view?.themeSource),
      darkFullscreen: source.view?.darkFullscreen !== false,
      customUrl: normalizeCustomUrl(source.view && source.view.customUrl) || '',
      alwaysOnTop: !!(source.view && source.view.alwaysOnTop),
      audioVolume: normalizeAudioVolume(source.view && source.view.audioVolume),
      miniWindowRevealOnHover: typeof source.view?.miniWindowRevealOnHover === 'boolean'
        ? source.view.miniWindowRevealOnHover : base.view.miniWindowRevealOnHover,
    },
    session: {
      ...base.session,
      ...(source.session || {}),
      cookies: Array.isArray(source.session && source.session.cookies)
        ? source.session.cookies
        : [],
    },
    clicker: {
      enabled: clicker.enabled !== false,
      cps: Number.isFinite(cps) ? Math.max(1, Math.min(10, Math.round(cps))) : 10,
      keyCode: storyKey,
      acknowledged: clicker.acknowledged === true,
    },
    unitScroll: {
      enabled: unitScroll.enabled !== false,
      leftKeyCode: unitKey('leftKeyCode'),
      rightKeyCode: unitKey('rightKeyCode'),
    },
    telemetry: {
      ...base.telemetry,
      ...(source.telemetry || {}),
      consent: normalizeTelemetryConsent(source.telemetry && source.telemetry.consent),
      installationId: isValidInstallationId(source.telemetry && source.telemetry.installationId)
        ? source.telemetry.installationId
        : '',
    },
  };
}

function isClickerKeyCode(code) {
  return typeof code === 'string' && /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2]))$/.test(code);
}

function normalizeThemeSource(value) {
  return value === 'light' || value === 'dark' ? value : 'system';
}

function normalizeAudioVolume(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, Math.round(value))) : 100;
}

function normalizeZoomFactor(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(numeric.toFixed(2))));
}

function normalizeScrollLevel(value) {
  const numeric = Math.round(Number(value));
  if (!Number.isFinite(numeric)) return 5;
  return Math.min(5, Math.max(1, numeric));
}

function normalizeLanguage(value) {
  return ['auto', 'zh', 'zh-Hant', 'en', 'ja'].includes(value) ? value : 'auto';
}

function languageFromLocale(value) {
  try {
    const locale = new Intl.Locale(String(value || '').replace(/_/g, '-'));
    if (locale.language === 'zh') {
      return locale.maximize().script === 'Hant' ? 'zh-Hant' : 'zh';
    }
    if (['en', 'ja'].includes(locale.language)) return locale.language;
  } catch {}
  return '';
}

function effectiveLanguage() {
  const configured = normalizeLanguage(currentConfig.view && currentConfig.view.language);
  if (configured !== 'auto') return configured;
  for (const locale of app.getPreferredSystemLanguages()) {
    const language = languageFromLocale(locale);
    if (language) return language;
  }
  return languageFromLocale(app.getLocale()) || 'en';
}

function normalizeOverlayState(payload, previous) {
  const source = payload || {};
  const kind = source.kind || (previous && previous.kind) || '';
  if (kind === 'game-translation') {
    // Built in the main process only. Keep the native overlay bounded even if a
    // future caller accidentally passes untrusted provider output here.
    const image = typeof source.image === 'string' &&
      /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(source.image) && source.image.length <= 32 * 1024 * 1024
      ? source.image : '';
    const aspect = Number(source.aspect);
    function rectangle(box) {
      if (!box) return null;
      const values = [box.x, box.y, box.width, box.height].map(Number);
      const [x, y, width, height] = values;
      if (!values.every(Number.isFinite) || x < 0 || y < 0 || x >= 1 || y >= 1 ||
          width <= 0 || height <= 0) return null;
      return { x, y, width: Math.min(width, 1 - x), height: Math.min(height, 1 - y) };
    }
    let remainingRegions = 256;
    const lines = Array.isArray(source.lines) ? source.lines.slice(0, 256).flatMap(line => {
      if (!line || typeof line.text !== 'string') return [];
      const box = rectangle(line);
      const text = line.text.trim().slice(0, 4000);
      if (!text || !box) return [];
      if ((line.role === 'dialogue' || line.role === 'speaker') && Array.isArray(line.regions) &&
          line.regions.length && line.regions.length <= remainingRegions) {
        const regions = line.regions.map(rectangle);
        if (regions.every(r => r && r.x >= box.x && r.y >= box.y &&
            r.x + r.width <= box.x + box.width + Number.EPSILON &&
            r.y + r.height <= box.y + box.height + Number.EPSILON)) {
          remainingRegions -= regions.length;
          return [{ text, ...box, role: line.role, regions }];
        }
      }
      return [{ text, ...box }];
    }) : [];
    if (!image || !(aspect >= 0.1 && aspect <= 10) || !lines.length) return null;
    return { kind, image, aspect, lines, geometry: source.geometry,
      title: appText('translateScreen'), closeLabel: appText('updateProgressClose'), language: effectiveLanguage() };
  }
  if (!['game-news', 'app-update', 'app-update-progress', 'clicker-consent'].includes(kind)) return null;
  const base = previous && previous.kind === kind ? previous : {};
  const text = (key, limit) => String(
    Object.prototype.hasOwnProperty.call(source, key) ? source[key] : base[key] || ''
  ).slice(0, limit);
  return {
    kind,
    language: ['zh', 'zh-Hant', 'en', 'ja'].includes(source.language) ? source.language : base.language || 'zh',
    kicker: text('kicker', 80),
    title: text('title', 500),
    date: text('date', 80),
    body: text('body', 12000),
    bilingual: kind === 'game-news' && source.bilingual === true,
    translatedBody: kind === 'game-news' ? text('translatedBody', 12000) : '',
    closeLabel: text('closeLabel', 80),
    visitLabel: text('visitLabel', 80),
    progress: kind === 'app-update-progress' ? source.progress : undefined,
    url: kind === 'game-news' ? trustedGameNewsUrl(
      Object.prototype.hasOwnProperty.call(source, 'url') ? source.url : base.url
    ) : '',
  };
}

function isUpdateOverlay(kind) {
  return kind === 'app-update' || kind === 'app-update-progress';
}

let translationClient = null;
let screenSession = null;
let translationPress = null;
const translationTasks = new Map();

function cancelTranslation(kind) {
  const task = translationTasks.get(kind);
  if (!task) return;
  translationTasks.delete(kind);
  task.controller.abort();
}

function resetTranslations() {
  if (translationClient) screenSession?.clearHistory();
  for (const kind of translationTasks.keys()) cancelTranslation(kind);
  translationClient = null;
  if (overlayState?.kind === 'game-translation') closeOverlay();
}

function stopContinuousTranslation() {
  if (!screenSession) return;
  screenSession.pause();
  screenSession = null;
  if (overlayState?.kind === 'game-translation') closeOverlay();
  sendToRenderer('translation:screen-state', { active: false, busy: false });
}

function canTranslateScreen() {
  return mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized() &&
    gameView && gameViewAttached && !gameView.webContents.isDestroyed() &&
    !gameViewLoadingMasked && !gameViewFallbackHidden && !sidebarTransitionActive &&
    !gameProxyBlocked && !miniWindowMode;
}

function screenGeometry(view) {
  const { width, height } = view.getBounds();
  const game = isGameUrl(view.webContents.getURL()) ? gameContentSize || { width: 960, height: 640 } : null;
  const zoom = getZoomFactor();
  return { width, height, game, zoom, frame: gameFrame({ width, height }, game, zoom) };
}

async function forwardTranslationClick(mouse) {
  const view = gameView;
  const epoch = gameContentEpoch;
  const geometry = canTranslateScreen() && screenGeometry(view);
  const point = geometry && gameClickPoint(mouse, overlayState.geometry, geometry);
  closeOverlay(!!point);
  const current = () => view === gameView && epoch === gameContentEpoch && !view.webContents.isDestroyed();
  if (!point || !current() || !canTranslateScreen()) return;
  // sendInputEvent hits only the outer page when the game iframe is in
  // another process. Chromium's hit test routes this pair into that frame.
  try {
    await gameBackgroundActivity.withGameInput(debuggerApi => forwardGameClick({
      window: mainWindow, contents: view.webContents, debuggerApi, point, geometry, current,
      active: () => canTranslateScreen() && !overlayState,
    }));
  } catch {
    // Never retry a partially delivered click against a changed page.
    debugLog('translation-click-interrupted');
  }
}

function applyOverlayBounds() {
  if (!mainWindow || mainWindow.isDestroyed() || !overlayView) return false;
  if (overlayState?.kind === 'game-translation' && gameView) {
    overlayView.setBounds(gameView.getBounds());
    return true;
  }
  const size = mainWindow.getContentSize();
  overlayView.setBounds({ x: 0, y: 0, width: size[0], height: size[1] });
  return true;
}

function ensureOverlayView() {
  if (overlayView && !overlayView.webContents.isDestroyed()) {
    return overlayReady || Promise.resolve(true);
  }
  overlayView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'resources', 'native-overlay-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  overlayView.setBackgroundColor('#00000000');
  mainWindow.contentView.addChildView(overlayView);
  applyOverlayBounds();
  overlayView.setVisible(false);
  const view = overlayView;
  const contents = view.webContents;
  contents.on('before-mouse-event', (_, mouse) => {
    if (view !== overlayView || overlayState?.kind !== 'game-translation' || mouse.button !== 'left') return;
    // Keep coordinates in the main process. Chromium decides whether this
    // gesture became a click, including a small shift between down and up.
    if (mouse.type === 'mouseDown') translationPress = { mouse, geometry: overlayState.geometry };
    if (mouse.type === 'mouseUp' && translationPress) translationPress.released = true;
  });
  contents.on('blur', () => { if (view === overlayView) translationPress = null; });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.on('render-process-gone', () => recoverUpdateProgress(view));
  contents.once('destroyed', () => recoverUpdateProgress(view));
  overlayReady = contents
    .loadFile(path.join(__dirname, 'ui', 'native-overlay.html'))
    .then(() => true)
    .catch((error) => {
      debugLog('native-overlay-load-error', error && error.message ? error.message : String(error));
      return false;
    });
  return overlayReady;
}

async function showOverlay(payload, signal) {
  if (!mainWindow || mainWindow.isDestroyed() || signal?.aborted) return false;
  const nextState = normalizeOverlayState(payload, null);
  if (!nextState) return false;
  if (nextState.kind !== 'game-translation') {
    screenSession?.pause();
    cancelTranslation('screenshot');
  }
  if (overlayState?.kind === 'game-news') cancelTranslation('detail');
  const blockedByUpdate = () => !isUpdateOverlay(nextState.kind) &&
    (isUpdateOverlay(overlayState?.kind) || updateProgressFallback || (gameViewFallbackHidden && updatePrompt));
  if (blockedByUpdate()) return false;
  if (nextState.kind !== 'clicker-consent' && clickerWarningAbort) clickerWarningAbort.abort();
  stopGameClicker();
  const owner = mainWindow;
  const ready = ensureOverlayView();
  const view = overlayView;
  if (!(await ready) || mainWindow !== owner || owner.isDestroyed() ||
    !view || view !== overlayView || view.webContents.isDestroyed() || signal?.aborted) return false;
  if (blockedByUpdate()) return false;
  if (overlayState && overlayState.kind !== nextState.kind) {
    sendToRenderer('native-overlay:closed', { kind: overlayState.kind });
  }
  translationPress = null;
  overlayState = nextState;
  applyOverlayBounds();
  view.setVisible(true);
  view.webContents.send('native-overlay:state', overlayState);
  if (!miniWindowMode || owner.isFocused()) view.webContents.focus();
  await syncGameClicker();
  return true;
}

function updateOverlay(payload) {
  if (!overlayView || overlayView.webContents.isDestroyed() || !overlayState) return false;
  const nextState = normalizeOverlayState(payload, overlayState);
  if (!nextState || nextState.kind !== overlayState.kind) return false;
  overlayState = nextState;
  overlayView.webContents.send('native-overlay:state', overlayState);
  return true;
}

function closeOverlay(focusGame = false) {
  if (!mainWindow || mainWindow.isDestroyed() || !overlayView) return false;
  const kind = overlayState && overlayState.kind;
  if (kind === 'app-update' && updatePrompt) return resolveUpdatePrompt('later');
  if (kind === 'game-news') cancelTranslation('detail');
  if (kind === 'game-translation' && !overlayView.webContents.isDestroyed()) {
    overlayView.webContents.send('native-overlay:state', null);
  }
  translationPress = null;
  overlayState = null;
  overlayView.setVisible(false);
  sendToRenderer('native-overlay:closed', { kind });
  if (focusGame && kind === 'game-translation') gameView.webContents.focus();
  else if (!miniWindowMode) mainWindow.webContents.focus();
  else if (mainWindow.isFocused()) gameView?.webContents.focus();
  if (kind !== 'clicker-consent') syncGameClicker();
  return true;
}

function resolveUpdatePrompt(action) {
  if (!updatePrompt) return false;
  const response = action === 'install' ? 'install' : 'later';
  const pending = updatePrompt;
  updatePrompt = null;
  if (pending.surface === 'overlay') closeOverlay();
  if (pending.surface === 'renderer') {
    gameViewFallbackHidden = false;
    syncGameViewVisibility();
  }
  pending.resolve(response);
  return true;
}

function updateLayout(debounce, reason) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  stopGameClicker();
  if (overlayState) applyOverlayBounds();
  if (!gameView || !gameViewAttached) return;
  const reveal = reason === 'restore' || reason === 'show';
  const macGame = IS_MAC && gameContentReady;
  if (macGame && reason === 'restore' && !mainWindow.webContents.isDestroyed()) {
    // Request a fresh composite even when the game bounds did not change.
    mainWindow.webContents.invalidate();
  }
  if (!applyGameViewBounds(undefined, (reveal || macGame) && !sidebarTransitionActive)) return;
  if (sidebarTransitionActive) {
    sidebarTransitionActive = false;
    const transition = sidebarTransition;
    cancelSidebarTransition();
    if (transition) executeSidebarTransition(transition, 'endViewportTransition');
  }
  if (layoutPresentationTimer) clearTimeout(layoutPresentationTimer);
  layoutPresentationTimer = setTimeout(() => {
    layoutPresentationTimer = null;
    applyGamePresentation();
  }, debounce === false ? 20 : 90);
}

function cancelSidebarTransition() {
  if (sidebarTransition && sidebarTransition.cancel) sidebarTransition.cancel();
  sidebarTransition = null;
}

function executeSidebarTransition(transition, method, options) {
  try {
    if (transition.frame.isDestroyed() || transition.frame.detached) return Promise.resolve(null);
    return transition.frame.executeJavaScript(`(() => {
      const sequence = ${transition.sequence};
      const finished = ${method === 'endViewportTransition'};
      const previous = window.__MT_SIDEBAR_TRANSITION__;
      if (previous && (previous.sequence > sequence ||
        (previous.sequence === sequence && previous.finished && !finished))) return null;
      if (!finished && Date.now() >= ${transition.expires}) return null;
      window.__MT_SIDEBAR_TRANSITION__ = { sequence, finished };
      if (!window.__MT_GAME_FOCUS__) return null;
      return window.__MT_GAME_FOCUS__.${method}(${options ? JSON.stringify(options) : ''});
    })()`).catch(() => null);
  } catch (_) {
    return Promise.resolve(null);
  }
}

function applyGameViewBounds(sidebarWidth, skipUnchanged = false) {
  if (!mainWindow || mainWindow.isDestroyed() || !gameView || gameView.webContents.isDestroyed()) return false;
  const [width, height] = mainWindow.getContentSize();
  if (width <= 0 || height <= 0) return false;
  const sidebarW = miniWindowMode ? 0 : Math.round(Number.isFinite(sidebarWidth)
    ? Math.min(SIDEBAR_OPEN_WIDTH, Math.max(SIDEBAR_CLOSED_WIDTH, sidebarWidth))
    : sidebarCollapsed ? SIDEBAR_CLOSED_WIDTH : SIDEBAR_OPEN_WIDTH);
  const bounds = {
    x: 0,
    y: TOP_BAR_H,
    width: Math.max(1, width - sidebarW),
    height: Math.max(1, height - TOP_BAR_H - (miniWindowMode ? 0 : BOTTOM_BAR_H)),
  };
  if (skipUnchanged) {
    const current = gameView.getBounds();
    // Keep the last usable surface if a Dock resize leaves no room for the game.
    if (IS_MAC && gameContentReady && (bounds.width === 1 || bounds.height === 1) &&
        current.width > 1 && current.height > 1) return false;
    if (current.x === bounds.x && current.y === bounds.y &&
        current.width === bounds.width && current.height === bounds.height) return false;
  }
  gameView.setBounds(bounds);
  if (overlayState?.kind === 'game-translation') applyOverlayBounds();
  return true;
}

function attachNavigationHandlers() {
  gameView.webContents.on('page-title-updated', (_, title) => {
    debugLog('page-title', title);
    sendToRenderer('browser:title', title);
  });

  gameView.webContents.setWindowOpenHandler(({ url }) => {
    const normalized = normalizeUrl(url);
    if (isInternalUrl(normalized)) {
      setImmediate(() => gameView.webContents.loadURL(normalized).catch(() => {}));
    } else if (isSafeExternalUrl(normalized)) {
      shell.openExternal(normalized).catch(() => {});
    }
    return { action: 'deny' };
  });

  gameView.webContents.on('will-navigate', (event, url) => {
    const normalized = normalizeUrl(url);
    if (normalized !== url) {
      event.preventDefault();
      gameView.webContents.loadURL(normalized).catch(() => {});
      return;
    }
    if (isInternalUrl(url) || (currentConfig.view.customUrl && isWebUrl(url))) return;
    event.preventDefault();
    if (isSafeExternalUrl(url)) shell.openExternal(url).catch(() => {});
  });

  gameView.webContents.on('did-navigate', (_, url) => {
    resetGameContent();
    gameViewLoadingMasked = isGameUrl(url);
    syncGameViewVisibility();
    debugLog('did-navigate', url);
    handleMainFrameNavigation(url);
  });

  gameView.webContents.on('did-finish-load', () => {
    const currentUrl = gameView.webContents.getURL();
    debugLog('did-finish-load', currentUrl);
    handleMainFrameNavigation(currentUrl);
    scheduleSessionFlush('page-finished');
    runPageAdapters();
  });

  gameView.webContents.on('did-fail-load', (_, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame && !isPlayableGameFrame(validatedURL) && !isGameContainerFrame(validatedURL)) return;
    debugLog('did-fail-load', { errorCode, errorDescription, validatedURL });
    if (errorCode === -3) return;
    gameViewLoadingMasked = false;
    syncGameViewVisibility();
    sendToRenderer('browser:error', `${errorDescription} (${errorCode})`);
  });
}

function normalizeUrl(rawUrl) {
  if (!rawUrl) return GAME_URL;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' && isInternalUrl(rawUrl)) {
      parsed.protocol = 'https:';
      return parsed.toString();
    }
  } catch {
    return rawUrl;
  }
  return rawUrl;
}

function isInternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_HOST_PARTS.some((part) => host === part || host.endsWith(`.${part}`));
  } catch {
    return false;
  }
}

function isLoginUrl(rawUrl) {
  try {
    const hostname = new URL(rawUrl).hostname;
    return hostname === 'accounts.dmm.com' || hostname === 'accounts.dmm.co.jp';
  } catch {
    return false;
  }
}

function isGameUrl(rawUrl) {
  return isAdaptedPage(rawUrl);
}

function handleMainFrameNavigation(rawUrl) {
  if (!rawUrl || rawUrl.startsWith('chrome-error://')) return;
  if (isLoginUrl(rawUrl)) {
    navigationMode = 'auth';
    return;
  }
  if (isGameUrl(rawUrl)) {
    navigationMode = 'game';
    return;
  }
  navigationMode = 'custom';
}

function getHomeUrl() {
  return currentConfig.view.customUrl || GAME_URL;
}

function loadGameHome() {
  loadDirectGame('home');
}

function loadDirectGame(reason) {
  if (!gameView || gameView.webContents.isDestroyed() || gameProxyBlocked) return;
  const targetUrl = getHomeUrl();
  resetGameContent();
  gameViewLoadingMasked = isGameUrl(targetUrl);
  syncGameViewVisibility();
  navigationMode = isGameUrl(targetUrl) ? 'game' : 'custom';
  debugLog('load-game', { reason, url: targetUrl });
  gameView.webContents.loadURL(targetUrl).catch((error) => {
    debugLog('load-game-error', error && error.message ? error.message : String(error));
    sendToRenderer('browser:error', error && error.message ? error.message : String(error));
  });
}

function onAuthCookieChanged(_event, cookie) {
  if (cookie && isDmmCookie(cookie)) scheduleSessionFlush('cookie-change');
}

function observeAuthCookies(session) {
  if (authCookieSession === session) return;
  if (authCookieSession) authCookieSession.cookies.removeListener('changed', onAuthCookieChanged);
  authCookieSession = session;
  session.cookies.on('changed', onAuthCookieChanged);
}

function scheduleSessionFlush(reason) {
  if (sessionFlushTimer) clearTimeout(sessionFlushTimer);
  sessionFlushTimer = setTimeout(() => {
    sessionFlushTimer = null;
    flushSessionData(reason);
  }, 1500);
}

function handleBeforeInputEvent(event, input) {
  if (!input || input.type !== 'keyDown' || input.alt || !(IS_MAC ? input.meta : input.control)) return;
  const key = (input.key || '').toLowerCase();
  if (key === '+' || key === '=' || key === 'add') {
    event.preventDefault();
    adjustZoom(ZOOM_STEP);
  } else if (key === '-' || key === '_' || key === 'subtract') {
    event.preventDefault();
    adjustZoom(-ZOOM_STEP);
  } else if (key === '0') {
    event.preventDefault();
    setZoomFactor(1);
  }
}

function forwardNativeEditShortcut(targetWebContents, event, input) {
  if (!targetWebContents || targetWebContents.isDestroyed()) return;
  if (!input || input.type !== 'keyDown' || !input.meta || input.alt) return;
  const key = (input.key || '').toLowerCase();
  if (key === 'v') {
    targetWebContents.paste();
  } else if (key === 'c') {
    targetWebContents.copy();
  } else if (key === 'x') {
    targetWebContents.cut();
  } else if (key === 'a') {
    targetWebContents.selectAll();
  } else if (key === 'z') {
    if (input.shift) targetWebContents.redo();
    else targetWebContents.undo();
  } else return;
  event.preventDefault();
}

function flushSessionData(reason) {
  if (sessionFlushTimer) clearTimeout(sessionFlushTimer);
  sessionFlushTimer = null;
  if (!gameView || gameView.webContents.isDestroyed() || temporaryProfile || !store.getStatus().healthy) return Promise.resolve();
  const gameSession = gameView.webContents.session;
  const task = (sessionFlushTask || Promise.resolve()).then(async () => {
    try {
      await persistAuthCookies();
    } finally {
      gameSession.flushStorageData();
      await gameSession.cookies.flushStore();
    }
    debugLog('session-flushed', reason || '');
  }).catch((error) => {
    debugLog('session-flush-error', error && error.message ? error.message : String(error));
  }).finally(() => { if (sessionFlushTask === task) sessionFlushTask = null; });
  sessionFlushTask = task;
  return task;
}

function isDmmCookie(cookie) {
  const domain = (cookie.domain || '').replace(/^\./, '').toLowerCase();
  return (
    domain === 'dmm.com' ||
    domain.endsWith('.dmm.com') ||
    domain === 'dmm.co.jp' ||
    domain.endsWith('.dmm.co.jp')
  );
}

function serializeCookie(cookie) {
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain || '',
    path: cookie.path || '/',
    secure: !!cookie.secure,
    httpOnly: !!cookie.httpOnly,
    hostOnly: !!cookie.hostOnly,
    sameSite: cookie.sameSite || 'unspecified',
    expirationDate: cookie.expirationDate || null,
  };
}

async function persistAuthCookies() {
  if (!gameView || gameView.webContents.isDestroyed()) return;
  const view = gameView;
  const cookies = await view.webContents.session.cookies.get({});
  if (gameView !== view || view.webContents.isDestroyed()) return;
  const dmmCookies = cookies.filter(isDmmCookie).map(serializeCookie);
  const snapshot = values => JSON.stringify(values.map(cookie => JSON.stringify(serializeCookie(cookie))).sort());
  if (snapshot(dmmCookies) === snapshot(currentConfig.session.cookies || [])) return;
  store.save({ ...currentConfig, session: { ...currentConfig.session, cookies: dmmCookies } });
  currentConfig.session.cookies = dmmCookies;
  debugLog('auth-cookies-saved', { count: dmmCookies.length });
}

async function restoreAuthCookies() {
  if (!gameView || gameView.webContents.isDestroyed()) return;
  const savedCookies = currentConfig.session.cookies || [];
  if (!savedCookies.length) {
    debugLog('auth-cookies-restore', { count: 0 });
    return;
  }
  const now = Date.now() / 1000;
  let restored = 0;
  for (const cookie of savedCookies) {
    if (cookie.expirationDate && cookie.expirationDate <= now) continue;
    const host = (cookie.domain || '').replace(/^\./, '');
    if (!host || !isDmmCookie(cookie)) continue;
    const details = {
      url: `${cookie.secure ? 'https' : 'http'}://${host}${cookie.path || '/'}`,
      name: cookie.name,
      value: cookie.value,
      path: cookie.path || '/',
      secure: !!cookie.secure,
      httpOnly: !!cookie.httpOnly,
      sameSite: cookie.sameSite || 'unspecified',
    };
    if (!cookie.hostOnly) details.domain = cookie.domain;
    if (cookie.expirationDate) details.expirationDate = cookie.expirationDate;
    try {
      await gameView.webContents.session.cookies.set(details);
      restored += 1;
    } catch (error) {
      debugLog('auth-cookie-restore-error', {
        name: cookie.name,
        domain: cookie.domain,
        error: error && error.message ? error.message : String(error),
      });
    }
  }
  await gameView.webContents.session.cookies.flushStore().catch(() => {});
  debugLog('auth-cookies-restore', { count: restored });
}

function getZoomFactor() {
  return normalizeZoomFactor(currentConfig.view && currentConfig.view.zoomFactor);
}

function setZoomFactor(value) {
  stopGameClicker();
  const zoomFactor = normalizeZoomFactor(value);
  currentConfig.view.zoomFactor = zoomFactor;
  store.save(currentConfig);
  applyGamePresentation({ animateScale: true, duration: 180 });
  return zoomFactor;
}

function adjustZoom(delta) {
  return setZoomFactor(getZoomFactor() + delta);
}

function setLanguage(value) {
  currentConfig.view.language = normalizeLanguage(value);
  store.save(currentConfig);
  configureAboutPanel();
  Menu.setApplicationMenu(buildAppMenu());
  if (updateMessage) setUpdateState(updateState.status, updateMessage.key, {}, updateMessage.values);
  return getPublicConfig().view;
}

function getScrollLevel() {
  return normalizeScrollLevel(currentConfig.view && currentConfig.view.scrollLevel);
}

function getPublicConfig() {
  return {
    translation: publicTranslationSettings(currentConfig.translation),
    proxy: {
      ...currentConfig.proxy,
    },
    view: {
      ...currentConfig.view,
      scrollLevel: getScrollLevel(),
      language: normalizeLanguage(currentConfig.view && currentConfig.view.language),
      effectiveLanguage: effectiveLanguage(),
    },
    storage: store.getStatus(),
    desktop: DESKTOP,
    clicker: getPublicClickerState(),
    unitScroll: currentConfig.unitScroll,
    telemetry: getPublicTelemetryState(),
    app: {
      version: APP_DISPLAY_VERSION,
      author: AUTHOR_NAME,
      contact: CONTACT_EMAIL,
      qqGroup: QQ_GROUP,
      repository: GITHUB_REPO,
    },
  };
}

function setScrollLevel(value) {
  const level = normalizeScrollLevel(value);
  const updated = { ...currentConfig, view: { ...currentConfig.view, scrollLevel: level } };
  store.save(updated);
  currentConfig = updated;
  forEachGameFrame(updateFrameScroll);
  return level;
}

async function fetchThroughGameSession(url, options = {}) {
  if (!gameView || gameView.webContents.isDestroyed() || gameProxyBlocked) {
    throw new Error('Game session is not ready.');
  }
  return gameView.webContents.session.fetch(url, {
    method: options.method || 'GET',
    redirect: options.redirect || 'follow',
    cache: options.cache || 'no-store',
    signal: options.signal,
    headers: {
      'User-Agent': CHROME_UA,
      'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
      ...(options.headers || {}),
    },
  });
}

async function getGameNews(force = false) {
  const cacheAge = Date.now() - gameNewsCache.fetchedAt;
  if (!force && gameNewsCache.items.length && cacheAge < GAME_NEWS_CACHE_MS) {
    primeGameNewsDetails(gameNewsCache.items).catch((error) => {
      debugLog('game-news-error', error && error.message ? error.message : String(error));
    });
    return { ...gameNewsCache, stale: false, error: false };
  }
  if (gameNewsTask) {
    if (force) gameNewsForceDetails = true;
    return gameNewsTask;
  }

  gameNewsForceDetails = !!force;
  gameNewsTask = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetchThroughGameSession(GAME_NEWS_LIST_URL, {
        signal: controller.signal,
        headers: { Accept: 'text/html,application/xhtml+xml' },
      });
      if (!response.ok) throw new Error(`Game news HTTP ${response.status}`);
      const parsedItems = parseGameNewsList(await response.text(), 30);
      if (!parsedItems.length) throw new Error('No valid game news entries were found.');
      const items = latestGameNewsItems(parsedItems, GAME_NEWS_LIMIT);
      gameNewsCache = { items, fetchedAt: Date.now() };
      primeGameNewsDetails(items, gameNewsForceDetails).catch((error) => {
        debugLog('game-news-error', error && error.message ? error.message : String(error));
      });
      saveGameNewsDiskCache();
      return { ...gameNewsCache, stale: false, error: false };
    } catch (error) {
      debugLog('game-news-error', error && error.message ? error.message : String(error));
      return {
        ...gameNewsCache,
        stale: gameNewsCache.items.length > 0,
        error: true,
      };
    } finally {
      clearTimeout(timeout);
      gameNewsTask = null;
      gameNewsForceDetails = false;
    }
  })();
  return gameNewsTask;
}

async function getGameNewsDetail(rawUrl) {
  const url = trustedGameNewsUrl(rawUrl);
  if (!url) throw new Error('Invalid game news URL.');
  if (gameNewsDetailCache.has(url)) return gameNewsDetailCache.get(url);
  if (gameNewsDetailTasks.has(url)) return gameNewsDetailTasks.get(url);

  const task = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetchThroughGameSession(url, {
        signal: controller.signal,
        headers: { Accept: 'text/html,application/xhtml+xml' },
      });
      if (!response.ok) throw new Error(`Game news detail HTTP ${response.status}`);
      const detail = parseGameNewsDetail(await response.text(), url);
      if (!detail) throw new Error('Game news detail could not be parsed.');
      if (gameNewsDetailTasks.get(url) === task && gameNewsDetailUrls.has(url)) {
        gameNewsDetailCache.set(url, detail);
      }
      return detail;
    } finally {
      clearTimeout(timeout);
      if (gameNewsDetailTasks.get(url) === task) gameNewsDetailTasks.delete(url);
    }
  })();
  gameNewsDetailTasks.set(url, task);
  return task;
}

async function primeGameNewsDetails(items, force = false) {
  gameNewsDetailUrls = pruneGameNewsDetailCache(
    gameNewsDetailCache,
    items,
    GAME_NEWS_LIMIT
  );
  if (force) {
    for (const item of items) {
      gameNewsDetailCache.delete(item.url);
      gameNewsDetailTasks.delete(item.url);
    }
  }
  await Promise.allSettled(items.map((item) => getGameNewsDetail(item.url)));
  if (items === gameNewsCache.items) saveGameNewsDiskCache();
}

function pingTarget(targetKey) {
  if (networkProbeTasks.has(targetKey)) return networkProbeTasks.get(targetKey);
  const task = probeTarget(targetKey).finally(() => networkProbeTasks.delete(targetKey));
  networkProbeTasks.set(targetKey, task);
  return task;
}

async function probeTarget(targetKey) {
  const target = NETWORK_TARGETS[targetKey];
  if (!target) return { ok: false, error: 'Unknown target.' };
  const started = performance.now();
  const probes = target.probes || [target.url];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NETWORK_REQUEST_TIMEOUT_MS);
  let lastError = '';
  try {
    for (const probe of probes) {
      if (controller.signal.aborted) break;
      const attemptStarted = performance.now();
      try {
        const response = await fetchThroughGameSession(probe, {
          method: 'GET',
          signal: controller.signal,
          headers: { Range: 'bytes=0-0' },
        });
        const elapsed = Math.round(performance.now() - attemptStarted);
        if (response.body) response.body.cancel().catch(() => {});
        if (controller.signal.aborted) break;
        return {
          ok: response.status >= 200 && response.status < 400,
          label: target.label,
          ms: elapsed,
          status: response.status,
          error: '',
        };
      } catch (error) {
        lastError = error && error.message ? error.message : String(error);
      }
    }
    return {
      ok: false,
      label: target.label,
      ms: Math.round(performance.now() - started),
      status: 0,
      timedOut: controller.signal.aborted,
      error: lastError || 'No response.',
    };
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

function getNetworkStatus() {
  if (networkStatusTask) return networkStatusTask;
  networkStatusTask = readNetworkStatus().finally(() => { networkStatusTask = null; });
  return networkStatusTask;
}

function isValidNetworkIp(ip) {
  return typeof ip === 'string' && isIP(ip) !== 0;
}

function networkCountryCode(value) {
  return typeof value === 'string' && value !== 'XX' && /^[A-Z]{2}$/.test(value) ? value : '';
}

async function readNetworkLookup(url, signal) {
  const response = await fetchThroughGameSession(url, { signal });
  if (!response.ok) {
    if (response.body) response.body.cancel().catch(() => {});
    throw new Error('HTTP ' + response.status);
  }
  return response.json();
}

async function readNetworkStatus() {
  const snapshot = {
    ip: '',
    country: '',
    countryCode: '',
    city: '',
    provider: '',
    userAgent: CHROME_UA,
    error: '',
  };
  const regionSignal = AbortSignal.timeout(NETWORK_REQUEST_TIMEOUT_MS);
  try {
    // Reserve time for the backup within the shared region lookup deadline.
    const primarySignal = AbortSignal.any([regionSignal, AbortSignal.timeout(3000)]);
    const geo = await readNetworkLookup('https://ipwho.is/', primarySignal);
    if (geo?.success === true && isValidNetworkIp(geo.ip)) {
      snapshot.ip = geo.ip;
      snapshot.country = geo.country || '';
      snapshot.countryCode = networkCountryCode(geo.country_code);
      snapshot.city = geo.city || '';
      snapshot.provider = geo.connection?.org || geo.connection?.isp || '';
      if (snapshot.countryCode) return snapshot;
    }
  } catch {}

  try {
    regionSignal.throwIfAborted();
    const geo = await readNetworkLookup('https://api.country.is/?fields=city,asn', regionSignal);
    const countryCode = networkCountryCode(geo?.country);
    if (isValidNetworkIp(geo?.ip) && (!snapshot.ip || countryCode)) {
      return {
        ...snapshot,
        ip: geo.ip,
        country: '',
        countryCode,
        city: geo.city || '',
        provider: geo.asn?.organization || '',
      };
    }
  } catch {}

  if (snapshot.ip) return snapshot;
  try {
    const data = await readNetworkLookup('https://api.ipify.org?format=json', AbortSignal.timeout(NETWORK_REQUEST_TIMEOUT_MS));
    if (!isValidNetworkIp(data?.ip)) throw new Error('Invalid IP address response.');
    snapshot.ip = data.ip;
  } catch (error) {
    snapshot.error = error && error.message ? error.message : String(error);
  }
  return snapshot;
}

function getPublicClickerState() {
  const available = clickerAvailable();
  return { ...currentConfig.clicker, available,
    keyboardHeld: !!(clickerKeyActive && available && currentConfig.clicker.enabled && currentConfig.clicker.acknowledged) };
}

function clickerAvailable() {
  return !!(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused() &&
    gameView && !gameView.webContents.isDestroyed() && gameContentReady &&
    !gameViewLoadingMasked && !gameViewFallbackHidden && !overlayState &&
    [...clickerFrames.values()].some(validClickerFrame));
}

function validClickerFrame(entry) {
  return clickerFrames.get(entry.frame) === entry && gameView === entry.view &&
    gameContentEpoch === entry.epoch && !entry.frame.isDestroyed() && isPlayableGameFrame(entry.frame.url);
}

function clickerInputCode(input) {
  if (input.code) return input.code;
  const key = String(input.key || '').toUpperCase();
  if (/^[A-Z]$/.test(key)) return 'Key' + key;
  if (/^[0-9]$/.test(key)) return 'Digit' + key;
  return key;
}

function releaseGameClickerKey() {
  if (!clickerKeyHeld) return;
  clickerKeyHeld = clickerKeyActive = false;
  clickerKeySequence++;
  for (const entry of clickerFrames.values()) {
    if (!validClickerFrame(entry)) continue;
    entry.frame.executeJavaScript('window.__MT_AIGIS_CLICKER__?.setKeyboardHeld(false)').catch(() => {});
  }
  sendToRenderer('clicker:state', getPublicClickerState());
}

function watchClickerKeyboardRelease(entry, sequence) {
  if (!entry || !validClickerFrame(entry)) return;
  entry.frame.executeJavaScript('window.__MT_AIGIS_CLICKER__.waitForKeyboardRelease()').then((result) => {
    if ((result?.released || result?.disposed) && entry.view === gameView && entry.epoch === gameContentEpoch &&
      sequence === clickerKeySequence && clickerKeyHeld) releaseGameClickerKey();
  }).catch((error) => {
    if (entry.view !== gameView || entry.epoch !== gameContentEpoch ||
      sequence !== clickerKeySequence || !clickerKeyHeld) return;
    const reportError = validClickerFrame(entry);
    releaseGameClickerKey();
    if (reportError) sendToRenderer('browser:error', error.message || String(error));
  });
}

function frameIsEditing(frame) {
  return frame.executeJavaScript(`(() => {
    const element = document.activeElement;
    return !!element && (element.isContentEditable ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName) ||
      !!element.closest('[contenteditable="true"]'));
  })()`);
}

function stopUnitScroll(source) {
  const hold = unitScrollHold;
  if (!hold || (source && source !== hold.source)) return;
  unitScrollHold = null;
  if (hold.entry && validClickerFrame(hold.entry)) {
    hold.entry.frame.executeJavaScript('window.__MT_AIGIS_CLICKER__?.setUnitScroll(0)').catch(() => {});
  }
  sendToRenderer('unit-scroll:state', 0);
}

function unitScrollAvailable() {
  return currentConfig.unitScroll.enabled && !clickerKeyHeld && !clickerPointerHeld &&
    clickerAvailable() && mainWindow.isVisible() && !mainWindow.isMinimized() &&
    isGameUrl(gameView.webContents.mainFrame.url);
}

function handleUnitScrollMouse(event, mouse) {
  if (mouse.type === 'mouseDown') stopUnitScroll();
  // Synthetic canvas moves are dispatched in the page, outside this native event.
  if (mouse.type === 'mouseMove' && unitScrollHold?.keys && unitScrollHold.entry) event.preventDefault();
}

async function startUnitScroll(direction, source, keys = null) {
  if (!unitScrollAvailable()) return;
  const contents = gameView.webContents;
  const frame = contents.focusedFrame || contents.mainFrame;
  if (source === 'game' && (!contents.isFocused() || frame.isDestroyed() ||
    !(isPlayableGameFrame(frame.url) || isGameLayoutContainerFrame(frame.url) || frame === contents.mainFrame))) return;
  const entry = clickerFrames.get(frame) || [...clickerFrames.values()].find(validClickerFrame);
  if (!entry || !validClickerFrame(entry)) return;
  stopUnitScroll();
  const hold = { source, direction, keys };
  unitScrollHold = hold;
  try {
    // A release or focus change may win the race with the outer frame's input check.
    if (source === 'game' && frame !== entry.frame && await frameIsEditing(frame)) {
      if (unitScrollHold === hold) stopUnitScroll();
      return;
    }
    if (unitScrollHold !== hold) return;
    if (!validClickerFrame(entry) || !unitScrollAvailable() ||
      (source === 'game' && (!contents.isFocused() || (contents.focusedFrame || contents.mainFrame) !== frame))) {
      stopUnitScroll();
      return;
    }
    hold.entry = entry;
    const started = await entry.frame.executeJavaScript(`window.__MT_AIGIS_CLICKER__?.setUnitScroll(${direction})`);
    if (unitScrollHold !== hold) return;
    if (!started) return stopUnitScroll();
    sendToRenderer('unit-scroll:state', direction);
    // A child frame may lose focus, get covered or disappear before the host sees a keyup.
    const clearIfCurrent = () => {
      if (unitScrollHold !== hold) return;
      unitScrollHold = null;
      sendToRenderer('unit-scroll:state', 0);
    };
    entry.frame.executeJavaScript('window.__MT_AIGIS_CLICKER__?.waitForUnitScrollRelease()')
      .then(clearIfCurrent, clearIfCurrent);
  } catch (error) {
    if (unitScrollHold !== hold) return;
    stopUnitScroll();
    if (validClickerFrame(entry)) sendToRenderer('browser:error', error.message || String(error));
  }
}

function changeUnitScrollKey(direction, source, type) {
  // Keep both keys on the current hold so any stop also forgets the fallback.
  const hold = unitScrollHold?.source === source ? unitScrollHold : null;
  if (type === 'keyUp') {
    if (!hold?.keys?.delete(direction) || hold.direction !== direction) return;
    stopUnitScroll(source);
    if (hold.keys.size) return startUnitScroll(-direction, source, hold.keys);
    return;
  }
  if (type !== 'keyDown' || hold?.keys?.has(direction)) return;
  const keys = new Set(hold?.keys);
  keys.add(direction);
  return startUnitScroll(direction, source, keys);
}

function handleUnitScrollKey(input) {
  const settings = currentConfig.unitScroll;
  if (!settings.enabled || !input) return;
  const key = clickerInputCode(input);
  const direction = key === settings.leftKeyCode ? -1 : key === settings.rightKeyCode ? 1 : 0;
  if (!direction) return;
  if (input.type === 'keyDown' && (input.isAutoRepeat || input.isComposing ||
      input.control || input.meta || input.alt || input.shift)) return;
  return changeUnitScrollKey(direction, 'game', input.type);
}

function handleGameClickerKey(input) {
  if (!input || clickerInputCode(input) !== currentConfig.clicker.keyCode) return;
  if (input.type === 'keyUp') { releaseGameClickerKey(); return; }
  const window = mainWindow;
  if (input.type !== 'keyDown' || input.isAutoRepeat || input.isComposing || input.control ||
    input.meta || input.alt || clickerKeyHeld || !currentConfig.clicker.enabled || !clickerAvailable() ||
    window.webContents.isFocused()) return;
  const view = gameView, epoch = gameContentEpoch;
  const frame = view.webContents.focusedFrame || view.webContents.mainFrame;
  if (!frame || frame.isDestroyed()) return;
  const frameUrl = frame.url;
  if (!isPlayableGameFrame(frameUrl) && !isGameContainerFrame(frameUrl) &&
    !(frame === view.webContents.mainFrame && isGameUrl(frameUrl))) return;
  stopUnitScroll();
  clickerKeyHeld = true;
  const sequence = ++clickerKeySequence;
  if (isPlayableGameFrame(frameUrl)) watchClickerKeyboardRelease(clickerFrames.get(frame), sequence);
  frameIsEditing(frame).then(async (editing) => {
    if (sequence !== clickerKeySequence || !clickerKeyHeld) return;
    if (editing || mainWindow !== window || gameView !== view || gameContentEpoch !== epoch ||
      view.webContents.isDestroyed() || frame.isDestroyed() || frame.url !== frameUrl ||
      (view.webContents.focusedFrame || view.webContents.mainFrame) !== frame ||
      !currentConfig.clicker.enabled || !clickerAvailable() || window.webContents.isFocused()) {
      releaseGameClickerKey();
      return;
    }
    if (!currentConfig.clicker.acknowledged) { await confirmClickerUse(); return; }
    clickerKeyActive = true;
    // A focused game frame already receives the trusted DOM keyboard events.
    if (!isPlayableGameFrame(frameUrl)) {
      await Promise.all([...clickerFrames.values()].filter(validClickerFrame).map(entry => {
        watchClickerKeyboardRelease(entry, sequence);
        return entry.frame.executeJavaScript('window.__MT_AIGIS_CLICKER__?.setKeyboardHeld(true)').catch(() => {});
      }));
    }
    sendToRenderer('clicker:state', getPublicClickerState());
  }).catch((error) => {
    if (sequence !== clickerKeySequence) return;
    releaseGameClickerKey();
    sendToRenderer('browser:error', error.message || String(error));
  });
}

function stopGameClicker(force = false) {
  stopUnitScroll();
  if (force !== true && !clickerPointerHeld && !clickerKeyHeld) return;
  const hadHold = clickerPointerHeld || clickerKeyHeld;
  clickerPointerHeld = clickerKeyHeld = clickerKeyActive = false;
  clickerKeySequence++;
  for (const entry of clickerFrames.values()) {
    if (!validClickerFrame(entry)) continue;
    entry.frame.executeJavaScript('window.__MT_AIGIS_CLICKER__?.stop()').catch(() => {});
  }
  if (hadHold) sendToRenderer('clicker:state', { ...getPublicClickerState(), resetHolds: true });
}

async function syncGameClicker() {
  const options = { ...currentConfig.clicker, active: clickerAvailable() };
  await Promise.all([...clickerFrames.values()].filter(validClickerFrame).map(async (entry) => {
    try {
      await entry.frame.executeJavaScript(`window.__MT_AIGIS_CLICKER__?.configure(${JSON.stringify(options)})`);
      if (validClickerFrame(entry)) watchClickerFirstUse(entry);
    } catch {}
  }));
  sendToRenderer('clicker:state', getPublicClickerState());
}

function watchClickerFirstUse(entry) {
  if (entry.watching || !validClickerFrame(entry) ||
    !currentConfig.clicker.enabled || currentConfig.clicker.acknowledged) return;
  entry.watching = true;
  let disposed = false;
  entry.frame.executeJavaScript(
    'window.__MT_AIGIS_CLICKER__ ? window.__MT_AIGIS_CLICKER__.waitForFirstUse() : { disposed: true }'
  ).then(async (result) => {
    disposed = !result || result.disposed;
    if (result?.requested && validClickerFrame(entry)) {
      try {
        await confirmClickerUse();
      } catch (error) {
        if (validClickerFrame(entry)) sendToRenderer('browser:error', error.message || String(error));
      }
    }
  }).catch((error) => {
    disposed = true;
    if (validClickerFrame(entry)) sendToRenderer('browser:error', error.message || String(error));
  }).finally(() => {
    entry.watching = false;
    if (!disposed && validClickerFrame(entry)) watchClickerFirstUse(entry);
  });
}

async function installGameClicker(frame) {
  if (!gameClickerSource || frame.isDestroyed() || !isPlayableGameFrame(frame.url)) return;
  const view = gameView, epoch = gameContentEpoch;
  const installed = await frame.executeJavaScript(gameClickerSource);
  if (!installed?.installed || gameView !== view || gameContentEpoch !== epoch || frame.isDestroyed()) return;
  let entry = clickerFrames.get(frame);
  if (!entry || installed.fresh) {
    entry = { frame, view, epoch, url: frame.url, watching: false };
    clickerFrames.set(frame, entry);
  }
  await frame.executeJavaScript(`window.__MT_AIGIS_CLICKER__.configure(${JSON.stringify({
    ...currentConfig.clicker, active: clickerAvailable(),
  })})`);
  if (validClickerFrame(entry)) watchClickerFirstUse(entry);
}

function confirmClickerUse() {
  if (clickerWarningTask) return clickerWarningTask;
  if (!currentConfig.clicker.enabled || currentConfig.clicker.acknowledged || !clickerAvailable()) {
    return Promise.resolve(getPublicClickerState());
  }
  const window = mainWindow, view = gameView, epoch = gameContentEpoch;
  const controller = new AbortController();
  clickerWarningAbort = controller;
  stopGameClicker(true);
  const task = (async () => {
    let cancel;
    const response = new Promise((resolve) => {
      clickerWarningRespond = resolve;
      cancel = () => resolve('cancel');
      controller.signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      const language = effectiveLanguage();
      const opened = await showOverlay({
        kind: 'clicker-consent', language,
        title: appText('clickerTitle', {}, language), body: appText('clickerWarning', {}, language),
        closeLabel: appText('clickerDeny', {}, language), visitLabel: appText('clickerAllow', {}, language),
      }, controller.signal);
      if (opened) {
        const action = await response;
        if (!controller.signal.aborted && mainWindow === window && gameView === view &&
          gameContentEpoch === epoch && (action === 'allow' || action === 'deny')) {
          if (action === 'allow') currentConfig.clicker.acknowledged = true;
          else currentConfig.clicker.enabled = false;
          store.save(currentConfig);
        }
      }
    } finally {
      controller.signal.removeEventListener('abort', cancel);
      if (clickerWarningAbort === controller) {
        clickerWarningRespond = null;
        if (overlayState?.kind === 'clicker-consent') closeOverlay();
      }
      await syncGameClicker();
    }
    return getPublicClickerState();
  })();
  clickerWarningTask = task;
  return task.finally(() => {
    if (clickerWarningTask === task) clickerWarningTask = null;
    if (clickerWarningAbort === controller) clickerWarningAbort = null;
  });
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function runPageAdapters() {
  if (gameView && isGameUrl(gameView.webContents.getURL())) {
    injectGameFocus();
    forEachGameFrame(installGameFrameAdapter);
  }
}

function resetGameContent() {
  stopGameClicker(true);
  clickerFrames.clear();
  if (clickerWarningAbort) clickerWarningAbort.abort();
  gameContentReady = false;
  gameContentSize = null;
  gameContentEpoch += 1;
}

function markGameContentReady() {
  if (gameContentReady) return;
  const view = gameView;
  const epoch = gameContentEpoch;
  gameContentReady = true;
  if (currentConfig.telemetry.consent === true) startAnonymousUsage(0);
  Promise.all([applyGamePresentation(), focusAllGameContainers()]).finally(() => {
    if (!gameContentReady || gameView !== view || gameContentEpoch !== epoch) return;
    gameViewLoadingMasked = false;
    syncGameViewVisibility();
    syncGameClicker();
  });
}

function syncGameViewVisibility() {
  if (!gameView || gameView.webContents.isDestroyed()) return false;
  if (gameViewLoadingMasked || gameViewFallbackHidden) stopGameClicker();
  gameView.setVisible(!gameViewLoadingMasked && !gameViewFallbackHidden);
  sendToRenderer('browser:loading-surface', gameViewLoadingMasked && !gameViewFallbackHidden);
  return true;
}

function isGameContainerFrame(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'osapi.dmm.com' || host === 'osapi.dmm.co.jp';
  } catch {
    return false;
  }
}

function isGameLayoutContainerFrame(rawUrl) {
  if (isGameContainerFrame(rawUrl)) return true;
  try {
    const url = new URL(rawUrl);
    const contents = gameView?.webContents;
    return (
      url.origin === 'https://osapi.games.dmm.com' &&
      url.pathname === '/gadgets/ifr' &&
      !!contents && !contents.isDestroyed() && isGameUrl(contents.getURL())
    );
  } catch {
    return false;
  }
}

function focusGameContainer(frame) {
  if (!containerFocusSource || !frame || !isGameLayoutContainerFrame(frame.url)) {
    return Promise.resolve(null);
  }
  return frame.executeJavaScript(
    `(() => {
      const result = ${containerFocusSource}
      const configured = window.__MT_AIGIS_CONTAINER_FOCUS__
        ? window.__MT_AIGIS_CONTAINER_FOCUS__.configure(${JSON.stringify(gameContentSize)}) : null;
      return { ...result, ...configured };
    })()`
  )
    .then((result) => {
      if (result && result.fresh) debugLog('game-container-focus-installed', result);
      return result;
    })
    .catch((error) => {
      debugLog('game-container-focus-error', {
        url: frame.url,
        error: error && error.message ? error.message : String(error),
      });
      return null;
    });
}

function scrollSettingsScript() {
  return `adapter.setMode(${JSON.stringify(currentConfig.view.scrollMode)}); adapter.setLevel(${getScrollLevel()});`;
}

async function updateFrameScroll(frame) {
  const view = gameView, epoch = gameContentEpoch;
  try {
    const url = frame.url;
    if (!isGameContentFrame(url)) return;
    const applied = await frame.executeJavaScript(`(() => {
      const adapter = window.__MT_AIGIS_SCROLL__;
      if (!adapter) return false;
      ${scrollSettingsScript()}
      return true;
    })()`);
    // A newly loaded document may not have its adapter yet.
    if (applied === false && gameView === view && gameContentEpoch === epoch &&
        !view.webContents.isDestroyed() && !frame.isDestroyed() && frame.url === url) {
      await installGameFrameAdapter(frame);
    }
  } catch (error) {
    debugLog('game-frame-adapter-error', { error: error?.message || String(error) });
  }
}

function installGameFrameAdapter(frame) {
  const containerTask = focusGameContainer(frame);
  if (!frame || !isGameContentFrame(frame.url)) return containerTask;
  const view = gameView;
  const epoch = gameContentEpoch;
  const frameUrl = frame.url;
  return Promise.all([
    containerTask,
    frame.executeJavaScript(`(async () => {
      const installed = ${scrollSource}
      const adapter = window.__MT_AIGIS_SCROLL__;
      if (!adapter) return null;
      ${scrollSettingsScript()}
      const ready = await adapter.whenReady();
      return { ...adapter.status(ready), fresh: installed?.fresh };
    })()`).then((result) => {
      if (result?.fresh) debugLog('game-frame-adapter', result);
      return result;
    }),
  ]).then(async (results) => {
    if (gameView !== view || gameContentEpoch !== epoch) return results;
    const size = results[1] && results[1].gameSize;
    if (
      isPlayableGameFrame(frameUrl) && size &&
      Number.isFinite(size.width) && Number.isFinite(size.height) &&
      size.width > 0 && size.height > 0
    ) {
      const changed = !gameContentSize || gameContentSize.width !== size.width || gameContentSize.height !== size.height;
      gameContentSize = { width: size.width, height: size.height };
      if (changed && gameContentReady) await Promise.all([applyGamePresentation(), focusAllGameContainers()]);
    }
    if (isPlayableGameFrame(frameUrl) && size) await installGameClicker(frame);
    return results;
  }).catch((error) => {
    debugLog('game-frame-adapter-error', {
      url: frameUrl,
      error: error && error.message ? error.message : String(error),
    });
    return null;
  });
}

function focusAllGameContainers() {
  if (!containerFocusSource || !gameView || gameView.webContents.isDestroyed()) {
    return Promise.resolve([]);
  }
  try {
    const root = gameView.webContents.mainFrame;
    return Promise.all(
      [root, ...root.framesInSubtree]
        .filter((frame) => isGameLayoutContainerFrame(frame.url))
        .map((frame) => focusGameContainer(frame))
    );
  } catch (_) {
    return Promise.resolve([]);
  }
}

function forEachGameFrame(visit) {
  if ((!scrollSource && !containerFocusSource) || !gameView || gameView.webContents.isDestroyed()) return;
  try {
    const root = gameView.webContents.mainFrame;
    for (const frame of new Set([root, ...root.framesInSubtree])) visit(frame);
  } catch (_) {}
}

function applyGamePresentation(options) {
  if (!gameView || gameView.webContents.isDestroyed()) return Promise.resolve(null);
  if (!isGameUrl(gameView.webContents.getURL())) return Promise.resolve(null);
  const zoomFactor = getZoomFactor();
  const presentationOptions = options || {};
  return gameView.webContents.executeJavaScript(
    `(() => {
      if (!window.__MT_GAME_FOCUS__) return null;
      return window.__MT_GAME_FOCUS__.configure(${JSON.stringify({
        contentReady: gameContentReady,
        gameSize: gameContentSize,
        fill: gameFillColor(),
        ring: gameRingColor(),
        userScale: zoomFactor,
        animateScale: !!presentationOptions.animateScale,
        duration: presentationOptions.duration,
      })});
    })()`
  ).then((result) => {
    if (result && result.ok) debugLog('game-layout', result);
    return result;
  }).catch(() => null);
}

function injectGameFocus() {
  if (!focusSource || !gameView || gameView.webContents.isDestroyed()) return;
  if (!isGameUrl(gameView.webContents.getURL())) return;
  gameView.webContents.executeJavaScript(
    `${focusSource}\n;(() => {
      if (!window.__MT_GAME_FOCUS__) return null;
      return window.__MT_GAME_FOCUS__.configure(${JSON.stringify({
        contentReady: gameContentReady,
        gameSize: gameContentSize,
        fill: gameFillColor(),
        ring: gameRingColor(),
        userScale: getZoomFactor(),
      })});
    })()`
  ).then((result) => {
    debugLog('focus-result', result);
  }).catch(() => {});
}

function setGameProxyBlocked(session, blocked) {
  const cancel = (_, callback) => callback({ cancel: true });
  if (blocked) session.webRequest.onBeforeRequest(cancel);
  else session.webRequest.onBeforeRequest({ urls: [...TRACKER_RULES, ...GAME_AUXILIARY_FRAME_RULES] }, cancel);
  gameProxyBlocked = blocked;
}

function initializeGameProxyBlock(session) {
  setGameProxyBlocked(session, !!(gameProxyBlocked || gameProxyTask || gameProxyChange ||
    currentConfig.proxy?.enabled || !store.getStatus().healthy));
}

async function unloadGameForProxyChange(view, change) {
  const contents = view.webContents;
  const url = contents.getURL();
  if (url === 'about:blank') {
    if (contents.isLoading()) contents.stop();
    return;
  }
  if (!url && !contents.isLoading()) return;
  change.view = view;
  change.url = isWebUrl(url) ? url : getHomeUrl();
  const allowUnload = event => event.preventDefault();
  contents.once('will-prevent-unload', allowUnload);
  try {
    await contents.loadURL('about:blank');
    if (contents.getURL() !== 'about:blank') throw new Error('ERR_GAME_PAGE_STILL_ACTIVE');
    change.blankIndex = contents.navigationHistory.getActiveIndex();
  } finally {
    contents.removeListener('will-prevent-unload', allowUnload);
  }
}

function reloadGameAfterProxyChange(view, change) {
  const contents = view.webContents;
  const history = contents.navigationHistory;
  gameProxyReload = change;
  contents.loadURL(change.url).catch(() => {
    if (gameProxyReload === change && gameView === view) sendToRenderer('browser:error');
  }).finally(() => {
    if (gameProxyReload !== change) return;
    gameProxyReload = null;
    if (!contents.isDestroyed() && history.getEntryAtIndex(change.blankIndex)?.url === 'about:blank') {
      history.removeEntryAtIndex(change.blankIndex);
    }
  });
}

async function stopGameProxyWorkers(contents) {
  const workers = contents.session.serviceWorkers;
  if (!Object.keys(workers.getAllRunning()).length) return;
  await gameBackgroundActivity?.sync();
  const debuggerApi = contents.debugger;
  const attachedHere = !debuggerApi.isAttached();
  if (attachedHere) debuggerApi.attach('1.3');
  try {
    await debuggerApi.sendCommand('ServiceWorker.enable');
    await debuggerApi.sendCommand('ServiceWorker.stopAllWorkers');
    const deadline = Date.now() + 3000;
    while (Object.keys(workers.getAllRunning()).length) {
      if (Date.now() >= deadline) throw new Error('ERR_GAME_PROXY_WORKERS_ACTIVE');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  } finally {
    if (attachedHere && debuggerApi.isAttached()) debuggerApi.detach();
  }
}

async function verifyGameProxyRoute(session) {
  for (const url of ['http://proxy-check.invalid/', 'https://proxy-check.invalid/']) {
    const route = await session.resolveProxy(url);
    if (!route || route.split(';').some(entry => entry.trim() === 'DIRECT')) {
      throw Object.assign(new Error('ERR_INVALID_GAME_PROXY'), { code: 'ERR_INVALID_GAME_PROXY' });
    }
  }
}

async function applyProxySettings(proxy = currentConfig.proxy, save = false) {
  const view = gameView;
  if (!view || view.webContents.isDestroyed() || gameProxyTask) return false;
  const rules = getGameProxyConfig(proxy);
  const session = view.webContents.session;
  const changingRoute = save && (gameProxyBlocked ||
    rules.proxyRules !== getGameProxyConfig(currentConfig.proxy).proxyRules);
  if (changingRoute) {
    gameProxyChange ||= gameProxyReload?.view === view ? { ...gameProxyReload } : {};
    gameProxyReload = null;
  }
  if ((proxy?.enabled || currentConfig.proxy?.enabled) && !gameProxyBlocked) {
    setGameProxyBlocked(session, true);
  }
  const task = (async () => {
    try {
      if (changingRoute) {
        await unloadGameForProxyChange(view, gameProxyChange);
        if (view !== gameView || view.webContents.isDestroyed()) return false;
        await stopGameProxyWorkers(view.webContents);
      }
      if (view !== gameView || view.webContents.isDestroyed()) return false;
      await session.setProxy(rules);
      if (rules.mode === 'fixed_servers') await verifyGameProxyRoute(session);
    } catch (error) {
      if (gameProxyBlocked && view === gameView) await session.closeAllConnections().catch(() => {});
      throw error;
    }
    await session.closeAllConnections();
    if (view !== gameView || view.webContents.isDestroyed()) return false;
    if (save) {
      const updated = { ...currentConfig, proxy };
      store.save(updated);
      currentConfig = updated;
    }
    if (gameProxyBlocked) setGameProxyBlocked(session, false);
    if (changingRoute) {
      const change = gameProxyChange;
      gameProxyChange = null;
      if (change.view === view && change.url) reloadGameAfterProxyChange(view, change);
    }
    return true;
  })();
  gameProxyTask = task;
  try {
    return await task;
  } finally {
    if (gameProxyTask === task) gameProxyTask = null;
  }
}

ipcMain.handle('browser:navigate', async (_, action) => {
  if (!gameView || gameView.webContents.isDestroyed()) return false;
  if (gameProxyBlocked && ['back', 'forward', 'reload', 'home'].includes(action)) return false;
  if (action === 'back' && gameView.webContents.navigationHistory.canGoBack()) gameView.webContents.goBack();
  if (action === 'forward' && gameView.webContents.navigationHistory.canGoForward()) gameView.webContents.goForward();
  if (action === 'reload') gameView.webContents.reload();
  if (action === 'home') loadGameHome();
  if (action === 'focus') injectGameFocus();
  if (action === 'zoom-in') adjustZoom(ZOOM_STEP);
  if (action === 'zoom-out') adjustZoom(-ZOOM_STEP);
  if (action === 'zoom-reset') setZoomFactor(1);
  if (action === 'mute-toggle') {
    gameView.webContents.setAudioMuted(!gameView.webContents.isAudioMuted());
  }
  return true;
});

function getGameAudioState() {
  return { volume: gameAudioVolume, revision: gameAudioRevision };
}

ipcMain.handle('audio:state', (event) => {
  if (event.sender.id !== mainWindow?.webContents.id && event.sender.id !== gameView?.webContents.id) return null;
  return getGameAudioState();
});

ipcMain.handle('audio:set-volume', (event, payload) => {
  if (!mainWindow || event.sender.id !== mainWindow.webContents.id ||
    !payload || typeof payload.volume !== 'number' || !Number.isFinite(payload.volume) ||
    payload.volume < 0 || payload.volume > 100 || typeof payload.save !== 'boolean') return null;
  const volume = normalizeAudioVolume(payload.volume);
  if (payload.save) {
    store.save({ ...currentConfig, view: { ...currentConfig.view, audioVolume: volume } });
    currentConfig.view.audioVolume = volume;
  }
  if (gameAudioVolume !== volume) {
    gameAudioVolume = volume;
    gameAudioRevision++;
    const state = getGameAudioState();
    if (gameView && !gameView.webContents.isDestroyed()) {
      try {
        for (const frame of gameView.webContents.mainFrame.framesInSubtree) {
          try {
            if (!frame.isDestroyed() && !frame.detached) frame.send('audio:state', state);
          } catch (_) {}
        }
      } catch (_) {}
    }
    sendToRenderer('audio:state', state);
  }
  return getGameAudioState();
});

ipcMain.handle('window:titlebar-toggle', (event) => {
  if (
    miniWindowMode ||
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender.id !== mainWindow.webContents.id ||
    mainWindow.isFullScreen()
  ) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return true;
});

ipcMain.handle('window:always-on-top:set', (event, enabled) => {
  if (
    !DESKTOP.alwaysOnTop || !store.getStatus().healthy ||
    !isWindowControlSender(event) || typeof enabled !== 'boolean'
  ) return { alwaysOnTop: false };
  mainWindow.setAlwaysOnTop(!!enabled);
  currentConfig.view.alwaysOnTop = mainWindow.isAlwaysOnTop();
  store.save(currentConfig);
  return { alwaysOnTop: currentConfig.view.alwaysOnTop };
});

function isWindowControlSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const contents = mainWindow.webContents;
  return event.sender === contents && !!event.senderFrame && event.senderFrame === contents.mainFrame &&
    event.senderFrame.url === MAIN_WINDOW_URL;
}

ipcMain.handle('window:mini:open', (event) => {
  return isWindowControlSender(event) && openMiniWindow();
});

ipcMain.handle('window:mini:controls', (event, changes) => {
  if (!miniWindowMode || !isWindowControlSender(event)) return null;
  const revealOnHover = changes?.revealOnHover;
  if (DESKTOP.miniHover && typeof revealOnHover === 'boolean' && revealOnHover !== currentConfig.view.miniWindowRevealOnHover) {
    const updated = {
      ...currentConfig,
      view: { ...currentConfig.view, miniWindowRevealOnHover: revealOnHover },
    };
    store.save(updated);
    currentConfig = updated;
  }
  const state = miniWindowMode.controls.update(changes);
  miniWindowOpacity = state.opacity;
  return { ...state, desktop: DESKTOP };
});

ipcMain.handle('browser:custom-url:set', (event, rawUrl) => {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender.id !== mainWindow.webContents.id
  ) throw new Error('This setting is only available in the main window.');
  const customUrl = normalizeCustomUrl(rawUrl);
  if (customUrl === null) throw new Error('Invalid web address.');
  currentConfig.view.customUrl = customUrl;
  store.save(currentConfig);
  loadDirectGame('custom-url');
  return {
    customUrl,
    homeUrl: getHomeUrl(),
  };
});

ipcMain.handle('browser:state', async () => {
  if (!gameView || gameView.webContents.isDestroyed()) {
    return {
      title: '',
      url: '',
      loading: false,
      loadingSurface: false,
      canOpenMiniWindow: false,
      desktop: DESKTOP,
      canGoBack: false,
      canGoForward: false,
      lastError: '',
      zoomFactor: 1,
      userAgent: CHROME_UA,
      audioMuted: false,
      sidebarCollapsed,
      scrollLevel: getScrollLevel(),
      scrollMode: currentConfig.view.scrollMode,
      customUrl: currentConfig.view.customUrl || '',
      homeUrl: getHomeUrl(),
    };
  }
  return {
    title: gameView.webContents.getTitle(),
    url: gameView.webContents.getURL(),
    loading: gameView.webContents.isLoading(),
    loadingSurface: gameViewLoadingMasked && !gameViewFallbackHidden,
    canOpenMiniWindow: !miniWindowMode && !miniWindowTask && canOpenMiniWindow(),
    desktop: DESKTOP,
    canGoBack: gameView.webContents.navigationHistory.canGoBack(),
    canGoForward: gameView.webContents.navigationHistory.canGoForward(),
    lastError: '',
    zoomFactor: getZoomFactor(),
    userAgent: CHROME_UA,
    audioMuted: gameView.webContents.isAudioMuted(),
    sidebarCollapsed,
    scrollLevel: getScrollLevel(),
    scrollMode: currentConfig.view.scrollMode,
    customUrl: currentConfig.view.customUrl || '',
    homeUrl: getHomeUrl(),
  };
});

ipcMain.handle('network:status', async () => {
  return getNetworkStatus();
});

ipcMain.handle('network:ping', async (_, target) => {
  return pingTarget(target);
});

let testingTranslation = false;
ipcMain.handle('translation:test', async (event, input) => {
  if (!isWindowControlSender(event) || testingTranslation || !store.getStatus().healthy) return { ok: false };
  const { value, error } = resolveTranslationSettings(input, currentConfig.translation);
  if (error || !value.endpoint) return { ok: false, error: error || 'invalid' };
  const language = effectiveLanguage();
  const { warning, buttons, expected } = CONNECTION_TESTS[language];
  testingTranslation = true;
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'question', message: warning, buttons, cancelId: 0, defaultId: 0,
    });
    if (response !== 1 || !isWindowControlSender(event)) return { cancelled: true };
    const ok = await createGameTranslator({ ...value, language }).testConnection();
    return ok ? { ok, message: expected } : { ok: false };
  } finally {
    testingTranslation = false;
  }
});

ipcMain.handle('translation:save', (event, input) => {
  if (!isWindowControlSender(event) || !store.getStatus().healthy) return { ok: false, error: 'storage' };
  const { value, error } = resolveTranslationSettings(input, currentConfig.translation);
  if (error) return { ok: false, error };
  const next = { ...currentConfig, translation: value };
  try {
    store.save(next);
  } catch {
    return { ok: false, error: 'storage' };
  }
  currentConfig = next;
  if (!value.continuous || !value.endpoint) stopContinuousTranslation();
  else screenSession?.pause();
  resetTranslations();
  return { ok: true, translation: publicTranslationSettings(value) };
});

// One cancellable task per user action. Re-rendering the same notice does
// not send a second request. No game cookies enter the translation client.
function runTranslation(kind, identity, fallback, work) {
  const settings = currentConfig.translation;
  const language = effectiveLanguage();
  if (translationClient?.language !== language) {
    resetTranslations();
    translationClient = { language, api: createGameTranslator({ ...settings, language }) };
  }
  const previous = translationTasks.get(kind);
  if (previous?.identity === identity) return previous.promise;
  cancelTranslation(kind);
  const client = translationClient.api;
  const controller = new AbortController();
  const task = { identity, controller };
  translationTasks.set(kind, task);
  task.promise = (async () => {
    try {
      const result = await work(client, controller.signal);
      return controller.signal.aborted ? fallback : result;
    } catch {
      return fallback;
    } finally {
      if (translationTasks.get(kind) === task) translationTasks.delete(kind);
    }
  })();
  return task.promise;
}

ipcMain.handle('translation:titles', (event, urls) => {
  if (!isWindowControlSender(event) || !currentConfig.translation.autoNews ||
      !Array.isArray(urls) || !urls.length || urls.length > GAME_NEWS_LIMIT) return [];
  const titles = urls.map(url => gameNewsCache.items.find(item => item.url === url)?.title);
  if (titles.some(title => !title)) return [];
  return runTranslation('titles', JSON.stringify(titles), [], (api, signal) => api.translateTitles(titles, signal));
});

ipcMain.handle('translation:detail', (event, url) => {
  if (!isWindowControlSender(event) || !currentConfig.translation.autoNews ||
      overlayState?.kind !== 'game-news' || overlayState.url !== url) return null;
  // Only translate an opened, already fetched official notice, never a
  // renderer-supplied text or a background prefetch.
  const detail = gameNewsDetailCache.get(url);
  if (!detail?.body) return null;
  return runTranslation('detail', detail, null, async (api, signal) => {
    const current = () => !signal.aborted && overlayState?.kind === 'game-news' &&
      overlayState.url === url && gameNewsDetailCache.get(url) === detail;
    let lastPaint = -Infinity;
    let error;
    const body = await api.translateBody(detail.body, signal, null, {
      progress(text) {
        const now = performance.now();
        if (!current() || now - lastPaint < 60) return;
        lastPaint = now;
        updateOverlay({ ...overlayState, translatedBody: text });
      },
      failure(reason) { error = reason; },
    });
    if (!current()) return null;
    return body ? { body } : { error };
  });
});

ipcMain.handle('translation:screenshot', (event) => {
  if (!isWindowControlSender(event)) return { ok: false, error: 'unavailable' };
  if (screenSession) {
    stopContinuousTranslation();
    return { ok: true };
  }
  if (!currentConfig.translation.endpoint) return { ok: false, error: 'config' };
  if (!currentConfig.translation.continuous) return translateGameScreen();
  if (!canTranslateScreen() || overlayState) return { ok: false, error: 'unavailable' };
  screenSession = createContinuousTranslation({
    translate: translateGameScreen,
    cancel: () => cancelTranslation('screenshot'),
    notify: state => sendToRenderer('translation:screen-state', state),
  });
  screenSession.run();
  return { ok: true };
});

function translateGameScreen(ticket) {
  const unavailable = { ok: false, error: 'unavailable' };
  const view = gameView;
  if (!canTranslateScreen() || overlayState) return unavailable;
  const url = view.webContents.getURL();
  const epoch = gameContentEpoch;
  const cancelled = { ok: false, error: 'cancelled' };
  return runTranslation('screenshot', view, cancelled, async (api, signal) => {
    const current = () => !signal.aborted && gameView === view && gameContentEpoch === epoch &&
      canTranslateScreen() && !overlayState && view.webContents.getURL() === url;
    try {
      const shot = await captureGameImage(view, current, () => screenGeometry(view), signal);
      if (!shot || !current()) return unavailable;
      // Only an explicit, saved opt-out permits sending the game image.
      const story = ticket && isGameUrl(url) && gameContentReady ? ticket : undefined;
      if (ticket && !story) ticket.clear();
      const translated = currentConfig.translation.localOcr === false
        ? await api.translateScreenshot(shot.png, signal)
        : await api.translateOcrScreenshot(shot.png, undefined, signal, story);
      if (!current()) return cancelled;
      if (!translated?.length) return { ok: false, error: 'empty' };
      const opened = await showOverlay({
        kind: 'game-translation', image: 'data:image/png;base64,' + shot.png.toString('base64'),
        aspect: shot.aspect, lines: translated, geometry: shot.geometry,
      }, signal);
      return opened ? { ok: true } : unavailable;
    } catch (error) {
      return { ok: false, error: 'failed' };
    }
  });
}

ipcMain.handle('game-news:list', (_, force) => {
  return getGameNews(Boolean(force));
});

ipcMain.handle('game-news:detail', (event, rawUrl) => {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender.id !== mainWindow.webContents.id
  ) throw new Error('Game news is only available in the main window.');
  return getGameNewsDetail(rawUrl);
});

ipcMain.handle('native-overlay:open', (event, payload) => {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender.id !== mainWindow.webContents.id || payload?.kind !== 'game-news'
  ) return false;
  return showOverlay(payload);
});

ipcMain.handle('native-overlay:update', (event, payload) => {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender.id !== mainWindow.webContents.id ||
    payload?.kind !== 'game-news' || overlayState?.kind !== 'game-news'
  ) return false;
  return updateOverlay(payload);
});

ipcMain.handle('native-overlay:close', (event, clicked) => {
  if (
    !overlayView ||
    overlayView.webContents.isDestroyed() ||
    event.sender.id !== overlayView.webContents.id || overlayState?.kind === 'clicker-consent'
  ) return false;
  if (clicked === true) {
    if (overlayState?.kind !== 'game-translation' || !translationPress?.released ||
        translationPress.geometry !== overlayState.geometry) return false;
    forwardTranslationClick(translationPress.mouse);
    return true;
  }
  return closeOverlay();
});

ipcMain.handle('native-overlay:open-external', (event, rawUrl) => {
  if (
    !overlayView ||
    overlayView.webContents.isDestroyed() ||
    event.sender.id !== overlayView.webContents.id
  ) return false;
  const url = trustedGameNewsUrl(rawUrl);
  if (!url) return false;
  return shell.openExternal(url).then(() => true);
});

ipcMain.handle('native-overlay:update-respond', (event, action) => {
  if (
    !overlayView ||
    overlayView.webContents.isDestroyed() ||
    event.sender.id !== overlayView.webContents.id ||
    !overlayState ||
    overlayState.kind !== 'app-update'
  ) return false;
  return resolveUpdatePrompt(action);
});

ipcMain.handle('native-overlay:clicker-respond', (event, action) => {
  if (!overlayView || overlayView.webContents.isDestroyed() ||
    event.sender.id !== overlayView.webContents.id || overlayState?.kind !== 'clicker-consent' ||
    !clickerWarningRespond || (action !== 'allow' && action !== 'deny')) return false;
  const respond = clickerWarningRespond;
  clickerWarningRespond = null;
  respond(action);
  return true;
});

ipcMain.handle('sidebar:transition-start', async (event, state) => {
  if (
    miniWindowMode ||
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender.id !== mainWindow.webContents.id ||
    !gameView ||
    gameView.webContents.isDestroyed() ||
    !gameViewAttached
  ) return false;
  stopGameClicker();
  const window = mainWindow;
  const view = gameView;
  cancelSidebarTransition();
  const transition = {
    sequence: ++sidebarTransitionSequence,
    epoch: gameContentEpoch,
    frame: view.webContents.mainFrame,
    expires: Date.now() + SIDEBAR_TRANSITION_TIMEOUT,
    cancel: null,
    cancelled: false,
  };
  sidebarTransition = transition;
  sidebarCollapsed = state === 'collapse';
  const targetSidebarWidth = sidebarCollapsed ? SIDEBAR_CLOSED_WIDTH : SIDEBAR_OPEN_WIDTH;
  sidebarTransitionActive = true;
  // The minimize event can precede delivery of the last sidebar click.
  if (window.isMinimized()) {
    updateLayout(false);
    return false;
  }
  if (layoutPresentationTimer) clearTimeout(layoutPresentationTimer);
  layoutPresentationTimer = null;
  let timeout;
  const cancelled = new Promise((resolve) => {
    transition.cancel = () => {
      transition.cancelled = true;
      resolve(false);
    };
    timeout = setTimeout(transition.cancel, SIDEBAR_TRANSITION_TIMEOUT);
  });
  const animate = (async () => {
    await executeSidebarTransition(transition, 'prepareViewportTransition');
    if (transition.cancelled || sidebarTransition !== transition || mainWindow !== window || gameView !== view ||
      gameContentEpoch !== transition.epoch || window.isDestroyed() || view.webContents.isDestroyed()) return false;
    if (!sidebarTransitionActive) return true;
    applyGameViewBounds(targetSidebarWidth);
    const size = window.getContentSize();
    await executeSidebarTransition(transition, 'beginViewportTransition', {
      width: Math.max(1, size[0] - targetSidebarWidth),
      height: Math.max(1, size[1] - TOP_BAR_H - BOTTOM_BAR_H),
      duration: 200,
    });
    return !transition.cancelled && sidebarTransition === transition;
  })();
  return Promise.race([animate, cancelled]).finally(() => {
    clearTimeout(timeout);
    transition.cancel = null;
  });
});

ipcMain.handle('scroll:set-level', (event, level) => {
  if (!isWindowControlSender(event) || !store.getStatus().healthy) return { level: getScrollLevel() };
  return { level: setScrollLevel(level) };
});

ipcMain.handle('scroll:set-mode', (event, mode) => {
  if (!isWindowControlSender(event) || !store.getStatus().healthy || mode !== normalizeScrollMode(mode)) {
    return { mode: currentConfig.view.scrollMode };
  }
  const updated = { ...currentConfig, view: { ...currentConfig.view, scrollMode: mode } };
  store.save(updated);
  currentConfig = updated;
  forEachGameFrame(updateFrameScroll);
  return { mode };
});

ipcMain.handle('language:set', (_, language) => {
  screenSession?.pause();
  resetTranslations();
  return setLanguage(language);
});

ipcMain.handle('appearance:set', (event, settings) => {
  if (!isWindowControlSender(event) || !store.getStatus().healthy ||
    !settings || typeof settings !== 'object' || Array.isArray(settings)) return null;
  const { themeSource, darkFullscreen } = settings;
  if ((themeSource !== undefined && themeSource !== normalizeThemeSource(themeSource)) ||
    (darkFullscreen !== undefined && typeof darkFullscreen !== 'boolean') ||
    (themeSource === undefined && darkFullscreen === undefined)) return null;
  const view = {
    ...currentConfig.view,
    themeSource: themeSource ?? currentConfig.view.themeSource,
    darkFullscreen: darkFullscreen ?? currentConfig.view.darkFullscreen,
  };
  const nextConfig = { ...currentConfig, view };
  store.save(nextConfig);
  currentConfig = nextConfig;
  applyPreferredAppearance();
  return { themeSource: view.themeSource, darkFullscreen: view.darkFullscreen };
});

ipcMain.handle('clicker:settings', async (event, settings) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id ||
    !settings || typeof settings !== 'object' || Array.isArray(settings) ||
    (Object.hasOwn(settings, 'enabled') && typeof settings.enabled !== 'boolean') ||
    (Object.hasOwn(settings, 'cps') && !Number.isFinite(settings.cps)) ||
    (Object.hasOwn(settings, 'keyCode') && !isClickerKeyCode(settings.keyCode))) return null;
  if (settings.keyCode && [currentConfig.unitScroll.leftKeyCode, currentConfig.unitScroll.rightKeyCode].includes(settings.keyCode)) {
    return getPublicClickerState();
  }
  const previousKey = currentConfig.clicker.keyCode;
  currentConfig.clicker = normalizeConfig({
    ...currentConfig, clicker: { ...currentConfig.clicker, enabled: settings.enabled ?? currentConfig.clicker.enabled,
      cps: settings.cps ?? currentConfig.clicker.cps,
      keyCode: settings.keyCode ?? currentConfig.clicker.keyCode },
  }).clicker;
  if (!currentConfig.clicker.enabled || currentConfig.clicker.keyCode !== previousKey) stopGameClicker(true);
  try {
    store.save(currentConfig);
  } finally {
    await syncGameClicker();
  }
  return getPublicClickerState();
});

ipcMain.handle('clicker:hold', async (event, held) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id ||
    typeof held !== 'boolean') return null;
  if (!held) {
    clickerPointerHeld = false;
  } else {
    if (!currentConfig.clicker.enabled || !clickerAvailable()) return getPublicClickerState();
    if (!currentConfig.clicker.acknowledged) return confirmClickerUse();
    stopUnitScroll();
    clickerPointerHeld = true;
  }
  await Promise.all([...clickerFrames.values()].filter(validClickerFrame).map(entry =>
    entry.frame.executeJavaScript(`window.__MT_AIGIS_CLICKER__?.setPointerHeld(${clickerPointerHeld})`).catch(() => {})
  ));
  return getPublicClickerState();
});

ipcMain.handle('unit-scroll:settings', (event, settings) => {
  if (!isWindowControlSender(event) || !settings || typeof settings !== 'object' || Array.isArray(settings)) return null;
  const previous = currentConfig.unitScroll;
  const next = { ...previous };
  for (const [field, value] of Object.entries(settings)) {
    if (field === 'enabled' ? typeof value !== 'boolean' :
      !['leftKeyCode', 'rightKeyCode'].includes(field) || !isClickerKeyCode(value)) return null;
    next[field] = value;
  }
  const keys = [currentConfig.clicker.keyCode, next.leftKeyCode, next.rightKeyCode].filter(Boolean);
  if (new Set(keys).size !== keys.length) return previous;
  stopUnitScroll();
  store.save({ ...currentConfig, unitScroll: next });
  currentConfig.unitScroll = next;
  return next;
});

ipcMain.handle('unit-scroll:hold', (event, direction, keyType) => {
  if (!isWindowControlSender(event) || ![-1, 0, 1].includes(direction)) return;
  if (keyType !== undefined) {
    if (direction) return changeUnitScrollKey(direction, 'toolbar', keyType);
    return;
  }
  if (!direction) return stopUnitScroll('toolbar');
  return startUnitScroll(direction, 'toolbar');
});

ipcMain.handle('telemetry:consent', (event, allowed) => {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender.id !== mainWindow.webContents.id ||
    typeof allowed !== 'boolean'
  ) return getPublicTelemetryState();
  return setTelemetryConsent(allowed);
});

ipcMain.handle('telemetry:state', (event) => {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender.id !== mainWindow.webContents.id
  ) return null;
  return getPublicTelemetryState();
});

ipcMain.handle('update:check', () => {
  return checkForUpdates();
});

ipcMain.handle('update:state', () => updateState);

ipcMain.handle('update:respond', (event, action) => {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender.id !== mainWindow.webContents.id ||
    !updatePrompt
  ) return false;
  return resolveUpdatePrompt(action);
});

ipcMain.handle('update:hide-progress', (event) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id) return false;
  return closeUpdateProgressFallback();
});

function writeClipboardText(text, clearPassword = false) {
  const write = clipboardTask.then(async () => {
    await clipboard.writeText(text);
    if (clipboardClearTimer) clearTimeout(clipboardClearTimer);
    clipboardClearTimer = null;
    if (clearPassword && text) {
      const timer = setTimeout(() => {
        clipboardTask = clipboardTask.then(async () => {
          if (clipboardClearTimer !== timer) return;
          clipboardClearTimer = null;
          if (await clipboard.readText() === text) await clipboard.writeText('');
        }).catch((error) => {
          debugLog('clipboard-clear-error', error && (error.code || error.name) || 'Error');
        });
        return clipboardTask;
      }, 60000);
      clipboardClearTimer = timer;
      timer.unref?.();
    }
    return true;
  });
  clipboardTask = write.catch(() => {});
  return write;
}

ipcMain.handle('copy:text', (_, value) => {
  return writeClipboardText(String(value || ''));
});

ipcMain.handle('config:get', () => {
  return getPublicConfig();
});

ipcMain.handle('config:save', async (event, nextConfig) => {
  if (!isWindowControlSender(event) || !gameView || !store.getStatus().healthy) return { ok: false };
  const view = gameView;
  const startup = gameSessionStartup;
  try {
    const started = await startup;
    if (view !== gameView || view.webContents.isDestroyed()) return { ok: false };
    const supplied = nextConfig?.proxy;
    if (supplied !== undefined && (!supplied || typeof supplied !== 'object' ||
      Array.isArray(supplied) || typeof supplied.enabled !== 'boolean')) return { ok: false };
    let proxy = currentConfig.proxy;
    if (supplied) {
      const { enabled, scheme, host, port } = supplied;
      proxy = { enabled, scheme, host, port };
    }
    if (!await applyProxySettings(proxy, true)) return { ok: false };
    if (!started && view === gameView && gameSessionStartup === startup) {
      gameSessionStartup = startGameSession(view);
    }
    return { ok: true };
  } catch (error) {
    debugLog('proxy-save-error', error.code || error.name);
    return { ok: false };
  }
});

const LEGACY_CREDENTIAL_FILES = [
  ...(IS_WINDOWS_X86 ? [] : [path.join(LEGACY_USER_DATA, 'credentials.json')]),
  path.join(USER_DATA, 'credentials.json'),
];

function openProfileVault(filePath) {
  return new PlainVault(filePath, () => store.getOrCreateKey());
}

function existingLegacyCredentialFiles() {
  return LEGACY_CREDENTIAL_FILES.filter((filePath) => fs.existsSync(filePath));
}

function readLegacyCredentials() {
  for (const filePath of existingLegacyCredentialFiles()) {
    try {
      const data = openProfileVault(filePath).load({ migrate: false });
      if (Object.values(data).some(Boolean)) return data;
    } catch {}
  }
  throw new Error('No readable legacy credentials were found.');
}

function migrateLegacyCredentials() {
  if (!vault) return;
  // Unlock or migrate the current vault before considering legacy files.
  if (vault.status().error) return;
  for (const filePath of existingLegacyCredentialFiles()) {
    try {
      const legacyVault = openProfileVault(filePath);
      if (!vault.exists()) {
        const data = legacyVault.load({ migrate: false });
        if (Object.values(data).some(Boolean)) vault.save(data);
      }
      legacyVault.load();
    } catch (error) {
      debugLog('legacy-vault-migrate-error', error && (error.code || error.name) || 'Error');
    }
  }
}

function maskSecret(value, length = 8) {
  if (!value) return '-';
  return '\u2022'.repeat(Math.max(length, Math.min(16, String(value).length)));
}

function vaultViewModel() {
  const status = vault?.status(true) || { exists: false, updatedAt: '', error: '' };
  const data = status.exists && !status.error ? status.data : emptyVault();
  return {
    exists: status.exists,
    updatedAt: status.updatedAt,
    error: status.error,
    available: !!vault && !status.error,
    hasLegacyData: !!vault && existingLegacyCredentialFiles().length > 0,
    fields: {
      email: data.email || '-',
      password: data.password ? maskSecret(data.password, 10) : '-',
      twofa: data.twofa ? currentTotp(data.twofa) : '-',
    },
  };
}

function decodeBase32(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let buffer = 0;
  const bytes = [];
  for (const character of String(value || '').toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    const index = alphabet.indexOf(character);
    if (index < 0) continue;
    buffer = (buffer << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function currentTotp(secret) {
  const raw = String(secret || '').trim();
  if (/^\d{6}$/.test(raw)) return raw;
  if (!/^[A-Z2-7\s-]{16,}$/i.test(raw)) return raw;
  const key = decodeBase32(secret);
  if (!key.length) return raw;
  const counter = Math.floor(Date.now() / 30000);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuffer.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = (
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3]
  ) % 1000000;
  return String(code).padStart(6, '0');
}

function requireVault(event) {
  if (!isWindowControlSender(event) || !vault) throw new Error('The password vault is unavailable.');
  return vault;
}

ipcMain.handle('vault:status', (event) => isWindowControlSender(event) ? vaultViewModel() : null);

ipcMain.handle('vault:edit-data', (event) => {
  return requireVault(event).load();
});

ipcMain.handle('vault:save', (event, payload) => {
  requireVault(event).save(payload || emptyVault());
  return vaultViewModel();
});

ipcMain.handle('vault:migrate-plaintext', (event) => {
  const activeVault = requireVault(event);
  if (activeVault.exists()) throw new Error('The password vault already exists.');
  activeVault.save(readLegacyCredentials());
  migrateLegacyCredentials();
  return vaultViewModel();
});

ipcMain.handle('vault:copy', (event, field) => {
  const data = requireVault(event).load();
  let value = '';
  if (field === 'email') value = data.email;
  else if (field === 'password') value = data.password;
  else if (field === 'twofa') value = currentTotp(data.twofa);
  else throw new Error('Unknown vault field.');
  return writeClipboardText(String(value || ''), field === 'password');
});

function assertTrustedAutofillFrame(event) {
  if (
    !gameView ||
    gameView.webContents.isDestroyed() ||
    event.sender.id !== gameView.webContents.id
  ) {
    throw new Error('Autofill is only available in the game browser.');
  }
  const frameUrl = event.senderFrame && event.senderFrame.url || '';
  if (!isTrustedAutofillUrl(frameUrl)) {
    throw new Error('Autofill is not available on this page.');
  }
}

ipcMain.handle('autofill:suggestion', (event) => {
  assertTrustedAutofillFrame(event);
  const status = vault?.status(true);
  if (!status?.exists || status.error) {
    return {
      available: false,
      label: '',
      fields: { username: false, password: false, totp: false },
    };
  }
  return { ...getAutofillSuggestion(status.data), language: effectiveLanguage() };
});

ipcMain.handle('autofill:fill', (event, payload) => {
  assertTrustedAutofillFrame(event);
  const kind = payload && payload.kind;
  const values = getAutofillValues(vault?.load() || emptyVault(), kind, currentTotp);
  return { ok: Object.values(values).some(Boolean), values };
});

ipcMain.handle('clipboard:write', (_, value) => {
  return writeClipboardText(value || '');
});

ipcMain.handle('sidebar:toggle', async (_, state) => {
  if (miniWindowMode || !mainWindow || !gameView) return;
  stopGameClicker();
  sidebarCollapsed = state === 'collapse';
  currentConfig.view.sidebarCollapsed = sidebarCollapsed;
  let saveError = null;
  try {
    store.save(currentConfig);
  } catch (error) {
    saveError = error;
  }
  sendToRenderer('sidebar:state', { collapsed: sidebarCollapsed });
  applyGameViewBounds();
  const transition = sidebarTransition;
  cancelSidebarTransition();
  if (sidebarTransitionActive) {
    sidebarTransitionActive = false;
    const completed = transition || {
      sequence: ++sidebarTransitionSequence,
      frame: gameView.webContents.mainFrame,
    };
    executeSidebarTransition(completed, 'endViewportTransition');
  } else {
    applyGamePresentation();
  }
  if (saveError) sendToRenderer('browser:error', saveError.message || String(saveError));
  return { collapsed: sidebarCollapsed };
});

ipcMain.handle('cache:clear-cookies', async () => {
  if (!gameView || gameView.webContents.isDestroyed()) return false;
  try {
    const session = gameView.webContents.session;
    await session.clearStorageData({ storages: ['cookies'] });
    await session.cookies.flushStore();
    currentConfig.session.cookies = [];
    store.save(currentConfig);
    debugLog('cache-clear-cookies', 'ok');
    return true;
  } catch (e) {
    debugLog('cache-clear-cookies-error', e && e.message ? e.message : String(e));
    return false;
  }
});

async function getCacheStats(force = false) {
  if (cacheClearTask) await cacheClearTask.catch(() => null);
  if (!force && cacheStatsCache && Date.now() - cacheStatsAt < CACHE_STATS_TTL_MS) {
    return cacheStatsCache;
  }
  if (cacheStatsTask) return cacheStatsTask;
  const task = (async () => {
    const session = gameView && !gameView.webContents.isDestroyed()
      ? gameView.webContents.session
      : null;
    const cacheBytes = session ? await session.getCacheSize() : 0;
    cacheStatsCache = {
      httpBytes: cacheBytes,
      diskBytes: cacheBytes,
    };
    cacheStatsAt = Date.now();
    return cacheStatsCache;
  })();
  cacheStatsTask = task;
  try {
    return await task;
  } finally {
    if (cacheStatsTask === task) cacheStatsTask = null;
  }
}

ipcMain.handle('cache:clear-cache', async () => {
  try {
    if (cacheClearTask) {
      await cacheClearTask;
    } else {
      const task = (async () => {
        if (cacheStatsTask) await cacheStatsTask.catch(() => null);
        if (gameView && !gameView.webContents.isDestroyed()) {
          const session = gameView.webContents.session;
          await session.clearCache();
          await session.clearCodeCaches({}).catch(() => {});
          await session.clearStorageData({
            storages: ['serviceworkers', 'cachestorage', 'shadercache'],
          });
          await session.closeAllConnections();
        }
        cacheStatsCache = null;
        cacheStatsAt = 0;
      })();
      cacheClearTask = task;
      try {
        await task;
      } finally {
        if (cacheClearTask === task) cacheClearTask = null;
      }
    }
    debugLog('cache-clear-all', 'ok');
    return { ok: true, stats: await getCacheStats(true) };
  } catch (e) {
    debugLog('cache-clear-all-error', e && e.message ? e.message : String(e));
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
});

ipcMain.handle('cache:stats', async (_, force) => {
  return getCacheStats(!!force);
});

app.whenReady().then(() => {
  initializeProfile();
  migrateLegacyCredentials();
  configureAboutPanel();
  setupAutoUpdater();
  Menu.setApplicationMenu(buildAppMenu());
  nativeTheme.on('updated', updateNativeAppearance);
  screen.on('display-metrics-changed', () => {
    updateDesktopWindowMinimum();
    updateLayout(false);
  });
  createWindow();
  if (!isUpdateProgressPreview()) setTimeout(() => checkForUpdates(), 3000);
  app.on('activate', () => {
    if (quitAfterFlush) return;
    if (miniWindowMode) closeMiniWindow();
    else if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed() || quitAfterFlush) return;
    if (miniWindowMode) {
      closeMiniWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', (event) => {
  if (quitFlushComplete) return;
  event.preventDefault();
  if (quitAfterFlush) return;
  quitAfterFlush = true;
  stopGameClicker(true);
  stopAnonymousUsageForWindow();
  flushSessionData('before-quit').finally(() => flushDebugLog()).finally(() => {
    quitFlushComplete = true;
    app.quit();
  });
});

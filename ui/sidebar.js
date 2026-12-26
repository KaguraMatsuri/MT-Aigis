(function () {
  'use strict';

  var api = window.mtAigis;
  if (!api) return;

  var vaultState = null;
  var storageStatus = null;
  var scrollModePending = false;
  var scrollLevelRequest = null;
  var gameNewsState = null;
  var currentGameNewsUrl = '';
  var currentNewsOverlay = null;
  var translationSettings = null;
  var sidebarTransitionTask = null;
  var pingTasks = {};
  var networkStatus = null;
  var networkStatusTask = null;
  var volumeEditing = false;
  var volumeTimer = null;
  var volumeRequestRevision = 0;
  var volumeRequests = 0;
  var audioRevision = -1;
  var sidebarScrolling = false;
  var sidebarScrollIdleTimer = null;
  var customUrlEditing = false;
  var cookieConfirmTimer = null;
  var currentLanguage = 'zh';
  var updateStatus = null;
  var telemetryState = null;
  var telemetryConsentRequestPending = false;
  var alwaysOnTopEnabled = false;
  var alwaysOnTopRequestPending = false;
  var clickerState = null;
  var clickerPointerHeld = false;
  var clickerUiKeyHeld = false;
  var clickerCpsEditing = false;
  var clickerSettingsRevision = 0;
  var scrollLabels = {
    zh: ['极缓', '缓慢', '标准', '灵敏', '快速'],
    'zh-Hant': ['極慢', '緩慢', '標準', '靈敏', '快速'],
    en: ['Very slow', 'Slow', 'Normal', 'Responsive', 'Fast'],
    ja: ['極遅', '遅い', '標準', '敏感', '高速'],
  };
  var i18n = {
    zh: {
      tabGame: '游戏',
      tabVault: '密码库',
      tabSettings: '设置',
      clientTitle: '千年战争 Aigis',
      back: '后退',
      reload: '重新加载',
      next: '前进',
      clickerLabel: '跳过剧情',
      clickerBinding: '绑定的按键',
      miniWindow: '摸鱼模式',
      miniReveal: '鼠标移动过来显示 移走隐藏',
      miniOpacity: '透明度',
      custom: '自定义',
      customUrl: '链接',
      aboutKicker: '关于',
      scrollResponse: '滚动',
      scrollAdjusted: '自定义速度',
      storageTemporary: '系统密钥环不可用。当前设置和登录状态只保留到退出，密码库已暂停。',
      storageLocked: '无法解锁已保存的配置。游戏连接已暂停，请解锁系统密钥存储后重启。',
      vaultUnavailable: '密码库不可用',
      network: '连接状态',
      testConnection: '连接测试',
      exitIp: '出口 IP',
      gameCache: '游戏缓存',
      refresh: '刷新',
      diskCache: '磁盘缓存',
      clearGameCache: '清除游戏缓存',
      clearCookies: '清除 Cookies',
      vaultTitle: '密码库',
      edit: '编辑',
      email: '邮箱',
      password: '密码',
      settingsTitle: '设置',
      language: '语言',
      languageHelp: '默认跟随系统语言。',
      langAuto: '自动',
      colorMode: '颜色模式',
      colorModeSystem: '跟随系统',
      colorModeLight: '浅色',
      colorModeDark: '深色',
      darkFullscreen: '暗色全屏幕',
      telemetryTitle: '使用人数',
      telemetryOnline: '同时在线',
      telemetryDaily: '今日活跃',
      telemetryTotal: '累计使用',
      telemetryJoin: '参与',
      telemetryStop: '停止',
      telemetryPending: '等待您的选择',
      telemetryDisabled: '未参与匿名统计',
      telemetryUnconfigured: '统计服务尚未配置',
      telemetryConnecting: '正在同步匿名统计',
      telemetryReady: '匿名安装统计已更新',
      telemetryUnavailable: '暂时无法获取匿名统计',
      telemetryConsentKicker: '首次启动',
      telemetryConsentTitle: '您好！',
      telemetryConsentBody: '出于一点点私心，开发者希望收集一下用户人数和在线人数，您可以通过下方选项选择是否同意。客户端只会发送随机匿名编号的不可逆哈希和在线心跳，用于安全地记录“用户 +1”；不会发送 DMM 账号、Cookie、硬件信息、页面或其他使用内容。如果您不希望被收集此数据，请点击“不允许”，这个请求弹窗将不会再弹出。谢谢您！！！',
      telemetryAllow: '允许',
      telemetryDeny: '不允许',
      pinWindow: '窗口置顶',
      unpinWindow: '取消置顶',
      updates: '更新',
      checkNow: '检查',
      version: '版本',
      author: '作者',
      contact: '联系方式',
      gameName: '千年战争 Aigis',
      qqServer: 'QQ',
      muted: '恢复声音',
      unmuted: '静音游戏',
      volume: '音量',
      ready: '准备就绪',
      copied: '已复制',
      cacheClearing: '清除中...',
      clearAgain: '再次点击确认退出登录',
      cookiesCleared: 'Cookies 已清除',
      cacheClearedButton: '已清除',
      scrollSaved: '滚动已调整',
      languageSaved: '语言已保存',
      starting: '正在启动',
      loading: '加载中',
      gameSession: '游戏会话',
      error: '错误',
      expandSidebar: '展开侧栏',
      collapseSidebar: '折叠侧栏',
      zoomOut: '缩小',
      zoomIn: '放大',
      detectingRegion: '检测地区中',
      detecting: '检测中',
      calculating: '计算中',
      unavailable: '不可用',
      unknownRegion: '地区未知',
      dmmIpWarning: 'DMM 通常要求日本出口 IP，请切换节点后重新加载。',
      networkRefreshed: '网络信息已刷新',
      networkFailed: '检测失败',
      proxyTitle: '自定义代理',
      proxyDefault: '默认',
      proxyHost: '域名或 IP',
      proxyPort: '端口',
      proxyReloadHint: '切换线路会重新加载一次游戏页面，可能打断当前操作。',
      translationTitle: 'AI 翻译',
      translationEndpoint: 'API 地址',
      translationKey: 'API 密钥',
      translationKeepKey: '留空保留已保存的密钥。',
      translationModel: '模型',
      translationTest: '测试',
      translationAutoNews: '自动翻译公告',
      translationInvalid: '请填写完整的服务地址与模型.',
      translationNewKey: '更换 API 地址后，请重新输入密钥。',
      translationStorage: '无法保存翻译设置，请检查系统密钥存储。',
      translateScreen: '截图翻译',
      translatingScreen: '正在翻译截图…',
      translationConfig: '请先在设置中配置 AI 翻译。',
      translationUnavailable: '请在游戏画面就绪后重试。',
      translationFailed: '翻译失败，请检查 API 地址、密钥和模型。',
      pingFailed: '失败',
      translationBalance: '余额不足',
      translationInvalidKey: '密钥错误',
      pingTimeout: '连接超时',
      readFailed: '读取失败',
      vaultMissing: '密码库未创建',
      vaultSaved: '密码库已保存',
      vaultCreate: '点击编辑按钮开始编辑。',
      vaultCopy: '点击即可复制',
      editing: '正在编辑',
      emailLogin: '邮箱 / Login ID',
      twofaSecret: '2FA / TOTP Secret',
      cancel: '取消',
      save: '保存',
      legacyTitle: '检测到旧版密码',
      legacyCopy: '可以导入当前资料。',
      legacyImport: '导入旧版密码',
      clearFailed: '清除失败',
      saved: '已保存',
      imported: '已导入',
      loadFailed: '加载失败',
      nextUpdate: '下个版本',
      downloadUpdate: '下载更新',
      updateLater: '稍后',
      updateNotesEmpty: '无法显示更新内容, 可能 Github 调用额度已用完. 但更新仍然可以继续.',
      newsKicker: '游戏动态',
      gameNews: '更新公告',
      newsLoading: '正在获取官方公告...',
      newsEmpty: '暂无官方公告',
      newsFailed: '官方公告暂时无法获取',
      newsOpen: '打开官方公告',
      categoryUpdate: '更新',
      categoryMainte: '维护',
      categoryDefect: '故障',
      categoryCampaign: '活动',
      categoryImportant: '重要',
      newsDetailLoading: '正在加载公告正文...',
      newsDetailFailed: '公告正文暂时无法获取，可前往官网查看。',
      newsClose: '关闭',
      newsVisitOfficial: '前往官网',
    },
    'zh-Hant': {
      tabGame: '遊戲',
      tabVault: '密碼庫',
      tabSettings: '設定',
      clientTitle: '千年戰爭 Aigis',
      back: '上一頁',
      reload: '重新載入',
      next: '下一頁',
      clickerLabel: '跳過劇情',
      clickerBinding: '綁定的按鍵',
      miniWindow: '摸魚模式',
      miniReveal: '滑鼠移入顯示，移出隱藏',
      miniOpacity: '透明度',
      custom: '自訂',
      customUrl: '連結',
      aboutKicker: '關於',
      scrollResponse: '捲動',
      scrollAdjusted: '自訂速度',
      storageTemporary: '系統密鑰圈無法使用。目前設定和登入狀態只保留到結束，密碼庫已暫停。',
      storageLocked: '無法解鎖已儲存的設定。遊戲連線已暫停，請解鎖系統密鑰儲存後重新啟動。',
      vaultUnavailable: '密碼庫無法使用',
      network: '連線狀態',
      testConnection: '連線測試',
      exitIp: '出口 IP',
      gameCache: '遊戲快取',
      refresh: '重新整理',
      diskCache: '磁碟快取',
      clearGameCache: '清除遊戲快取',
      clearCookies: '清除 Cookies',
      vaultTitle: '密碼庫',
      edit: '編輯',
      email: '電子郵件',
      password: '密碼',
      settingsTitle: '設定',
      language: '語言',
      languageHelp: '預設跟隨系統語言。',
      langAuto: '自動',
      colorMode: '色彩模式',
      colorModeSystem: '跟隨系統',
      colorModeLight: '淺色',
      colorModeDark: '深色',
      darkFullscreen: '暗色全螢幕',
      telemetryTitle: '使用人數',
      telemetryOnline: '同時在線',
      telemetryDaily: '今日活躍',
      telemetryTotal: '累計使用',
      telemetryJoin: '參與',
      telemetryStop: '停止',
      telemetryPending: '等待您的選擇',
      telemetryDisabled: '未參與匿名統計',
      telemetryUnconfigured: '統計服務尚未設定',
      telemetryConnecting: '正在同步匿名統計',
      telemetryReady: '匿名安裝統計已更新',
      telemetryUnavailable: '暫時無法取得匿名統計',
      telemetryConsentKicker: '首次啟動',
      telemetryConsentTitle: '您好！',
      telemetryConsentBody: '出於一點點私心，開發者希望收集一下使用人數和在線人數，您可以透過下方選項選擇是否同意。用戶端只會傳送隨機匿名編號的不可逆雜湊和在線心跳，用於安全地記錄「使用者 +1」；不會傳送 DMM 帳號、Cookie、硬體資訊、頁面或其他使用內容。如果您不希望被收集此資料，請點擊「不允許」，這個請求視窗將不會再出現。謝謝您！！！',
      telemetryAllow: '允許',
      telemetryDeny: '不允許',
      pinWindow: '視窗置頂',
      unpinWindow: '取消置頂',
      updates: '更新',
      checkNow: '檢查',
      version: '版本',
      author: '作者',
      contact: '聯絡方式',
      gameName: '千年戰爭 Aigis',
      qqServer: 'QQ',
      muted: '恢復聲音',
      unmuted: '靜音遊戲',
      volume: '音量',
      ready: '準備就緒',
      copied: '已複製',
      cacheClearing: '清除中...',
      clearAgain: '再次點擊確認登出',
      cookiesCleared: 'Cookies 已清除',
      cacheClearedButton: '已清除',
      scrollSaved: '捲動已調整',
      languageSaved: '語言已儲存',
      starting: '正在啟動',
      loading: '載入中',
      gameSession: '遊戲工作階段',
      error: '錯誤',
      expandSidebar: '展開側欄',
      collapseSidebar: '收合側欄',
      zoomOut: '縮小',
      zoomIn: '放大',
      detectingRegion: '偵測地區中',
      detecting: '偵測中',
      calculating: '計算中',
      unavailable: '無法使用',
      unknownRegion: '地區未知',
      dmmIpWarning: 'DMM 通常要求日本出口 IP，請切換節點後重新載入。',
      networkRefreshed: '網路資訊已重新整理',
      networkFailed: '偵測失敗',
      proxyTitle: '自訂代理',
      proxyDefault: '預設',
      proxyHost: '網域名稱或 IP',
      proxyPort: '連接埠',
      proxyReloadHint: '切換連線會重新載入一次遊戲頁面，可能中斷目前的操作。',
      translationTitle: 'AI 翻譯',
      translationEndpoint: 'API 位址',
      translationKey: 'API 金鑰',
      translationKeepKey: '留空以保留已儲存的金鑰。',
      translationModel: '模型',
      translationTest: '測試',
      translationAutoNews: '自動翻譯公告',
      translationInvalid: '請填寫完整的服務位址與模型.',
      translationNewKey: '更換 API 位址後，請重新輸入金鑰。',
      translationStorage: '無法儲存翻譯設定，請檢查系統金鑰儲存區。',
      translateScreen: '截圖翻譯',
      translatingScreen: '正在翻譯截圖…',
      translationConfig: '請先在設定中配置 AI 翻譯。',
      translationUnavailable: '請在遊戲畫面就緒後再試。',
      translationFailed: '翻譯失敗，請檢查 API 位址、金鑰和模型。',
      pingFailed: '失敗',
      translationBalance: '餘額不足',
      translationInvalidKey: '金鑰錯誤',
      pingTimeout: '連線逾時',
      readFailed: '讀取失敗',
      vaultMissing: '密碼庫未建立',
      vaultSaved: '密碼庫已儲存',
      vaultCreate: '點擊編輯按鈕開始編輯。',
      vaultCopy: '點擊即可複製',
      editing: '正在編輯',
      emailLogin: '電子郵件 / Login ID',
      twofaSecret: '2FA / TOTP Secret',
      cancel: '取消',
      save: '儲存',
      legacyTitle: '偵測到舊版密碼',
      legacyCopy: '可以匯入目前資料。',
      legacyImport: '匯入舊版密碼',
      clearFailed: '清除失敗',
      saved: '已儲存',
      imported: '已匯入',
      loadFailed: '載入失敗',
      nextUpdate: '下個版本',
      downloadUpdate: '下載更新',
      updateLater: '稍後',
      updateNotesEmpty: '無法顯示更新內容, 可能 Github 呼叫額度已用完. 但更新仍然可以繼續.',
      newsKicker: '遊戲動態',
      gameNews: '更新公告',
      newsLoading: '正在取得官方公告...',
      newsEmpty: '暫無官方公告',
      newsFailed: '暫時無法取得官方公告',
      newsOpen: '開啟官方公告',
      categoryUpdate: '更新',
      categoryMainte: '維護',
      categoryDefect: '故障',
      categoryCampaign: '活動',
      categoryImportant: '重要',
      newsDetailLoading: '正在載入公告內文...',
      newsDetailFailed: '暫時無法取得公告內文，可前往官網查看。',
      newsClose: '關閉',
      newsVisitOfficial: '前往官網',
    },
    en: {
      tabGame: 'Game',
      tabVault: 'Vault',
      tabSettings: 'Settings',
      clientTitle: '千年戦争アイギス',
      back: 'Back',
      reload: 'Reload',
      next: 'Next',
      custom: 'Custom',
      clickerLabel: 'Skip Story',
      clickerBinding: 'Key Binding',
      miniWindow: 'Mini Window mode',
      miniReveal: 'Show on hover and hide when the pointer leaves',
      miniOpacity: 'Opacity',
      customUrl: 'Link',
      aboutKicker: 'About',
      scrollResponse: 'Scroll',
      scrollAdjusted: 'Custom speed',
      storageTemporary: 'The system keyring is unavailable. Settings and sign-in last until you quit. The password vault is disabled.',
      storageLocked: 'Saved settings could not be unlocked. The game connection is paused. Unlock system credential storage and restart.',
      vaultUnavailable: 'Password vault unavailable',
      network: 'Network',
      testConnection: 'Test',
      exitIp: 'Exit IP',
      gameCache: 'Game Cache',
      refresh: 'Refresh',
      diskCache: 'Disk Cache',
      clearGameCache: 'Clear Game Cache',
      clearCookies: 'Clear Cookies',
      vaultTitle: 'Vault',
      edit: 'Edit',
      email: 'Email',
      password: 'Password',
      settingsTitle: 'Settings',
      language: 'Language',
      languageHelp: 'Follows system language by default.',
      langAuto: 'Auto',
      colorMode: 'Color Mode',
      colorModeSystem: 'System',
      colorModeLight: 'Light',
      colorModeDark: 'Dark',
      darkFullscreen: 'Dark in Full Screen',
      telemetryTitle: 'Usage Counts',
      telemetryOnline: 'Online Now',
      telemetryDaily: 'Active Today',
      telemetryTotal: 'All-time Installs',
      telemetryJoin: 'Join',
      telemetryStop: 'Stop',
      telemetryPending: 'Waiting for your choice',
      telemetryDisabled: 'Anonymous usage is disabled',
      telemetryUnconfigured: 'Usage service is not configured',
      telemetryConnecting: 'Syncing anonymous usage',
      telemetryReady: 'Anonymous installation counts updated',
      telemetryUnavailable: 'Anonymous usage counts are temporarily unavailable',
      telemetryConsentKicker: 'First Launch',
      telemetryConsentTitle: 'Hello!',
      telemetryConsentBody: 'As a small personal favor, the developer would like to count how many installations use MT-Aigis and how many are online. Please choose below. The client sends only an irreversible hash of a random anonymous identifier and an online heartbeat to record “user +1”; it never sends a DMM account, cookies, hardware information, pages, or other usage content. If you choose “Don’t Allow,” this request will never appear again. Thank you!!!',
      telemetryAllow: 'Allow',
      telemetryDeny: 'Don’t Allow',
      pinWindow: 'Keep Window on Top',
      unpinWindow: 'Stop Keeping Window on Top',
      updates: 'Updates',
      checkNow: 'Check',
      version: 'Version',
      author: 'Author',
      contact: 'Contact',
      gameName: 'Millennium War Aigis',
      qqServer: 'QQ',
      muted: 'Unmute',
      unmuted: 'Mute Game',
      volume: 'Volume',
      ready: 'Ready',
      copied: 'Copied',
      cacheClearing: 'Clearing...',
      clearAgain: 'Click again to sign out',
      cookiesCleared: 'Cookies cleared',
      cacheClearedButton: 'Cleared',
      scrollSaved: 'Scroll setting saved',
      languageSaved: 'Language saved',
      starting: 'Starting',
      loading: 'Loading',
      gameSession: 'Game Session',
      error: 'Error',
      expandSidebar: 'Expand Sidebar',
      collapseSidebar: 'Collapse Sidebar',
      zoomOut: 'Zoom Out',
      zoomIn: 'Zoom In',
      detectingRegion: 'Checking region',
      detecting: 'Checking',
      calculating: 'Calculating',
      unavailable: 'Unavailable',
      unknownRegion: 'Region unknown',
      dmmIpWarning: 'DMM usually requires a Japan exit IP. Switch node, then Reload.',
      networkRefreshed: 'Network info refreshed',
      networkFailed: 'Check failed',
      proxyTitle: 'Custom proxy',
      proxyDefault: 'Default',
      proxyHost: 'Domain name or IP',
      proxyPort: 'Port',
      proxyReloadHint: 'Switching connections reloads the game page and may interrupt what you are doing.',
      translationTitle: 'AI translation',
      translationEndpoint: 'API endpoint',
      translationKey: 'API key',
      translationKeepKey: 'Leave blank to keep the saved key.',
      translationModel: 'Model',
      translationTest: 'Test',
      translationAutoNews: 'Auto-translate notices',
      translationInvalid: 'Enter the full service address and model.',
      translationNewKey: 'Re-enter the API key for the new endpoint.',
      translationStorage: 'Cannot save translation settings. Check your system key store.',
      translateScreen: 'Translate screenshot',
      translatingScreen: 'Translating screenshot…',
      translationConfig: 'Set up AI translation in Settings first.',
      translationUnavailable: 'Try again when the game is ready.',
      translationFailed: 'Translation failed. Check your API endpoint, key and model.',
      pingFailed: 'Failed',
      translationBalance: 'Insufficient balance',
      translationInvalidKey: 'Invalid API key',
      pingTimeout: 'Connection timed out',
      readFailed: 'Read failed',
      vaultMissing: 'Vault not created',
      vaultSaved: 'Vault saved',
      vaultCreate: 'Click Edit to start editing.',
      vaultCopy: 'Click to copy',
      editing: 'Editing',
      emailLogin: 'Email / Login ID',
      twofaSecret: '2FA / TOTP Secret',
      cancel: 'Cancel',
      save: 'Save',
      legacyTitle: 'Legacy vault found',
      legacyCopy: 'Import it into the current profile.',
      legacyImport: 'Import Legacy Vault',
      clearFailed: 'Clear failed',
      saved: 'Saved',
      imported: 'Imported',
      loadFailed: 'Load failed',
      nextUpdate: 'Next Version',
      downloadUpdate: 'Download Update',
      updateLater: 'Later',
      updateNotesEmpty: 'Unable to display update details. The Github API rate limit may have been reached. You can still continue the update.',
      newsKicker: 'Game News',
      gameNews: 'Update Notices',
      newsLoading: 'Loading official notices...',
      newsEmpty: 'No official notices',
      newsFailed: 'Official notices unavailable',
      newsOpen: 'Open official notice',
      categoryUpdate: 'Update',
      categoryMainte: 'Maintenance',
      categoryDefect: 'Issue',
      categoryCampaign: 'Event',
      categoryImportant: 'Important',
      newsDetailLoading: 'Loading notice...',
      newsDetailFailed: 'The notice could not be loaded. You can view it on the official site.',
      newsClose: 'Close',
      newsVisitOfficial: 'Official Site',
    },
    ja: {
      tabGame: 'ゲーム',
      tabVault: 'パスワード',
      tabSettings: '設定',
      clientTitle: '千年戦争アイギス',
      back: '戻る',
      reload: '再読み込み',
      next: '進む',
      clickerLabel: 'ストーリースキップ',
      clickerBinding: '割り当てキー',
      miniWindow: 'ミニウィンドウモード',
      miniReveal: 'マウスを乗せると表示し、離すと非表示',
      miniOpacity: '不透明度',
      custom: 'カスタム',
      customUrl: 'リンク',
      aboutKicker: '情報',
      scrollResponse: 'スクロール',
      scrollAdjusted: '速度を指定',
      storageTemporary: 'システムのキーリングを利用できません。設定とログイン状態は終了時まで保持されます。パスワード保管庫は無効です。',
      storageLocked: '保存済みの設定を解除できないため、ゲームの接続を一時停止しました。システムの資格情報をロック解除して再起動してください。',
      vaultUnavailable: 'パスワード保管庫を利用できません',
      network: '接続状態',
      testConnection: 'テスト',
      exitIp: '出口 IP',
      gameCache: 'ゲームキャッシュ',
      refresh: '更新',
      diskCache: 'ディスクキャッシュ',
      clearGameCache: 'ゲームキャッシュを消去',
      clearCookies: 'Cookies を消去',
      vaultTitle: 'パスワード',
      edit: '編集',
      email: 'メール',
      password: 'パスワード',
      settingsTitle: '設定',
      language: '言語',
      languageHelp: '既定ではシステム言語に従います。',
      langAuto: '自動',
      colorMode: 'カラーモード',
      colorModeSystem: 'システムに合わせる',
      colorModeLight: 'ライト',
      colorModeDark: 'ダーク',
      darkFullscreen: '全画面時はダークモード',
      telemetryTitle: '利用数',
      telemetryOnline: '現在オンライン',
      telemetryDaily: '本日の利用',
      telemetryTotal: '累計利用',
      telemetryJoin: '参加する',
      telemetryStop: '停止する',
      telemetryPending: '選択をお待ちしています',
      telemetryDisabled: '匿名統計には参加していません',
      telemetryUnconfigured: '統計サービスは未設定です',
      telemetryConnecting: '匿名統計を同期中',
      telemetryReady: '匿名インストール数を更新しました',
      telemetryUnavailable: '匿名統計を一時的に取得できません',
      telemetryConsentKicker: '初回起動',
      telemetryConsentTitle: 'こんにちは！',
      telemetryConsentBody: '開発者のささやかなお願いとして、MT-Aigis の利用数とオンライン数を数えたいと考えています。下の選択肢から同意するかをお選びください。クライアントが送信するのは、ランダムな匿名 ID の不可逆ハッシュとオンライン・ハートビートだけで、「利用者 +1」を安全に記録するために使います。DMM アカウント、Cookie、ハードウェア情報、閲覧ページ、その他の利用内容は送信しません。「許可しない」を選ぶと、この確認は今後表示されません。ありがとうございます！！！',
      telemetryAllow: '許可する',
      telemetryDeny: '許可しない',
      pinWindow: 'ウインドウを最前面に表示',
      unpinWindow: '最前面表示を解除',
      updates: '更新',
      checkNow: '確認',
      version: 'バージョン',
      author: '作者',
      contact: '連絡先',
      gameName: '千年戦争アイギス',
      qqServer: 'QQ',
      muted: '音声を戻す',
      unmuted: 'ゲームをミュート',
      volume: '音量',
      ready: '準備完了',
      copied: 'コピーしました',
      cacheClearing: '消去中...',
      clearAgain: '再クリックでログアウト',
      cookiesCleared: 'Cookies を消去しました',
      cacheClearedButton: '消去済み',
      scrollSaved: 'スクロール設定を保存しました',
      languageSaved: '言語を保存しました',
      starting: '起動中',
      loading: '読み込み中',
      gameSession: 'ゲームセッション',
      error: 'エラー',
      expandSidebar: 'サイドバーを表示',
      collapseSidebar: 'サイドバーを隠す',
      zoomOut: '縮小',
      zoomIn: '拡大',
      detectingRegion: '地域を確認中',
      detecting: '確認中',
      calculating: '計算中',
      unavailable: '利用不可',
      unknownRegion: '地域不明',
      dmmIpWarning: 'DMM は通常、日本の出口 IP が必要です。ノードを切り替えて再読み込みしてください。',
      networkRefreshed: 'ネットワーク情報を更新しました',
      networkFailed: '確認失敗',
      proxyTitle: 'カスタムプロキシ',
      proxyDefault: 'デフォルト',
      proxyHost: 'ドメイン名または IP',
      proxyPort: 'ポート',
      proxyReloadHint: '接続を切り替えるとゲームページが再読み込みされ、操作が中断されることがあります。',
      translationTitle: 'AI 翻訳',
      translationEndpoint: 'API エンドポイント',
      translationKey: 'API キー',
      translationKeepKey: '空欄のままにすると保存済みのキーを使用します。',
      translationModel: 'モデル',
      translationTest: 'テスト',
      translationAutoNews: 'お知らせを自動翻訳',
      translationInvalid: 'サービスの完全なアドレスとモデルを入力してください.',
      translationNewKey: 'API の変更後はキーを再入力してください。',
      translationStorage: '翻訳設定を保存できません。システムのキーストアを確認してください。',
      translateScreen: 'スクリーンショット翻訳',
      translatingScreen: 'スクリーンショットを翻訳中…',
      translationConfig: '設定で AI 翻訳を設定してください。',
      translationUnavailable: 'ゲーム画面が表示されたら、もう一度お試しください。',
      translationFailed: '翻訳できません。API の URL、キー、モデルを確認してください。',
      pingFailed: '失敗',
      translationBalance: '残高不足',
      translationInvalidKey: 'API キーが無効です',
      pingTimeout: '接続タイムアウト',
      readFailed: '読み取り失敗',
      vaultMissing: 'パスワード未作成',
      vaultSaved: 'パスワード保存済み',
      vaultCreate: '編集ボタンを押すと編集できます。',
      vaultCopy: 'クリックでコピー',
      editing: '編集中',
      emailLogin: 'メール / Login ID',
      twofaSecret: '2FA / TOTP Secret',
      cancel: 'キャンセル',
      save: '保存',
      legacyTitle: '旧形式のパスワードを検出',
      legacyCopy: '現在のプロファイルへ取り込めます。',
      legacyImport: '旧形式を取り込む',
      clearFailed: '消去失敗',
      saved: '保存しました',
      imported: '取り込みました',
      loadFailed: '読み込み失敗',
      nextUpdate: '次のバージョン',
      downloadUpdate: 'アップデートをダウンロード',
      updateLater: '後で',
      updateNotesEmpty: '更新内容を表示できません. Github API の呼び出し上限に達した可能性があります. 更新は引き続き実行できます.',
      newsKicker: 'ゲーム情報',
      gameNews: '更新のお知らせ',
      newsLoading: '公式のお知らせを取得中...',
      newsEmpty: '公式のお知らせはありません',
      newsFailed: '公式のお知らせを取得できません',
      newsOpen: '公式のお知らせを開く',
      categoryUpdate: '更新',
      categoryMainte: 'メンテナンス',
      categoryDefect: '不具合',
      categoryCampaign: 'キャンペーン',
      categoryImportant: '重要',
      newsDetailLoading: 'お知らせを読み込み中...',
      newsDetailFailed: 'お知らせを取得できません。公式サイトで確認できます。',
      newsClose: '閉じる',
      newsVisitOfficial: '公式サイトへ',
    },
  };

  var pingFields = {
    proton: byId('ping-proton'),
    google: byId('ping-google'),
    dmm: byId('ping-dmm'),
    bilibili: byId('ping-bilibili'),
  };
  var newsCategoryKeys = {
    update: 'categoryUpdate',
    mainte: 'categoryMainte',
    defect: 'categoryDefect',
    campaign: 'categoryCampaign',
    important: 'categoryImportant',
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function t(key) {
    return (i18n[currentLanguage] && i18n[currentLanguage][key]) || i18n.zh[key] || key;
  }

  function errorText(error) {
    return error && error.message ? error.message : String(error);
  }

  function formatBytes(bytes) {
    var value = Number(bytes) || 0;
    if (value < 1024) return value + ' B';
    if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB';
    return (value / 1024 / 1024).toFixed(1) + ' MB';
  }

  function setRuntime(message, isError) {
    var element = byId('runtime-message');
    element.textContent = message || '';
    element.classList.toggle('error', !!isError);
  }

  function setSettingsMessage(message, isError) {
    var element = byId('settings-message');
    element.textContent = message || '';
    element.classList.toggle('error', !!isError);
  }

  function setVaultMessage(message, isError) {
    var element = byId('vault-message');
    element.textContent = message || '';
    element.classList.toggle('error', !!isError);
  }

  function applyAlwaysOnTopState(enabled) {
    alwaysOnTopEnabled = !!enabled;
    var button = byId('btn-always-on-top');
    button.setAttribute('aria-pressed', String(alwaysOnTopEnabled));
    button.setAttribute('aria-label', t(alwaysOnTopEnabled ? 'unpinWindow' : 'pinWindow'));
    button.title = t(alwaysOnTopEnabled ? 'unpinWindow' : 'pinWindow');
  }

  function renderStorageNotice() {
    var notice = byId('storage-notice');
    var key = storageStatus.temporary ? 'storageTemporary' : storageStatus.healthy === false ? 'storageLocked' : '';
    notice.hidden = !key;
    notice.textContent = key ? t(key) : '';
  }

  function applyLanguage(language) {
    currentLanguage = ['zh', 'zh-Hant', 'en', 'ja'].indexOf(language) >= 0 ? language : 'zh';
    document.documentElement.lang = currentLanguage === 'zh' ? 'zh-CN' : currentLanguage;
    document.querySelectorAll('[data-i18n]').forEach(function (element) {
      element.textContent = t(element.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (element) {
      element.setAttribute('aria-label', t(element.dataset.i18nAria));
    });
    document.querySelectorAll('[data-i18n-title]').forEach(function (element) {
      element.title = t(element.dataset.i18nTitle);
    });
    byId('qq-label').textContent = t('qqServer');
    byId('btn-custom-url').textContent = t(customUrlEditing ? 'save' : 'custom');
    byId('runtime-message').textContent = byId('runtime-message').textContent || t('ready');
    syncMuteState(byId('btn-mute').classList.contains('muted'));
    applyAlwaysOnTopState(alwaysOnTopEnabled);
    updateScrollControl(byId('scroll-level').value || 5);
    renderClickerLabels();
    updateUpdateState(updateStatus);
    if (storageStatus) renderStorageNotice();
    if (vaultState) renderVault(vaultState);
    if (networkStatus) renderNetworkStatus(networkStatus);
    if (gameNewsState) renderGameNews(gameNewsState);
    if (telemetryState) renderTelemetryState(telemetryState);
  }

  function showPage(name) {
    document.querySelectorAll('.tab').forEach(function (button) {
      button.classList.toggle('active', button.dataset.page === name);
    });
    document.querySelectorAll('.page').forEach(function (page) {
      page.classList.toggle('active', page.id === 'page-' + name);
    });
    syncVaultPolling();
    if (name === 'game') {
      refreshBrowserState();
      refreshCache(false);
    }
  }

  function applySidebarState(collapsed, notifyMain) {
    var sidebar = byId('sidebar');
    var wasCollapsed = sidebar.classList.contains('collapsed');
    sidebar.classList.toggle('collapsed', collapsed);
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    var toggleButton = byId('btn-toggle-sidebar');
    toggleButton.title = collapsed ? t('expandSidebar') : t('collapseSidebar');
    toggleButton.setAttribute('aria-label', collapsed ? t('expandSidebar') : t('collapseSidebar'));
    toggleButton.setAttribute('aria-expanded', String(!collapsed));
    if (notifyMain) api.invoke('sidebar:toggle', collapsed ? 'collapse' : 'expand');
    if (wasCollapsed && !collapsed && byId('page-game').classList.contains('active')) {
      refreshBrowserState();
      refreshCache(false);
    }
    if (wasCollapsed !== collapsed && byId('page-vault').classList.contains('active')) syncVaultPolling();
  }

  function waitForSidebarTransition(sidebar) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return Promise.resolve(true);
    }
    return new Promise(function (resolve) {
      var settled = false;
      var fallbackTimer = null;
      var finish = function () {
        if (settled) return;
        settled = true;
        clearTimeout(fallbackTimer);
        sidebar.removeEventListener('transitionend', onTransitionEnd);
        resolve(true);
      };
      var onTransitionEnd = function (event) {
        if (event.target === sidebar && event.propertyName === 'transform') finish();
      };
      sidebar.addEventListener('transitionend', onTransitionEnd);
      fallbackTimer = setTimeout(finish, 280);
    });
  }

  function toggleSidebar() {
    if (sidebarTransitionTask) return sidebarTransitionTask;
    var sidebar = byId('sidebar');
    var collapsed = !sidebar.classList.contains('collapsed');
    var state = collapsed ? 'collapse' : 'expand';
    var transitionReady = api.invoke('sidebar:transition-start', state).catch(function () { return false; });
    applySidebarState(collapsed, false);
    sidebarTransitionTask = Promise.all([
      transitionReady,
      waitForSidebarTransition(sidebar),
    ]).then(function () {
      return api.invoke('sidebar:toggle', state);
    }).catch(function (error) {
      setRuntime(errorText(error), true);
    }).finally(function () {
      sidebarTransitionTask = null;
    });
    return sidebarTransitionTask;
  }

  function syncMuteState(isMuted) {
    var button = byId('btn-mute');
    button.classList.toggle('muted', isMuted);
    var label = isMuted ? t('muted') : t('unmuted');
    if (button.title !== label) button.title = label;
    if (button.ariaLabel !== label) button.setAttribute('aria-label', label);
    updateText('mute-label', label);
  }

  function applyCustomUrlState(state) {
    if (!state || customUrlEditing) return;
    var input = byId('custom-url');
    var url = state.homeUrl || 'https://play.games.dmm.com/game/aigisc';
    if (input.value !== url) input.value = url;
  }

  function renderAudioState(state) {
    if (!state || state.revision < audioRevision) return;
    audioRevision = state.revision;
    if (volumeEditing || volumeRequests) return;
    byId('game-volume').value = String(state.volume);
    byId('game-volume-value').textContent = state.volume + '%';
  }

  function sendAudioVolume(save) {
    clearTimeout(volumeTimer);
    volumeTimer = null;
    var revision = ++volumeRequestRevision;
    var volume = Number(byId('game-volume').value);
    volumeRequests++;
    return api.invoke('audio:set-volume', { volume: volume, save: save }).catch(function (error) {
      setRuntime(errorText(error), true);
      return api.invoke('audio:state');
    }).then(function (state) {
      volumeRequests--;
      if (revision === volumeRequestRevision) renderAudioState(state);
    }, function (error) {
      volumeRequests--;
      setRuntime(errorText(error), true);
    });
  }

  function setCustomUrlEditing(editing) {
    customUrlEditing = !!editing;
    var input = byId('custom-url');
    var button = byId('btn-custom-url');
    input.readOnly = !customUrlEditing;
    button.textContent = t(customUrlEditing ? 'save' : 'custom');
    button.classList.toggle('primary', customUrlEditing);
    if (customUrlEditing) {
      input.focus();
      input.select();
    }
  }

  function refreshBrowserState(deferWhileScrolling) {
    if (deferWhileScrolling && sidebarScrolling) return Promise.resolve(null);
    return api.invoke('browser:state').then(function (browser) {
      if (deferWhileScrolling && sidebarScrolling) return null;
      if (isGamePageVisible()) {
        updatePageTitle(browser.title);
        updateText('page-url', browser.url || 'https://play.games.dmm.com/game/aigisc');
        updateText('zoom-value', Math.round((browser.zoomFactor || 1) * 100) + '%');
        if (!scrollLevelRequest && !byId('scroll-level').matches(':active')) {
          updateScrollControl(browser.scrollLevel || 5);
        }
        if (!scrollModePending) updateScrollMode(browser.scrollMode);
      }
      updateText('top-status', browser.loading ? t('loading') : t('gameSession'));
      updateLoadingSurface(browser.loadingSurface);
      updateDisabled(byId('btn-mini-window'), !browser.canOpenMiniWindow);
      applyCustomUrlState(browser);
      syncMuteState(!!browser.audioMuted);
      if (isGamePageVisible() && !browser.loading) {
        byId('btn-reload').classList.toggle('loading', false);
        updateDisabled(byId('btn-reload'), false);
      }
    }).catch(function (error) {
      if (deferWhileScrolling && sidebarScrolling) return null;
      byId('top-status').textContent = t('error');
      setRuntime(errorText(error), true);
    });
  }

  function updateLoadingSurface(active) {
    byId('game-loading-surface').classList.toggle('loading', active === true);
  }

  function renderNetworkStatus(network) {
    networkStatus = network;
    byId('network-ip').textContent = network.ip || t(network.error ? 'networkFailed' : 'unavailable');
    byId('network-region').textContent =
      [network.countryCode, network.city, network.provider].filter(Boolean).join(' · ') || t('unknownRegion');
    var warn = !!network.countryCode && network.countryCode !== 'JP';
    var warning = byId('network-warning');
    warning.classList.toggle('hidden', !warn);
    warning.textContent = warn ? t('dmmIpWarning') : '';
  }

  function refreshNetworkStatus(showMessage) {
    if (networkStatusTask) return networkStatusTask;
    networkStatusTask = api.invoke('network:status').then(function (network) {
      renderNetworkStatus(network);
      var failed = !network.ip && !!network.error;
      if (showMessage) setRuntime(t(failed ? 'networkFailed' : 'networkRefreshed'), failed);
    }).catch(function () {
      renderNetworkStatus({ error: true });
      if (showMessage) setRuntime(t('networkFailed'), true);
    }).finally(function () { networkStatusTask = null; });
    return networkStatusTask;
  }

  function installAppearanceSettings(configTask) {
    var colorMode = byId('color-mode-select');
    var fullscreen = byId('dark-fullscreen-toggle');
    var saved;

    function render() {
      colorMode.value = saved.themeSource || 'system';
      fullscreen.checked = saved.darkFullscreen !== false;
      colorMode.disabled = fullscreen.disabled = false;
    }

    async function save(patch) {
      colorMode.disabled = fullscreen.disabled = true;
      var result = await api.invoke('appearance:set', patch).catch(function () { return null; });
      if (result) saved = result;
      render();
      setSettingsMessage(result ? '' : t('error'), !result);
    }

    configTask.then(function (config) {
      saved = config.view || {};
      render();
    }, function () {
      setSettingsMessage(t('readFailed'), true);
    });
    colorMode.addEventListener('change', function () { save({ themeSource: this.value }); });
    fullscreen.addEventListener('change', function () { save({ darkFullscreen: this.checked }); });
  }

  function installProxySettings(configTask) {
    var form = byId('proxy-settings');
    var picker = byId('proxy-scheme-picker');
    var endpoint = byId('proxy-endpoint-fields');
    var host = byId('proxy-host');
    var port = byId('proxy-port');
    var actions = byId('proxy-actions');
    var cancel = byId('proxy-cancel');
    var save = byId('proxy-save');
    var message = byId('proxy-message');
    var saved = null;
    var saving = false;
    var canRetry = false;

    function showMessage(key, isError) {
      if (key) message.dataset.i18n = key;
      else delete message.dataset.i18n;
      message.textContent = key ? t(key) : '';
      message.classList.toggle('error', !!isError);
    }

    function draft() {
      var scheme = picker.value;
      if (scheme === 'system') return { ...saved, enabled: false };
      return {
        enabled: true,
        scheme: scheme,
        host: host.value.trim(),
        port: port.value ? String(port.valueAsNumber) : '',
      };
    }

    function syncControls() {
      var locked = !saved || saving;
      var showEndpoint = picker.value !== 'system';
      picker.disabled = locked;
      endpoint.disabled = locked || !showEndpoint;
      endpoint.classList.toggle('hidden', !showEndpoint);
      var next = draft();
      var changed = saved && (next.enabled !== saved.enabled || (showEndpoint &&
        ['scheme', 'host', 'port'].some(function (key) { return next[key] !== saved[key]; })));
      actions.classList.toggle('hidden', !(showEndpoint || changed || canRetry));
      cancel.disabled = locked;
      save.disabled = locked || (!changed && !canRetry);
    }

    function resetEditor() {
      picker.value = saved.enabled && ['http', 'https', 'socks5'].includes(saved.scheme) ? saved.scheme : 'system';
      host.value = saved.host;
      port.value = saved.port;
      syncControls();
    }

    configTask.then(function (config) {
      var proxy = config.proxy;
      saved = { enabled: proxy.enabled === true, scheme: proxy.scheme, host: proxy.host, port: String(proxy.port) };
      resetEditor();
    }).catch(function () {
      showMessage('readFailed', true);
    });

    function draftChanged() {
      showMessage('');
      syncControls();
    }
    picker.addEventListener('change', draftChanged);
    endpoint.addEventListener('input', draftChanged);
    cancel.addEventListener('click', function () {
      resetEditor();
      showMessage(canRetry ? 'pingFailed' : '', canRetry);
      picker.focus();
    });
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (save.disabled) return;
      var next = draft();
      saving = true;
      showMessage('');
      syncControls();
      var result = await api.invoke('config:save', { proxy: next }).catch(function () { return null; });
      canRetry = !result || !result.ok;
      saving = false;
      showMessage(canRetry ? 'pingFailed' : 'saved', canRetry);
      if (canRetry) {
        syncControls();
      } else {
        saved = next;
        resetEditor();
        picker.focus();
      }
    });
  }

  function translationMessage(element, key, error) {
    if (key) element.dataset.i18n = key;
    else delete element.dataset.i18n;
    element.textContent = key ? t(key) : '';
    element.classList.toggle('error', !!error);
  }

  function installTranslationSettings(configTask) {
    var form = byId('translation-settings');
    var fields = byId('translation-fields');
    var endpoint = byId('translation-endpoint');
    var key = byId('translation-key');
    var model = byId('translation-model');
    var localOcr = byId('translation-local-ocr');
    var continuous = byId('translation-continuous');
    var autoNews = byId('translation-auto-news');
    var save = byId('translation-save');
    var message = byId('translation-message');
    var screen = byId('btn-translate-screen');
    var screenMessage = byId('translation-screen-message');

    function syncControls() {
      var saved = translationSettings;
      var sameEndpoint = endpoint.value.trim() === saved.endpoint;
      var changed = !sameEndpoint || key.value !== '' || model.value.trim() !== saved.model ||
        localOcr.checked !== saved.localOcr || continuous.checked !== saved.continuous ||
        autoNews.checked !== saved.autoNews;
      byId('translation-key-hint').hidden = !saved.hasKey || !sameEndpoint;
      byId('translation-cancel').disabled = !changed;
      save.disabled = !changed || fields.disabled;
    }

    function resetEditor() {
      endpoint.value = translationSettings.endpoint;
      key.value = '';
      model.value = translationSettings.model;
      localOcr.checked = translationSettings.localOcr;
      continuous.checked = translationSettings.continuous;
      screen.ariaPressed = translationSettings.continuous ? String(screen.ariaPressed === 'true') : null;
      autoNews.checked = translationSettings.autoNews;
      syncControls();
    }

    configTask.then(function (config) {
      if (!config.translation || config.storage?.healthy === false) {
        translationMessage(message, config.translation ? 'translationStorage' : 'readFailed', true);
        return;
      }
      translationSettings = config.translation;
      fields.disabled = screen.disabled = false;
      resetEditor();
    }).catch(function () { translationMessage(message, 'readFailed', true); });

    fields.addEventListener('input', function (event) {
      // Never carry a key typed for one provider over to another provider.
      if (event.target === endpoint) key.value = '';
      translationMessage(message);
      syncControls();
    });
    byId('translation-cancel').addEventListener('click', function () {
      resetEditor();
      translationMessage(message);
      endpoint.focus();
    });
    function draft() {
      return {
        endpoint: endpoint.value.trim(), model: model.value.trim(),
        apiKey: key.value.trim(), autoNews: autoNews.checked, localOcr: localOcr.checked,
        continuous: continuous.checked,
      };
    }

    byId('translation-test').addEventListener('click', async function () {
      if (fields.disabled) return;
      fields.disabled = true;
      translationMessage(message);
      var result = await api.invoke('translation:test', draft()).catch(function () { return null; });
      fields.disabled = false;
      syncControls();
      if (result?.cancelled) return;
      if (result?.ok) {
        message.textContent = result.message;
        return;
      }
      translationMessage(message, result?.error === 'key' ? 'translationNewKey' :
        result?.error === 'invalid' ? 'translationInvalid' : 'translationFailed', true);
    });

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (fields.disabled || save.disabled) return;
      fields.disabled = save.disabled = true;
      translationMessage(message);
      var result = await api.invoke('translation:save', draft()).catch(function () { return null; });
      fields.disabled = false;
      if (!result?.ok) {
        var error = result?.error === 'key' ? 'translationNewKey' :
          result?.error === 'invalid' ? 'translationInvalid' : 'translationStorage';
        translationMessage(message, error, true);
        syncControls();
        return;
      }
      translationSettings = result.translation;
      resetEditor();
      translationMessage(message, 'saved');
      translationMessage(screenMessage);
      if (gameNewsState) renderGameNews(gameNewsState);
    });

    function screenLabel(label) {
      screen.ariaBusy = String(label === 'translatingScreen');
      screen.dataset.i18nTitle = screen.dataset.i18nAria = label;
      screen.title = t(label);
      screen.ariaLabel = screen.title;
    }

    function screenError(error) {
      if (error === 'cancelled') return;
      var errors = {
        config: 'translationConfig', unavailable: 'translationUnavailable',
        empty: 'translationFailed',
      };
      translationMessage(screenMessage, errors[error] || 'translationFailed', true);
    }

    api.on('translation:screen-state', function (state) {
      screen.ariaPressed = String(state.active);
      screenLabel(state.busy ? 'translatingScreen' : 'translateScreen');
      if (state.error) screenError(state.error);
      else translationMessage(screenMessage);
    });

    screen.addEventListener('click', async function () {
      if (screen.disabled) return;
      // The same button must remain available to stop a pending continuous request.
      var once = !translationSettings.continuous;
      if (once) {
        screen.disabled = true;
        screenLabel('translatingScreen');
      }
      translationMessage(screenMessage);
      var result = await api.invoke('translation:screenshot').catch(function () { return null; });
      if (once) {
        screen.disabled = false;
        screenLabel('translateScreen');
      }
      if (!result?.ok) screenError(result?.error);
    });
  }

  function renderGameNews(state) {
    gameNewsState = state || { items: [] };
    var list = byId('game-news-list');
    var status = byId('game-news-status');
    var items = Array.isArray(gameNewsState.items) ? gameNewsState.items : [];
    list.textContent = '';
    status.classList.toggle('error', !!gameNewsState.error && !gameNewsState.stale);
    if (gameNewsState.error) {
      status.textContent = gameNewsState.stale ? '' : t('newsFailed');
    } else {
      status.textContent = items.length ? '' : t('newsEmpty');
    }

    var titles = items.map(function (item) {
      var button = document.createElement('button');
      var meta = document.createElement('span');
      var category = document.createElement('span');
      var date = document.createElement('span');
      var title = document.createElement('span');
      var categoryKey = newsCategoryKeys[item.category] || newsCategoryKeys.important;
      button.type = 'button';
      button.className = 'game-news-row';
      button.title = t('newsOpen');
      meta.className = 'game-news-meta';
      category.className = 'game-news-category category-' + (item.category || 'important');
      category.textContent = t(categoryKey);
      date.className = 'game-news-date';
      date.textContent = item.date || '';
      title.className = 'game-news-title';
      title.textContent = item.title || '';
      meta.appendChild(category);
      meta.appendChild(date);
      button.appendChild(meta);
      button.appendChild(title);
      button.addEventListener('click', function () {
        showGameNewsDetail(item, translationSettings, title);
      });
      list.appendChild(button);
      return title;
    });
    if (!items.length || !translationSettings?.autoNews) return;
    // Only update this render's title nodes. A refresh or language change replaces them.
    api.invoke('translation:titles', items.map(function (item) { return item.url; })).then(function (translated) {
      if (!titles[0].isConnected || translated.length !== titles.length) return;
      translated.forEach(function (text, index) {
        if (text) titles[index].textContent = text;
      });
    }).catch(function () { /* Keep official text during service outages. */ });
  }

  function showGameNewsDetail(item, saved, titleNode) {
    var bilingual = !!saved?.autoNews;
    var requestedUrl = item.url || '';
    currentGameNewsUrl = requestedUrl;
    var overlayReady = api.invoke('native-overlay:open', {
      kind: 'game-news',
      language: currentLanguage,
      kicker: t('newsKicker'),
      bilingual,
      title: titleNode?.textContent || item.title || t('gameNews'),
      date: item.date || '',
      body: t('newsDetailLoading'),
      closeLabel: t('newsClose'),
      visitLabel: t('newsVisitOfficial'),
      url: requestedUrl,
    }).catch(function () { return false; });
    currentNewsOverlay = overlayReady;
    var language = currentLanguage;
    function isCurrent() {
      return currentNewsOverlay === overlayReady && currentGameNewsUrl === requestedUrl;
    }
    var source = api.invoke('game-news:detail', requestedUrl).catch(function () { return null; });
    Promise.all([overlayReady, source]).then(async function ([opened, detail]) {
      if (!opened || !isCurrent()) return;
      var original = {
        kind: 'game-news',
        bilingual: bilingual && !!detail?.body,
        title: titleNode?.textContent || detail?.title || item.title || t('gameNews'),
        date: detail?.date || item.date || '',
        body: detail?.body || t('newsDetailFailed'),
        url: detail?.url || requestedUrl,
      };
      var shown = await api.invoke('native-overlay:update', original);
      if (!shown || !isCurrent() || !detail?.body || !saved?.autoNews ||
          saved !== translationSettings || language !== currentLanguage) return;
      var translated = await api.invoke('translation:detail', original.url).catch(function () { return null; });
      if (!isCurrent() || saved !== translationSettings || language !== currentLanguage) return;
      var reason = translated?.error;
      var failure = reason === 'timeout' ? t('pingTimeout') :
        reason === 401 ? t('translationInvalidKey') : reason === 402 ? t('translationBalance') :
        Number.isInteger(reason) ? 'HTTP ' + reason : t('translationFailed');
      await api.invoke('native-overlay:update', {
        ...original, title: titleNode?.textContent || original.title,
        translatedBody: translated?.body || failure,
      });
    }).catch(function () { /* Keep the original if translation fails or the overlay closes. */ });
  }

  function refreshGameNews(force) {
    var button = byId('btn-refresh-news');
    var status = byId('game-news-status');
    button.disabled = true;
    status.classList.remove('error');
    status.textContent = t('newsLoading');
    return api.invoke('game-news:list', !!force).then(renderGameNews).catch(function () {
      var cachedItems = gameNewsState && Array.isArray(gameNewsState.items) ? gameNewsState.items : [];
      renderGameNews({ items: cachedItems, error: true, stale: cachedItems.length > 0 });
    }).finally(function () {
      button.disabled = false;
    });
  }

  function runPing(target) {
    if (pingTasks[target]) return pingTasks[target];
    var field = pingFields[target];
    delete field.dataset.i18n;
    field.textContent = '...';
    field.title = '';
    field.className = 'ping-value testing';
    function showFailure(key, details) {
      field.dataset.i18n = key;
      field.textContent = t(key);
      field.title = details;
      field.className = 'ping-value failed';
    }
    pingTasks[target] = api.invoke('network:ping', target).then(function (result) {
      if (result.ok || result.status >= 400) {
        field.textContent = result.ok ? result.ms + ' ms' : 'HTTP ' + result.status;
        field.className = 'ping-value ' + (result.ok ? 'ok' : 'failed');
      } else {
        showFailure(result.timedOut ? 'pingTimeout' : 'pingFailed', result.error || '');
      }
    }).catch(function (error) {
      showFailure('pingFailed', errorText(error));
    }).finally(function () { delete pingTasks[target]; });
    return pingTasks[target];
  }

  function updateScrollControl(level) {
    var normalized = Math.min(5, Math.max(1, Number(level) || 5));
    var slider = byId('scroll-level');
    if (slider.value !== String(normalized)) slider.value = String(normalized);
    updateText('scroll-level-label', scrollLabels[currentLanguage][normalized - 1]);
  }

  function updateScrollMode(mode) {
    if (!mode) return;
    var toggle = byId('scroll-mode');
    var adjusted = mode === 'adjusted';
    if (toggle.checked !== adjusted) toggle.checked = adjusted;
    updateDisabled(byId('scroll-level'), toggle.disabled || !adjusted);
  }

  function renderCache(stats) {
    stats = stats || {};
    updateText('cache-disk', formatBytes(stats.diskBytes || stats.httpBytes || 0));
  }

  function updateText(id, value) {
    var element = byId(id);
    if (element.textContent !== value) element.textContent = value;
  }

  function updatePageTitle(title) {
    updateText('page-title', (title || '').replace(/ - DMM GAMES$/, '') || 'MT-Aigis');
  }

  function updateDisabled(control, disabled) {
    if (control.disabled !== disabled) control.disabled = disabled;
  }

  function isGamePageVisible() {
    return document.visibilityState !== 'hidden' &&
      !document.body.classList.contains('sidebar-collapsed') &&
      byId('page-game').classList.contains('active');
  }

  function refreshCache(force, deferWhileScrolling) {
    if (deferWhileScrolling && sidebarScrolling) return Promise.resolve(null);
    if (!force && !isGamePageVisible()) return Promise.resolve(null);
    return api.invoke('cache:stats', !!force).then(function (stats) {
      if (deferWhileScrolling && sidebarScrolling) return null;
      if (!isGamePageVisible()) return stats;
      renderCache(stats);
      return stats;
    }).catch(function () {
      if (deferWhileScrolling && sidebarScrolling) return null;
      if (!isGamePageVisible()) return null;
      byId('cache-disk').textContent = t('readFailed');
    });
  }

  function renderClicker(state, applyCps) {
    if (!state) return;
    var newlyAcknowledged = clickerState && !clickerState.acknowledged && state.acknowledged;
    var bindingChanged = clickerState && clickerState.keyCode !== state.keyCode;
    clickerState = state;
    var button = byId('btn-story-skip');
    button.hidden = !state.enabled;
    button.disabled = !state.available;
    var keyLabel = (state.keyCode || 'KeyB').replace(/^(Key|Digit)/, '');
    button.setAttribute('aria-keyshortcuts', keyLabel);
    byId('story-skip-key').textContent = keyLabel;
    byId('clicker-setting-key').textContent = keyLabel;
    byId('clicker-input-key').textContent = keyLabel;
    renderClickerLabels();
    byId('clicker-key').value = keyLabel;
    byId('clicker-enabled').checked = !!state.enabled;
    if (!clickerCpsEditing || applyCps) {
      clickerCpsEditing = false;
      byId('clicker-cps').value = String(state.cps);
      byId('clicker-cps-value').textContent = String(state.cps);
    }
    if (newlyAcknowledged || bindingChanged || state.resetHolds || !state.enabled || !state.available) releaseClickerInputs();
    renderClickerHold();
  }

  function renderClickerLabels() {
    var button = byId('btn-story-skip');
    var label = t('clickerLabel') + '[' + byId('story-skip-key').textContent + ']';
    button.title = label;
    button.setAttribute('aria-label', label);
    byId('clicker-setting-label').setAttribute('aria-label', label);
  }

  function renderClickerHold() {
    var held = clickerPointerHeld || clickerUiKeyHeld || clickerState && clickerState.keyboardHeld;
    byId('btn-story-skip').classList.toggle('clicker-held', !!(held && clickerState &&
      clickerState.enabled && clickerState.available && clickerState.acknowledged));
  }

  function sendClickerHold() {
    renderClickerHold();
    return api.invoke('clicker:hold', clickerPointerHeld || clickerUiKeyHeld).then(renderClicker).catch(function (error) {
      releaseClickerInputs();
      setRuntime(errorText(error), true);
    });
  }

  function releaseClickerInputs() {
    var held = clickerPointerHeld || clickerUiKeyHeld;
    clickerPointerHeld = clickerUiKeyHeld = false;
    renderClickerHold();
    if (held) api.invoke('clicker:hold', false).catch(function (error) { setRuntime(errorText(error), true); });
  }

  function saveClickerSettings(settings) {
    var revision = ++clickerSettingsRevision;
    return api.invoke('clicker:settings', settings).then(function (state) {
      if (revision === clickerSettingsRevision) renderClicker(state, true);
    }).catch(function (error) {
      setSettingsMessage(errorText(error), true);
      return api.invoke('config:get').then(function (config) {
        if (revision === clickerSettingsRevision) renderClicker(config.clicker, true);
      });
    });
  }

  function isClickerKey(event) {
    return clickerInputCode(event) === (clickerState && clickerState.keyCode || 'KeyB');
  }

  function clickerInputCode(event) {
    if (event.code) return event.code;
    var key = String(event.key || '').toUpperCase();
    if (/^[A-Z]$/.test(key)) return 'Key' + key;
    if (/^[0-9]$/.test(key)) return 'Digit' + key;
    return key;
  }

  function clickerEditable(element) {
    return element && (element.isContentEditable || (element.closest && element.closest('input, textarea, select, [contenteditable="true"]')));
  }

  function installClickerControls() {
    var button = byId('btn-story-skip');
    var capturingBinding = installKeyBinding(byId('clicker-key'), function () {
      return byId('clicker-input-key').textContent;
    }, releaseClickerInputs, function (code) { saveClickerSettings({ keyCode: code }); });
    button.addEventListener('pointerdown', function (event) {
      if (event.button !== 0 || button.disabled || button.hidden) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      clickerPointerHeld = true;
      sendClickerHold();
    });
    function releasePointer() {
      if (!clickerPointerHeld) return;
      clickerPointerHeld = false;
      sendClickerHold();
    }
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (name) {
      button.addEventListener(name, releasePointer);
    });
    function releaseAllClickerInputs() {
      if (clickerState) clickerState.keyboardHeld = false;
      releaseClickerInputs();
    }
    window.addEventListener('blur', releaseAllClickerInputs);
    window.addEventListener('pagehide', releaseAllClickerInputs);
    document.addEventListener('focusin', function (event) {
      if (clickerEditable(event.target)) releaseAllClickerInputs();
    });
    window.addEventListener('keydown', function (event) {
      if (capturingBinding() || !isClickerKey(event) || !event.isTrusted || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        !clickerState || !clickerState.enabled || !clickerState.available ||
        clickerEditable(event.target) || clickerEditable(document.activeElement)) return;
      event.preventDefault();
      if (event.repeat || clickerUiKeyHeld) return;
      clickerUiKeyHeld = true;
      sendClickerHold();
    });
    window.addEventListener('keyup', function (event) {
      if (!isClickerKey(event) || !clickerUiKeyHeld) return;
      event.preventDefault();
      clickerUiKeyHeld = false;
      sendClickerHold();
    });
    byId('clicker-enabled').addEventListener('change', function () {
      if (!this.checked) {
        releaseClickerInputs();
        button.hidden = true;
        if (clickerState) clickerState.enabled = false;
        renderClickerHold();
      }
      saveClickerSettings({ enabled: this.checked });
    });
    byId('clicker-cps').addEventListener('input', function () {
      clickerCpsEditing = true;
      byId('clicker-cps-value').textContent = this.value;
    });
    byId('clicker-cps').addEventListener('change', function () {
      saveClickerSettings({ cps: Number(this.value) });
    });
  }

  function installKeyBinding(keyInput, currentLabel, onFocus, save) {
    var capturingKey = false, capturedKeyCode = '';
    window.addEventListener('keyup', function (event) {
      if (capturedKeyCode && clickerInputCode(event) === capturedKeyCode) {
        if (!event.isTrusted) return;
        event.preventDefault();
        event.stopPropagation();
        capturedKeyCode = '';
        keyInput.blur();
        return;
      }
    });
    function cancelKeyCapture() {
      capturingKey = false;
      keyInput.value = currentLabel();
    }
    keyInput.addEventListener('focus', function () {
      onFocus();
      capturingKey = true;
      capturedKeyCode = '';
      this.select();
    });
    keyInput.addEventListener('blur', cancelKeyCapture);
    window.addEventListener('blur', function () {
      capturedKeyCode = '';
      cancelKeyCapture();
      keyInput.blur();
    });
    keyInput.addEventListener('keydown', function (event) {
      if (capturedKeyCode && clickerInputCode(event) === capturedKeyCode && event.isTrusted) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (!capturingKey || !event.isTrusted) return;
      if (event.key === 'Escape' || event.code === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelKeyCapture();
        this.blur();
        return;
      }
      if (event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      var code = clickerInputCode(event);
      if (!/^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2]))$/.test(code)) return;
      event.preventDefault();
      event.stopPropagation();
      capturingKey = false;
      capturedKeyCode = code;
      save(code);
    });
    return function () { return capturingKey || !!capturedKeyCode; };
  }

  function installUnitScrollControls(settings, locked) {
    if (!settings) return;
    var toggle = byId('unit-scroll-enabled');
    var group = byId('unit-scroll-buttons');
    var controls = ['left', 'right'].map(function (side, index) {
      return {
        field: side + 'KeyCode', direction: index ? 1 : -1,
        button: byId('btn-unit-' + side), input: byId('unit-' + side + '-key'), cap: byId('unit-' + side + '-cap'),
      };
    });
    var pointerId = null, holdRevision = 0, revision = 0;
    var heldKeys = new Map();

    function render() {
      toggle.checked = settings.enabled;
      toggle.disabled = !!locked;
      group.hidden = !settings.enabled;
      controls.forEach(function (control) {
        var key = (settings[control.field] || '').replace(/^(Key|Digit)/, '');
        var label = byId('unit-scroll-label').textContent + ' ' + control.button.textContent;
        control.cap.textContent = key || '—';
        control.input.value = key;
        control.input.disabled = !!locked;
        control.input.setAttribute('aria-label', label);
        control.button.disabled = !settings.enabled || !clickerState || !clickerState.available;
        control.button.title = key ? label + ' [' + key + ']' : label;
        control.button.setAttribute('aria-label', control.button.title);
        control.button.setAttribute('aria-keyshortcuts', key);
      });
    }
    function release() {
      if (pointerId === null && !heldKeys.size) return;
      pointerId = null;
      heldKeys.clear();
      holdRevision++;
      api.invoke('unit-scroll:hold', 0).catch(function (error) { setRuntime(errorText(error), true); });
    }
    function sendHold(direction, keyType) {
      var request = ++holdRevision;
      api.invoke('unit-scroll:hold', direction, keyType).catch(function (error) {
        if (request !== holdRevision) return;
        release();
        setRuntime(errorText(error), true);
      });
    }
    function press(control, source) {
      if (control.button.disabled || group.hidden || document.querySelector('dialog[open]')) return;
      if (typeof source === 'string') {
        pointerId = null;
        heldKeys.set(source, control.direction);
        sendHold(control.direction, 'keyDown');
      } else {
        heldKeys.clear();
        pointerId = source;
        sendHold(control.direction);
      }
    }
    function save(changes) {
      release();
      var request = ++revision;
      api.invoke('unit-scroll:settings', changes).then(function (saved) {
        if (request !== revision) return;
        if (saved) settings = saved;
        render();
      }).catch(function (error) {
        if (request !== revision) return;
        setSettingsMessage(errorText(error), true);
        return api.invoke('config:get').then(function (config) {
          if (request !== revision) return;
          settings = config.unitScroll;
          render();
        }).catch(function () { if (request === revision) render(); });
      });
    }
    toggle.addEventListener('change', function () { save({ enabled: this.checked }); });
    controls.forEach(function (control) {
      control.capturing = installKeyBinding(control.input, function () {
        return (settings[control.field] || '').replace(/^(Key|Digit)/, '');
      }, release, function (code) { save({ [control.field]: code }); });
      control.button.addEventListener('pointerdown', function (event) {
        if (event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        control.button.setPointerCapture(event.pointerId);
        press(control, event.pointerId);
      });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (type) {
        control.button.addEventListener(type, function (event) {
          if (pointerId === event.pointerId) release();
        });
      });
    });
    window.addEventListener('keydown', function (event) {
      if (!settings.enabled || !event.isTrusted || event.repeat || event.isComposing ||
        event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
        clickerEditable(event.target) || clickerEditable(document.activeElement) ||
        controls.some(function (control) { return control.capturing(); })) return;
      var code = clickerInputCode(event);
      var control = controls.find(function (item) { return settings[item.field] === code; });
      if (!control || control.button.disabled) return;
      event.preventDefault();
      press(control, code);
    });
    window.addEventListener('keyup', function (event) {
      if (!event.isTrusted) return;
      var code = clickerInputCode(event);
      var direction = heldKeys.get(code);
      if (!heldKeys.delete(code)) return;
      sendHold(direction, 'keyUp');
    });
    window.addEventListener('blur', release);
    window.addEventListener('pagehide', release);
    document.addEventListener('focusin', function (event) {
      if (clickerEditable(event.target)) release();
    });
    api.on('window:mini:state', release);
    api.on('window:visibility', function (visible) { if (!visible) release(); });
    api.on('unit-scroll:state', function (direction) {
      controls.forEach(function (control) {
        control.button.classList.toggle('clicker-held', direction === control.direction);
      });
    });
    api.on('clicker:state', function (state) {
      if (!state.available || state.resetHolds) release();
      controls.forEach(function (control) {
        control.button.disabled = !settings.enabled || !state.available;
      });
    });
    render();
  }

  function updateTotpProgress() {
    var bar = byId('totp-progress');
    var currentCode = (byId('secret-twofa').textContent || '').trim();
    var hidden = !currentCode || currentCode === '-';
    bar.parentElement.classList.toggle('hidden', hidden);
    var remaining = hidden ? 0 : 30 - (Math.floor(Date.now() / 1000) % 30);
    var width = Math.round((remaining / 30) * 100) + '%';
    if (bar.style.width !== width) bar.style.width = width;
  }

  function renderVault(state) {
    vaultState = state;
    var unavailable = state.available === false;
    updateDisabled(byId('btn-vault-edit'), unavailable || !byId('vault-edit').classList.contains('hidden'));
    byId('vault-view').querySelectorAll('button').forEach(function (button) {
      updateDisabled(button, unavailable);
    });
    byId('legacy-warning').classList.toggle('hidden', !state.hasLegacyData || state.exists);
    updateText('secret-email', state.fields.email);
    updateText('secret-password', state.fields.password);
    updateText('secret-twofa', state.fields.twofa);
    updateText('vault-status-title', state.error ? t('readFailed') : unavailable ? t('vaultUnavailable') :
      !state.exists ? t('vaultMissing') : t('vaultSaved'));
    updateText('vault-status-copy', state.error ? errorText(state.error) : unavailable ? '' :
      !state.exists ? t('vaultCreate') : t('vaultCopy'));
    updateTotpProgress();
  }

  function refreshVault(deferWhileScrolling) {
    if (deferWhileScrolling && sidebarScrolling) return Promise.resolve(null);
    var timer = vaultTimer;
    return api.invoke('vault:status').then(function (state) {
      if (timer !== vaultTimer || (deferWhileScrolling && sidebarScrolling)) return null;
      renderVault(state);
      return state;
    }).catch(function (error) {
      if (timer !== vaultTimer || (deferWhileScrolling && sidebarScrolling)) return null;
      setVaultMessage(errorText(error), true);
    });
  }

  function setVaultEditing(enabled, savedState) {
    byId('vault-view').classList.toggle('hidden', enabled);
    byId('vault-edit').classList.toggle('hidden', !enabled);
    byId('btn-vault-edit').textContent = enabled ? t('editing') : t('edit');
    byId('btn-vault-edit').disabled = enabled;
    if (savedState) renderVault(savedState);
    syncVaultPolling(!!savedState);
  }

  function loadVaultEditor() {
    api.invoke('vault:edit-data').then(function (data) {
      byId('vault-email').value = data.email || '';
      byId('vault-password').value = data.password || '';
      byId('vault-twofa').value = data.twofa || '';
      setVaultEditing(true);
    }).catch(function (error) {
      setVaultMessage(errorText(error), true);
    });
  }

  function copyVaultField(field) {
    if (!vaultState || !vaultState.exists) return loadVaultEditor();
    api.invoke('vault:copy', field).then(function () {
      setVaultMessage(t('copied'), false);
      setTimeout(function () { setVaultMessage('', false); }, 1200);
    }).catch(function (error) {
      setVaultMessage(errorText(error), true);
    });
  }

  function updateUpdateState(state) {
    updateStatus = state;
    byId('update-state').textContent = state && state.message ? state.message : t('ready');
  }

  function telemetryStatusKey(state) {
    if (!state || state.consent === null) return 'telemetryPending';
    if (state.consent === false) return 'telemetryDisabled';
    if (!state.configured || state.status === 'unconfigured') return 'telemetryUnconfigured';
    if (state.status === 'connecting') return 'telemetryConnecting';
    if (state.status === 'ready') return 'telemetryReady';
    if (state.status === 'unavailable') return 'telemetryUnavailable';
    return 'telemetryConnecting';
  }

  function renderTelemetryState(state) {
    telemetryState = state || { consent: null, configured: false, status: 'pending', stats: null };
    var stats = telemetryState.stats || {};
    var toggle = byId('btn-telemetry-toggle');
    toggle.textContent = t(telemetryState.consent === true ? 'telemetryStop' : 'telemetryJoin');
    toggle.setAttribute('aria-pressed', String(telemetryState.consent === true));
    byId('telemetry-online').textContent = Number.isSafeInteger(stats.onlineNow)
      ? String(stats.onlineNow)
      : '—';
    byId('telemetry-daily').textContent = Number.isSafeInteger(stats.dailyActive)
      ? String(stats.dailyActive)
      : '—';
    byId('telemetry-total').textContent = Number.isSafeInteger(stats.totalInstallations)
      ? String(stats.totalInstallations)
      : '—';
    byId('telemetry-status').textContent = t(telemetryStatusKey(telemetryState));
    if (telemetryState.consent === null) showTelemetryConsentDialog();
  }

  function showTelemetryConsentDialog() {
    var dialog = byId('telemetry-consent-dialog');
    if (dialog.open || telemetryConsentRequestPending) return;
    dialog.showModal();
    setTimeout(function () { byId('btn-telemetry-deny').focus(); }, 0);
  }

  function respondToTelemetryConsent(allowed) {
    if (telemetryConsentRequestPending) return;
    var dialog = byId('telemetry-consent-dialog');
    telemetryConsentRequestPending = true;
    if (dialog.open) dialog.close();
    api.invoke('telemetry:consent', allowed === true).then(function (state) {
      renderTelemetryState(state);
    }).catch(function (error) {
      setSettingsMessage(errorText(error), true);
      telemetryConsentRequestPending = false;
      if (!telemetryState || telemetryState.consent === null) showTelemetryConsentDialog();
    }).finally(function () {
      telemetryConsentRequestPending = false;
    });
  }

  function setUpdateDialogMode(dialog, progress) {
    dialog.dataset.kind = progress ? 'app-update-progress' : 'app-update';
    byId('update-dialog-kicker').hidden = progress;
    byId('btn-update-download').hidden = progress;
    byId('btn-update-later').hidden = progress;
    byId('btn-update-progress-close').hidden = !progress;
    if (!progress) byId('update-dialog-progress').hidden = true;
  }

  function showUpdatePrompt(release) {
    release = release || {};
    var dialog = byId('update-dialog');
    setUpdateDialogMode(dialog, false);
    byId('update-dialog-title').textContent = release.title || t('nextUpdate');
    byId('update-dialog-version').hidden = false;
    byId('update-dialog-version').textContent = release.displayVersion || release.version || '';
    byId('update-dialog-notes').textContent = String(release.notes || '').trim() ? release.notes : t('updateNotesEmpty');
    if (!dialog.open) dialog.showModal();
    setTimeout(function () { byId('btn-update-download').focus(); }, 0);
  }

  function showUpdateProgressFallback(state) {
    var dialog = byId('update-dialog');
    if (!state) {
      if (dialog.open && dialog.dataset.kind === 'app-update-progress') dialog.close();
      return;
    }
    if (dialog.dataset.kind !== 'app-update-progress') setUpdateDialogMode(dialog, true);
    byId('update-dialog-title').textContent = state.title;
    byId('update-dialog-version').textContent = state.date;
    byId('update-dialog-version').hidden = !state.date;
    byId('update-dialog-notes').textContent = state.body;
    var progress = byId('update-dialog-progress');
    progress.hidden = state.progress === undefined;
    if (Number.isFinite(state.progress)) progress.value = state.progress;
    else progress.removeAttribute('value');
    var close = byId('btn-update-progress-close');
    close.textContent = state.closeLabel;
    if (!dialog.open) {
      dialog.showModal();
      close.focus();
    }
  }

  function respondToUpdatePrompt(action) {
    var dialog = byId('update-dialog');
    if (!dialog.open) return;
    if (dialog.dataset.kind === 'app-update-progress') {
      api.invoke('update:hide-progress').catch(function (error) { setRuntime(errorText(error), true); });
      return;
    }
    dialog.close();
    api.invoke('update:respond', action).catch(function (error) {
      setRuntime(errorText(error), true);
    });
  }

  document.querySelectorAll('.tab').forEach(function (button) {
    button.addEventListener('click', function () { showPage(button.dataset.page); });
  });
  document.querySelectorAll('.secret-row').forEach(function (button) {
    button.addEventListener('click', function () { copyVaultField(button.dataset.field); });
  });
  document.querySelectorAll('.copy-line').forEach(function (button) {
    button.addEventListener('click', function () {
      api.invoke('copy:text', button.dataset.copy).then(function () {
        setSettingsMessage(t('copied'), false);
        setTimeout(function () { setSettingsMessage('', false); }, 1200);
      });
    });
  });

  byId('titlebar-double-click-zone').addEventListener('dblclick', function () {
    api.invoke('window:titlebar-toggle');
  });

  byId('btn-toggle-sidebar').addEventListener('click', function () {
    toggleSidebar();
  });
  document.querySelector('.sidebar-content').addEventListener('scroll', function () {
    sidebarScrolling = true;
    clearTimeout(sidebarScrollIdleTimer);
    sidebarScrollIdleTimer = setTimeout(function () {
      sidebarScrolling = false;
    }, 160);
  }, { passive: true });
  byId('btn-back').addEventListener('click', function () { api.invoke('browser:navigate', 'back'); });
  byId('btn-forward').addEventListener('click', function () { api.invoke('browser:navigate', 'forward'); });
  byId('btn-reload').addEventListener('click', function () {
    api.invoke('browser:navigate', 'reload');
    byId('btn-reload').classList.add('loading');
    byId('btn-reload').disabled = true;
  });
  byId('btn-custom-url').addEventListener('click', function () {
    if (!customUrlEditing) {
      setCustomUrlEditing(true);
      return;
    }
    api.invoke('browser:custom-url:set', byId('custom-url').value).then(function (state) {
      customUrlEditing = false;
      applyCustomUrlState(state);
      setCustomUrlEditing(false);
      setRuntime(t('saved'), false);
      refreshBrowserState();
    }).catch(function (error) {
      setRuntime(errorText(error), true);
    });
  });
  byId('scroll-level').addEventListener('input', function () {
    updateScrollControl(this.value);
  });
  byId('scroll-level').addEventListener('change', function () {
    var slider = this;
    var request = api.invoke('scroll:set-level', Number(slider.value));
    scrollLevelRequest = request;
    request.then(function (result) {
      if (scrollLevelRequest !== request) return;
      scrollLevelRequest = null;
      if (!slider.matches(':active')) updateScrollControl(result.level);
      setRuntime(t('scrollSaved'), false);
    }, function (error) {
      if (scrollLevelRequest !== request) return;
      scrollLevelRequest = null;
      setRuntime(errorText(error), true);
      refreshBrowserState();
    });
  });
  byId('scroll-mode').addEventListener('change', function () {
    var control = this;
    var mode = control.checked ? 'adjusted' : 'system';
    var savedMode = control.checked ? 'system' : 'adjusted';
    scrollModePending = true;
    control.disabled = true;
    byId('scroll-level').disabled = true;
    api.invoke('scroll:set-mode', mode).then(function (result) {
      savedMode = result.mode;
      setRuntime(t('scrollSaved'), false);
    }).catch(function (error) {
      setRuntime(errorText(error), true);
    }).finally(function () {
      scrollModePending = false;
      control.disabled = false;
      updateScrollMode(savedMode);
      refreshBrowserState();
    });
  });
  byId('language-select').addEventListener('change', function () {
    api.invoke('language:set', this.value).then(function (view) {
      applyLanguage(view.effectiveLanguage);
      setSettingsMessage(t('languageSaved'), false);
    });
  });
  var miniButton = byId('btn-mini-window');
  var miniIcon = api.getMiniWindowIcon();
  if (miniIcon) {
    var fish = miniButton.querySelector('.titlebar-symbol');
    fish.textContent = '';
    fish.style.maskImage = 'url("' + miniIcon + '")';
    fish.classList.add('has-image');
  }
  miniButton.addEventListener('click', function () {
    miniButton.disabled = true;
    api.invoke('window:mini:open').catch(function (error) {
      setRuntime(errorText(error), true);
    }).finally(function () {
      refreshBrowserState();
    });
  });
  byId('btn-always-on-top').addEventListener('click', function () {
    if (alwaysOnTopRequestPending) return;
    var previous = alwaysOnTopEnabled;
    var next = !previous;
    alwaysOnTopRequestPending = true;
    applyAlwaysOnTopState(next);
    api.invoke('window:always-on-top:set', next).then(function (state) {
      applyAlwaysOnTopState(!!(state && state.alwaysOnTop));
    }).catch(function (error) {
      applyAlwaysOnTopState(previous);
      setRuntime(errorText(error), true);
    }).finally(function () {
      alwaysOnTopRequestPending = false;
    });
  });
  byId('btn-check-update').addEventListener('click', function () {
    api.invoke('update:check').then(updateUpdateState);
  });
  byId('btn-telemetry-toggle').addEventListener('click', function () {
    if (!telemetryState || telemetryState.consent === null) {
      showTelemetryConsentDialog();
      return;
    }
    respondToTelemetryConsent(telemetryState.consent !== true);
  });
  byId('btn-telemetry-deny').addEventListener('click', function () {
    respondToTelemetryConsent(false);
  });
  byId('btn-telemetry-allow').addEventListener('click', function () {
    respondToTelemetryConsent(true);
  });
  byId('telemetry-consent-dialog').addEventListener('cancel', function (event) {
    event.preventDefault();
  });
  byId('btn-update-download').addEventListener('click', function () {
    respondToUpdatePrompt('install');
  });
  byId('btn-update-later').addEventListener('click', function () {
    respondToUpdatePrompt('later');
  });
  byId('btn-update-progress-close').addEventListener('click', function () {
    respondToUpdatePrompt('later');
  });
  byId('update-dialog').addEventListener('cancel', function (event) {
    event.preventDefault();
    respondToUpdatePrompt('later');
  });
  byId('btn-zoom-out').addEventListener('click', function () {
    api.invoke('browser:navigate', 'zoom-out').then(function () { return refreshBrowserState(); });
  });
  byId('btn-zoom-reset').addEventListener('click', function () {
    api.invoke('browser:navigate', 'zoom-reset').then(function () { return refreshBrowserState(); });
  });
  byId('btn-zoom-in').addEventListener('click', function () {
    api.invoke('browser:navigate', 'zoom-in').then(function () { return refreshBrowserState(); });
  });
  byId('btn-mute').addEventListener('click', function () {
    api.invoke('browser:navigate', 'mute-toggle').then(function () { return refreshBrowserState(); });
  });
  byId('game-volume').addEventListener('input', function () {
    volumeEditing = true;
    byId('game-volume-value').textContent = this.value + '%';
    if (!volumeTimer) volumeTimer = setTimeout(function () { sendAudioVolume(false); }, 50);
  });
  byId('game-volume').addEventListener('change', function () {
    volumeEditing = false;
    sendAudioVolume(true);
  });
  byId('btn-ping-all').addEventListener('click', function () {
    Object.keys(pingFields).forEach(runPing);
    refreshNetworkStatus(false);
  });
  byId('btn-refresh-news').addEventListener('click', function () { refreshGameNews(true); });
  byId('btn-refresh-cache').addEventListener('click', function () { refreshCache(true); });
  byId('btn-clear-cache').addEventListener('click', function () {
    var button = this;
    button.disabled = true;
    button.textContent = t('cacheClearing');
    api.invoke('cache:clear-cache').then(function (result) {
      if (!result.ok) throw new Error(result.error || t('clearFailed'));
      renderCache(result.stats);
      button.textContent = t('cacheClearedButton');
      setTimeout(function () { button.textContent = t('clearGameCache'); }, 1200);
    }).catch(function (error) {
      setRuntime(errorText(error), true);
    }).finally(function () {
      setTimeout(function () { button.disabled = false; }, 1200);
    });
  });
  byId('btn-clear-cookies').addEventListener('click', function () {
    var button = this;
    if (!button.classList.contains('confirming')) {
      button.classList.add('confirming');
      button.textContent = t('clearAgain');
      cookieConfirmTimer = setTimeout(function () {
        button.classList.remove('confirming');
        button.textContent = t('clearCookies');
      }, 3500);
      return;
    }
    clearTimeout(cookieConfirmTimer);
    button.disabled = true;
    api.invoke('cache:clear-cookies').then(function (ok) {
      button.textContent = ok ? t('cookiesCleared') : t('pingFailed');
    }).finally(function () {
      button.classList.remove('confirming');
      setTimeout(function () {
        button.disabled = false;
        button.textContent = t('clearCookies');
      }, 1400);
    });
  });

  byId('btn-vault-edit').addEventListener('click', loadVaultEditor);
  byId('btn-cancel-vault').addEventListener('click', function () { setVaultEditing(false); });
  byId('vault-edit').addEventListener('submit', function (event) {
    event.preventDefault();
    var payload = {
      email: byId('vault-email').value.trim(),
      password: byId('vault-password').value,
      twofa: byId('vault-twofa').value.trim(),
    };
    api.invoke('vault:save', payload).then(function (state) {
      setVaultEditing(false, state);
      setVaultMessage(t('saved'), false);
    }).catch(function (error) {
      setVaultMessage(errorText(error), true);
    });
  });
  byId('btn-migrate-vault').addEventListener('click', function () {
    api.invoke('vault:migrate-plaintext').then(function (state) {
      renderVault(state);
      setVaultMessage(t('imported'), false);
    }).catch(function (error) {
      setVaultMessage(errorText(error), true);
    });
  });

  api.on('browser:title', updatePageTitle);
  api.on('browser:loading-surface', updateLoadingSurface);
  api.on('browser:error', function (message) { setRuntime(message || t('loadFailed'), true); });
  api.on('sidebar:state', function (state) { applySidebarState(!!state.collapsed, false); });
  api.on('native-overlay:closed', function () { currentGameNewsUrl = ''; currentNewsOverlay = null; });
  api.on('telemetry:state', renderTelemetryState);
  api.on('update:state', updateUpdateState);
  api.on('update:prompt', showUpdatePrompt);
  api.on('update:progress', showUpdateProgressFallback);
  api.on('clicker:state', function (state) { renderClicker(state); });
  api.on('audio:state', renderAudioState);
  installClickerControls();
  api.invoke('audio:state').then(renderAudioState).catch(function (error) { setRuntime(errorText(error), true); });

  var configTask = api.invoke('config:get');
  installAppearanceSettings(configTask);
  installProxySettings(configTask);
  installTranslationSettings(configTask);
  configTask.then(function (config) {
    storageStatus = config.storage;
    if (config.desktop) {
      document.body.toggleAttribute('data-native-frame', config.desktop.platform !== 'darwin');
      byId('btn-mini-window').hidden = !config.desktop.miniWindow;
      byId('btn-always-on-top').hidden = !config.desktop.alwaysOnTop;
    }
    var locked = storageStatus && storageStatus.healthy === false;
    byId('scroll-mode').disabled = !!locked;
    byId('btn-clear-cookies').disabled = !!locked;
    renderClicker(config.clicker, true);
    installUnitScrollControls(config.unitScroll, locked);
    applySidebarState(!!(config.view && config.view.sidebarCollapsed), false);
    updateScrollControl(config.view && config.view.scrollLevel || 5);
    updateScrollMode(config.view && config.view.scrollMode);
    byId('language-select').value = config.view && config.view.language || 'auto';
    applyAlwaysOnTopState(!!(config.view && config.view.alwaysOnTop));
    applyLanguage(config.view && config.view.effectiveLanguage || 'zh');
    applyCustomUrlState({
      homeUrl: config.view && config.view.customUrl || 'https://play.games.dmm.com/game/aigisc',
    });
    if (config.app) {
      byId('about-version').textContent = config.app.version;
      byId('about-author').textContent = config.app.author;
    }
    renderTelemetryState(config.telemetry);
    // The news request starts in parallel with config:get. Re-render once the
    // saved translation preference arrives so auto-translation is not lost on
    // a fast first launch.
    if (gameNewsState && translationSettings) renderGameNews(gameNewsState);
  }).catch(function (error) { setRuntime(errorText(error), true); });
  api.invoke('update:state').then(updateUpdateState);
  refreshNetworkStatus(false);
  refreshGameNews(false);
  function isMiniWindowMode() {
    return document.body.classList.contains('mini-window-page');
  }

  var windowVisible = true;
  var browserTimer = null;
  var cacheTimer = null;
  var vaultTimer = null;
  var sidebarSuspended = false;

  function restoreSidebarText() {
    // Hidden tabs can resume at frame zero. A mini window also removes the
    // sidebar from layout, which restarts page-in when it becomes visible.
    var page = document.querySelector('.page.active');
    for (var animation of page.getAnimations()) {
      if (animation.animationName === 'page-in') animation.finish();
    }
    if (!document.body.classList.contains('sidebar-collapsed')) {
      for (var transition of document.querySelector('.sidebar-content').getAnimations()) {
        if (transition.transitionProperty === 'opacity') transition.finish();
      }
    }
  }

  function syncBrowserPolling() {
    var pageVisible = document.visibilityState !== 'hidden' && !isMiniWindowMode();
    // Chromium may expose the first frame before the native restore event.
    if (sidebarSuspended && pageVisible) restoreSidebarText();
    sidebarSuspended = !windowVisible || !pageVisible;
    syncVaultPolling();
    if (sidebarSuspended) {
      clearInterval(browserTimer);
      clearInterval(cacheTimer);
      browserTimer = cacheTimer = null;
      return;
    }
    if (browserTimer !== null) return;
    refreshBrowserState();
    refreshCache(false);
    browserTimer = setInterval(function () {
      if (!sidebarScrolling && !isMiniWindowMode()) refreshBrowserState(true);
    }, 2000);
    cacheTimer = setInterval(function () {
      if (!sidebarScrolling && !isMiniWindowMode()) refreshCache(false, true);
    }, 15000);
  }

  function syncVaultPolling(alreadyRefreshed) {
    if (sidebarSuspended || document.body.classList.contains('sidebar-collapsed') ||
        !byId('page-vault').classList.contains('active') || !byId('vault-edit').classList.contains('hidden')) {
      clearInterval(vaultTimer);
      vaultTimer = null;
      return;
    }
    if (vaultTimer !== null) return;
    vaultTimer = setInterval(function () {
      if (sidebarScrolling) return;
      updateTotpProgress();
      refreshVault(true);
    }, 1000);
    if (!alreadyRefreshed) refreshVault();
  }

  document.addEventListener('visibilitychange', syncBrowserPolling);
  api.on('window:visibility', function (visible) {
    windowVisible = visible;
    syncBrowserPolling();
    if (!visible && sidebarTransitionTask) {
      // A minimized window may never paint the first frame that starts the CSS clock.
      var targets = '#sidebar, .sidebar-content, .sidebar-toggle-glyph, .game-actions, #unit-scroll-buttons, .volume-control';
      for (var animation of document.getAnimations()) {
        if (animation instanceof CSSTransition && animation.startTime === null &&
            animation.effect.target.matches(targets)) {
          animation.startTime = document.timeline.currentTime;
        }
      }
    }
  });
  api.on('window:mini:state', syncBrowserPolling);
  refreshVault();
  syncBrowserPolling();
  setTimeout(function () { Object.keys(pingFields).forEach(runPing); }, 700);
  setInterval(function () {
    if (!isMiniWindowMode()) refreshGameNews(false);
  }, 30 * 60 * 1000);
})();

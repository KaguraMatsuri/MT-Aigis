<a id="top"></a>

# MT-Aigis

千年戦争アイギス (Millennium War Aigis) 向けの非公式デスクトップクライアントです.

![MT-Aigis running Millennium War Aigis on macOS](./.github/assets/readme-screenshot-macos.png)


[中文](#中文) | [繁體中文](#繁體中文) | [English](#english) | [下载最新版本 / Download](https://github.com/KaguraMatsuri/MT-Aigis/releases/latest)

| Platform | Supported builds | Installer |
| --- | --- | --- |
| macOS 15+ | Apple Silicon | `.dmg` or `.zip` |
| Windows 10 22H2 and Windows 11 | x64 and ARM64 | Matching `win-x64-setup.exe` or `win-arm64-setup.exe` |
| Windows 10 22H2 (32-bit) | x86, separate compatibility release | `win-ia32-setup.exe` from a `v…-winx86` release |
| Ubuntu 22.04, 24.04 and 26.04 LTS, Debian 12 and 13 | x64 | `.deb` |
| Arch Linux | x64 | `.pkg.tar.zst` |

---

## 中文

千年战争 Aigis 桌面客户端.

! - ! 有啥事随时在NGA/贴吧/QQ(1283962190) 叫我就行, 长期在公司摸鱼

### 主要功能

- [适配] 图标: 为 macOS 26 / 27 进行图标 (深色模式 / 浅色模式 / 透明模式 / 色彩模式) 的适配.
- [功能] 关闭或调节游戏音量.
- [功能] 密码库: 侧边栏中, 可手动键入 E-mail 与 Password / TOTP, 并点击自动复制. 更新: 现已支持自动填充 账户 / 密码 / 2FA.
- [功能] 剧情跳过功能.
- [功能] 缓存 / Cookies 统计与清理.
- [优化] 调整缓存读取与游戏链接预连接流程, 缩短游戏启动和资源加载时间.
- [功能] 监测出口 IP, 提供对不同域名的 Ping 检测功能.
- [功能] 自动检测并提取官方公告.
- [功能] 自定义游戏链接, 可以加载其他版本 Aigis(虽然有适配但因合规原因不建议加载Fanza版哟).
- [功能] 自定义代理.
- [功能] macOS 和 Windows 的摸鱼模式支持透明度与移入显示. Linux X11 支持手动小窗, Wayland 使用普通窗口.

  <p align="center">
    <img src="./.github/assets/mini-window-demo-1.gif" width="48%" alt="摸鱼模式" />
    <img src="./.github/assets/mini-window-demo-2.gif" width="48%" alt="摸鱼模式" />
  </p>

- [规划更新] 指针灵敏度. 更现代化的GUI.

### 安装提示

Windows 请选择与处理器架构一致的安装包. 1.7.0 的 Windows 安装包未签名, 请从发布页手动下载和安装. 32 位兼容版单独保存配置和登录状态, 安装包见对应的预发行版. 32 位应用内更新渠道于 2027 年 1 月 5 日 (UTC) 归档.

- Ubuntu / Debian: `sudo apt install ./MT-Aigis-*-linux-x64.deb`
- Arch Linux: `sudo pacman -U ./MT-Aigis-*-linux-x64.pkg.tar.zst`

应用内更新会下载并校验对应的包. 安装由系统包管理器完成.

Linux 使用系统密钥环保存密码和登录状态. 新配置在密钥环不可用时会进入临时会话, 允许手动登录和配置. 已有加密配置无法解锁时, 游戏连接会暂停, 解锁密钥环后重启即可重试.

macOS 提示软件已损坏. 请知晓: 本版未经过 Apple 公证. 从本项目发布页下载并核对 SHA-256 校验值后, 可以执行以下命令.

```bash
xattr -dr com.apple.quarantine /Applications/MT-Aigis.app
```

[繁體中文](#繁體中文) | [English](#english) | [下载最新版本](https://github.com/KaguraMatsuri/MT-Aigis/releases/latest) | [返回顶部](#top)

---

## 繁體中文

千年戰爭 Aigis 桌面用戶端.

! - ! 有什麼事隨時在 NGA / 貼吧 / QQ (1283962190)叫我就行, 長期在公司摸魚.

### 主要功能

- [適配] 圖示: 適配 macOS 26 / 27 的深色, 淺色, 透明與色彩模式圖示.
- [功能] 關閉或調節遊戲音量.
- [功能] 密碼庫: 可在側邊欄手動輸入 E-mail 與 Password / TOTP, 並點擊自動複製. 更新: 現已支援自動填入帳號 / 密碼 / 2FA.
- [功能] 劇情跳過功能.
- [功能] 快取 / Cookies 統計與清理.
- [最佳化] 調整快取讀取與遊戲連結預先連線流程, 縮短遊戲啟動和資源載入時間.
- [功能] 監測出口 IP, 提供不同網域的 Ping 檢測功能.
- [功能] 自動偵測並擷取官方公告.
- [功能] 自訂遊戲連結, 可以載入其他版本的 Aigis (雖然有適配, 但因合規原因不建議載入 Fanza 版喲).
- [功能] 自訂代理.
- [功能] macOS 和 Windows 的摸魚模式支援透明度和滑入顯示. Linux X11 支援手動小視窗, Wayland 使用一般視窗.

  <p align="center">
    <img src="./.github/assets/mini-window-demo-1.gif" width="48%" alt="摸魚模式" />
    <img src="./.github/assets/mini-window-demo-2.gif" width="48%" alt="摸魚模式" />
  </p>

- [規劃更新] 游標靈敏度, 更現代化的 GUI.

### 安裝提示

Windows 請選擇與處理器架構相符的安裝套件. 1.7.0 的 Windows 安裝套件未簽署, 請從發行頁面手動下載及安裝. 32 位元相容版獨立儲存設定及登入狀態, 安裝套件見對應的預發行版本. 32 位元應用程式內更新管道於 2027 年 1 月 5 日 (UTC) 封存.

- Ubuntu / Debian: `sudo apt install ./MT-Aigis-*-linux-x64.deb`
- Arch Linux: `sudo pacman -U ./MT-Aigis-*-linux-x64.pkg.tar.zst`

程式會下載並驗證對應的更新套件. 安裝由系統套件管理員完成.

Linux 使用系統密鑰圈保存密碼及登入狀態. 新設定在密鑰圈無法使用時採用暫時工作階段, 仍可手動登入及設定. 既有加密設定無法解鎖時會暫停遊戲連線, 解鎖密鑰圈並重新啟動即可重試.

macOS 提示軟體已損毀. 請知悉: 本版本未經 Apple 公證. 從本專案發行頁面下載並核對 SHA-256 校驗值後, 可以執行以下指令.

```bash
xattr -dr com.apple.quarantine /Applications/MT-Aigis.app
```

[中文](#中文) | [English](#english) | [下載最新版本](https://github.com/KaguraMatsuri/MT-Aigis/releases/latest) | [返回頂部](#top)

---

## English

Millennium War Aigis desktop client.

If you need anything, feel free to reach me through NGA, Tieba, or QQ (1283962190). I am usually around while taking it easy at work.

### Main Features

- [Compatibility] Icon: Supports the dark, light, clear, and tinted icon appearances used by macOS 26 / 27.
- [Feature] Mute or adjust the game volume.
- [Feature] Vault: Manually enter an E-mail, Password, or TOTP in the sidebar and copy it with one click. Update: Account, password, and 2FA autofill are now supported.
- [Feature] Story skipping.
- [Feature] View and clear cache and cookies.
- [Optimization] Optimizes cache reads and preconnects to game endpoints to shorten game startup and resource loading times.
- [Feature] View the public IP address and test the connection to different domains.
- [Feature] Automatically detect and retrieve official announcements.
- [Feature] Load other Aigis versions with a custom game URL. Although adapted, loading the Fanza version is not recommended for compliance reasons.
- [Feature] Custom proxy.
- [Feature] Mini Window mode offers opacity and hover-to-reveal on macOS and Windows. Linux supports manual Mini Window on X11 and uses the regular window on Wayland.

  <p align="center">
    <img src="./.github/assets/mini-window-demo-1.gif" width="48%" alt="Mini Window mode" />
    <img src="./.github/assets/mini-window-demo-2.gif" width="48%" alt="Mini Window mode" />
  </p>

- [Planned] Pointer sensitivity and a more modern GUI.

### Installation Note

Choose the installer that matches your Windows processor architecture. The 1.7.0 Windows installers are unsigned and are available for manual download and installation from the release page. The 32-bit release has a separate profile and its installers are available in the corresponding prereleases. The 32-bit in-app update channel is archived on January 5, 2027 UTC.

- Ubuntu / Debian: `sudo apt install ./MT-Aigis-*-linux-x64.deb`
- Arch Linux: `sudo pacman -U ./MT-Aigis-*-linux-x64.pkg.tar.zst`

The app verifies update downloads and leaves installation to the package manager.

Linux uses the system keyring for saved credentials and sessions. A fresh profile can use temporary settings and manual sign-in when a keyring is unavailable. If an existing encrypted profile cannot be unlocked, the game connection pauses until the keyring is available and the app restarts.

If macOS reports that the app is damaged, please note that this release has not been notarized by Apple. Download it from the project's release page and verify the SHA-256 checksum before running the command below.

```bash
xattr -dr com.apple.quarantine /Applications/MT-Aigis.app
```

[中文](#中文) | [繁體中文](#繁體中文) | [Download the latest version](https://github.com/KaguraMatsuri/MT-Aigis/releases/latest) | [Back to top](#top)

### Build and release

Use Node.js 24 and `npm ci`. Run `npm test` for regressions and `npm run test:desktop` for an isolated Electron smoke test. On headless Linux, run the smoke test under Xvfb.

For each vault format change, retain every historical reader and add a fixture for the new format. Release tests must verify that the latest version imports all historical fixtures on startup, preserves every credential field, and leaves the original file intact if migration fails.

- `npm run dist:mac` builds Apple Silicon packages. With the precompiled icon, add `-- -c.mac.icon=resources/icon.png`.
- `npm run dist:win:x64` and `npm run dist:win:arm64` build the native Windows installers. `npm run dist:win:ia32` uses Electron 43 and writes to `dist/legacy`.
- `npm run dist:linux` builds both x64 packages on Linux. The build host needs `binutils`, `fakeroot`, `xz-utils`, and `zstd`.
- The release workflow checks the tag and release notes, signs Windows installers with `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD`, and verifies all expected assets and uploaded digests before publishing. Stable tags use `v<version>`. Windows x86 uses `v<version>-winx86` until the archive date.

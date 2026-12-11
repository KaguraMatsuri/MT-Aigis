function getDesktopCapabilities(platform = process.platform, env = process.env, ozonePlatform = '') {
  const mac = platform === 'darwin';
  const windows = platform === 'win32';
  const x11 = platform === 'linux' && (ozonePlatform === 'x11' || ((!ozonePlatform || ozonePlatform === 'auto') &&
    env.XDG_SESSION_TYPE !== 'wayland' && !env.WAYLAND_DISPLAY &&
    (env.XDG_SESSION_TYPE === 'x11' || !!env.DISPLAY)));
  return {
    platform,
    miniWindow: mac || windows || x11,
    miniOpacity: mac || windows,
    miniHover: mac || windows,
    alwaysOnTop: mac || windows || x11,
  };
}

function normalizeScrollMode(value, platform = process.platform) {
  if (value === 'system' || value === 'adjusted') return value;
  return platform === 'darwin' ? 'adjusted' : 'system';
}

function chromeUserAgent(chromeVersion, platform = process.platform, arch = process.arch) {
  let system;
  if (platform === 'darwin') {
    system = arch === 'arm64' ? 'Macintosh; Apple Silicon Mac OS X 10_15_7' : 'Macintosh; Intel Mac OS X 10_15_7';
  } else if (platform === 'win32') {
    const machine = { x64: '; Win64; x64', arm64: '; Win64; ARM64' }[arch] || '';
    system = `Windows NT 10.0${machine}`;
  } else {
    const machine = { x64: 'x86_64', arm64: 'aarch64', ia32: 'i686' }[arch] || arch;
    system = `X11; Linux ${machine}`;
  }
  return `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
}

module.exports = { chromeUserAgent, getDesktopCapabilities, normalizeScrollMode };

const fs = require('node:fs');
const { isValidUpdateVersion, matchesSha512, resolveUpdateAssetUrl } = require('./update-notification');

const WINDOWS_X86_EOL = '2027-01-05';
const LEGACY_TAG_SUFFIX = '-winx86';
const RELEASES_URL = 'https://github.com/KaguraMatsuri/MT-Aigis/releases';
const STABLE_TARGETS = ['mac-arm64', 'win-x64', 'win-arm64', 'linux-x64-deb', 'linux-x64-pacman', 'linux-x64-appimage'];
const DESKTOP_TARGETS = {
  'win-x64': { packageType: 'exe', fileSuffix: 'win-x64-setup.exe' },
  'win-arm64': { packageType: 'exe', fileSuffix: 'win-arm64-setup.exe' },
  'win-ia32': { packageType: 'exe', fileSuffix: 'win-ia32-setup.exe', legacy: true },
  'linux-x64-appimage': { packageType: 'appimage', fileSuffix: 'linux-x64.AppImage' },
  'linux-x64-deb': { packageType: 'deb', fileSuffix: 'linux-x64.deb' },
  'linux-x64-pacman': { packageType: 'pacman', fileSuffix: 'linux-x64.pkg.tar.zst' },
};

function readLinuxDistribution() {
  for (const file of ['/etc/os-release', '/usr/lib/os-release']) {
    try {
      const pattern = /^ID=(?:"([a-z0-9_-]+)"|'([a-z0-9_-]+)'|([a-z0-9_-]+))\s*$/m;
      const match = fs.readFileSync(file, 'utf8').match(pattern);
      if (match) return match[1] || match[2] || match[3];
    } catch {}
  }
  return '';
}

function desktopUpdateTarget(platform, arch, distribution = '', appImage = false) {
  if (platform === 'darwin' && arch === 'arm64') return 'mac-arm64';
  if (platform === 'win32' && ['x64', 'arm64', 'ia32'].includes(arch)) return `win-${arch}`;
  if (platform === 'linux' && arch === 'x64') {
    if (appImage) return 'linux-x64-appimage';
    if (distribution === 'ubuntu' || distribution === 'debian') return 'linux-x64-deb';
    if (distribution === 'arch') return 'linux-x64-pacman';
  }
  return '';
}

function legacyUpdatesAvailable(date = new Date()) {
  return date.toISOString().slice(0, 10) < WINDOWS_X86_EOL;
}

function manifestName(target) {
  if (target === 'mac-arm64') return 'latest-mac.yml';
  if (!Object.hasOwn(DESKTOP_TARGETS, target)) throw new Error('Unknown update target.');
  return `latest-${target}.json`;
}

function assetName(target, version) {
  if (!Object.hasOwn(DESKTOP_TARGETS, target) || !isValidUpdateVersion(version)) throw new Error('Invalid update target or version.');
  return `MT-Aigis-${version}-${DESKTOP_TARGETS[target].fileSuffix}`;
}

function releaseTag(target, version) {
  if (!isValidUpdateVersion(version)) throw new Error('Invalid release version.');
  return `v${version}${target === 'win-ia32' ? LEGACY_TAG_SUFFIX : ''}`;
}

function updateManifestUrl(target, version) {
  const location = target === 'win-ia32' ? `download/${releaseTag(target, version)}` : 'latest/download';
  return `${RELEASES_URL}/${location}/${manifestName(target)}`;
}

function validateDesktopManifest(manifest, target) {
  if (!manifest || !isValidUpdateVersion(manifest.version) || manifest.target !== target ||
    !Object.hasOwn(DESKTOP_TARGETS, target)) throw new Error('Invalid desktop update target or version.');
  const { version, asset } = manifest;
  const { packageType, legacy } = DESKTOP_TARGETS[target];
  const fileName = assetName(target, version);
  if (manifest.channel !== (legacy ? 'legacy' : 'stable') || asset?.name !== fileName ||
    !Number.isSafeInteger(asset.size) || asset.size <= 0 || typeof asset.sha512 !== 'string' ||
    !matchesSha512(asset.sha512, asset.sha512) || Buffer.from(asset.sha512, 'base64').toString('base64') !== asset.sha512) {
    throw new Error('Invalid desktop update asset.');
  }
  const downloadUrl = resolveUpdateAssetUrl(asset.url, version, legacy ? LEGACY_TAG_SUFFIX : '');
  if (downloadUrl !== `${RELEASES_URL}/download/${releaseTag(target, version)}/${fileName}`) {
    throw new Error('Invalid desktop update URL.');
  }
  return { version, asset: { ...asset, downloadUrl, packageType } };
}

module.exports = {
  assetName, desktopUpdateTarget, legacyUpdatesAvailable, LEGACY_TAG_SUFFIX, manifestName, readLinuxDistribution,
  releaseTag, RELEASES_URL, STABLE_TARGETS, updateManifestUrl, validateDesktopManifest, WINDOWS_X86_EOL,
};

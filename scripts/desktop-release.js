const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');
const { isValidUpdateVersion } = require('../lib/update-notification');
const { assetName, manifestName, releaseTag, RELEASES_URL, STABLE_TARGETS, validateDesktopManifest } = require('../lib/update-targets');
const { verifyReleaseArtifacts } = require('./verify-release-artifacts');

async function fileDigest(filePath, algorithm, encoding) {
  const hash = crypto.createHash(algorithm);
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest(encoding);
}

function fileSize(filePath) {
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || !stat.size) throw new Error(`Missing or empty release file ${filePath}`);
  return stat.size;
}

async function createManifest(target, directory, releaseVersion = version) {
  const name = assetName(target, releaseVersion);
  const filePath = path.join(directory, name);
  const manifest = {
    version: releaseVersion,
    target,
    channel: target === 'win-ia32' ? 'legacy' : 'stable',
    asset: {
      name,
      url: `${RELEASES_URL}/download/${releaseTag(target, releaseVersion)}/${name}`,
      size: fileSize(filePath),
      sha512: await fileDigest(filePath, 'sha512', 'base64'),
    },
  };
  validateDesktopManifest(manifest, target);
  fs.writeFileSync(path.join(directory, manifestName(target)), `${JSON.stringify(manifest, null, 2)}\n`);
}

async function verifyDesktopTarget(target, directory, releaseVersion = version) {
  const manifestFile = manifestName(target);
  if (target === 'mac-arm64') return verifyReleaseArtifacts(path.join(directory, manifestFile), directory, releaseVersion).files;
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, manifestFile), 'utf8'));
  const { version: manifestVersion, asset } = validateDesktopManifest(manifest, target);
  if (manifestVersion !== releaseVersion) throw new Error(`Unexpected ${target} release version ${manifestVersion}`);
  const filePath = path.join(directory, asset.name);
  if (fileSize(filePath) !== asset.size || await fileDigest(filePath, 'sha512', 'base64') !== asset.sha512) {
    throw new Error(`Size or SHA-512 mismatch for ${asset.name}`);
  }
  return [asset.name, manifestFile];
}

function assertExactNames(actual, expected) {
  if (JSON.stringify(actual.slice().sort()) !== JSON.stringify(expected.slice().sort())) {
    throw new Error(`Release asset set mismatch. Expected ${expected.join(', ')}. Found ${actual.join(', ')}.`);
  }
}

async function verifyRelease(directory, channel, releaseVersion = version) {
  if (!isValidUpdateVersion(releaseVersion) || (channel !== 'stable' && channel !== 'legacy')) {
    throw new Error('Invalid release channel or version.');
  }
  const targets = channel === 'legacy' ? ['win-ia32'] : STABLE_TARGETS;
  const names = (await Promise.all(targets.map(target => verifyDesktopTarget(target, directory, releaseVersion)))).flat().sort();
  assertExactNames(fs.readdirSync(directory), names);
  return names;
}

async function verifyUploadedAssets(directory, names, records) {
  assertExactNames(records.map(record => record.name), names);
  for (const record of records) {
    const filePath = path.join(directory, record.name);
    if (record.state !== 'uploaded' || record.size !== fileSize(filePath) ||
      record.digest !== `sha256:${await fileDigest(filePath, 'sha256', 'hex')}`) {
      throw new Error(`Uploaded asset does not match ${record.name}`);
    }
  }
}

async function main() {
  const [command, directory, targetOrChannel, recordsPath] = process.argv.slice(2);
  if (command === 'create') return createManifest(targetOrChannel, directory);
  if (command === 'verify-target') {
    console.log((await verifyDesktopTarget(targetOrChannel, directory)).join('\n'));
    return;
  }
  if (command === 'verify') {
    const names = await verifyRelease(directory, targetOrChannel);
    if (recordsPath) await verifyUploadedAssets(directory, names, JSON.parse(fs.readFileSync(recordsPath, 'utf8')));
    console.log(names.join('\n'));
    return;
  }
  throw new Error('Use create, verify-target, or verify with a release directory and target or channel.');
}

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

module.exports = { createManifest, verifyDesktopTarget, verifyRelease, verifyUploadedAssets };

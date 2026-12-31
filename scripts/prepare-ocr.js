const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const tar = require('tar');
const yaml = require('js-yaml');
const unzipper = require('unzipper');

const root = path.resolve(__dirname, '..');
const cache = path.join(root, 'build', 'ocr-cache');
const targetDir = path.join(root, 'build', 'ocr-target');
const manifest = path.join(root, 'native', 'ocr', 'Cargo.toml');
const targets = new Map([
  ['mac-arm64', ['aarch64-apple-darwin', 'osx-arm64', 'libonnxruntime.dylib']],
  ['linux-x64', ['x86_64-unknown-linux-gnu', 'linux-x64', 'libonnxruntime.so']],
  ['win-x64', ['x86_64-pc-windows-msvc', 'win-x64', 'onnxruntime.dll']],
  ['win-arm64', ['aarch64-pc-windows-msvc', 'win-arm64', 'onnxruntime.dll']],
  ['win-ia32', ['i686-pc-windows-msvc', 'win-x86', 'onnxruntime.dll']],
]);
const runtimeHashes = {
  '1.24.3': 'e4ab3b236c1b803e1e7167fe9a75caa1b82a2fd4ae82abbd130937c07517bcdb',
  '1.22.1': '7b091e012dcfef2f9cc965f2252041101b1840c748ffbc1c18ba047bd6508b1c',
};

async function verify(file, expected) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== expected) throw new Error('SHA-256: ' + path.basename(file));
}

// Only build machines fetch assets. Never extract an archive before checking its digest.
async function asset(name, url, expected) {
  const file = path.join(cache, name);
  if (fs.existsSync(file)) {
    await verify(file, expected);
    return file;
  }
  const temp = file + '.' + randomUUID();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(180000), redirect: 'error' });
    if (!response.ok) throw new Error(name + ' HTTP ' + response.status);
    await pipeline(response.body, fs.createWriteStream(temp, { flags: 'wx' }));
    await verify(temp, expected);
    fs.renameSync(temp, file);
    return file;
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

async function model(dest, type, name, hash) {
  const base = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/';
  const prefix = name + '_onnx_infer';
  const file = await asset(name + '.tar', base + prefix + '.tar', hash);
  const entries = new Map();
  await tar.t({ file, onReadEntry(entry) {
    if (entry.path === prefix + '/inference.onnx' || entry.path === prefix + '/inference.yml') {
      entries.set(entry.path, entry.concat());
    }
  } });
  fs.writeFileSync(path.join(dest, type + '.onnx'), await entries.get(prefix + '/inference.onnx'));
  if (type === 'rec') {
    const config = yaml.load((await entries.get(prefix + '/inference.yml')).toString('utf8'));
    // PP-OCR CTC reserves zero for blank and adds a trailing space after the dictionary.
    const keys = path.join(dest, 'keys.json');
    fs.writeFileSync(keys, JSON.stringify([...config.PostProcess.character_dict, ' ']));
    await verify(keys, '15d77eb7bb02d9f03bfd63929922894e5cde92b037c3a82f8d4de423e226b6b2');
  }
}

async function runtime(dest, rid, library) {
  // 1.22.1 still ships the x86 CPU runtime. The Rust binding uses the common v20 API.
  const version = rid === 'win-x86' ? '1.22.1' : '1.24.3';
  const name = 'microsoft.ml.onnxruntime.' + version + '.nupkg';
  const url = 'https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/' + version + '/' + name;
  const archive = await unzipper.Open.file(await asset(name, url, runtimeHashes[version]));
  for (const [source, target] of [
    ['runtimes/' + rid + '/native/' + library, library],
    ['LICENSE', 'licenses/ONNX-Runtime.txt'],
    ['ThirdPartyNotices.txt', 'licenses/ONNX-ThirdPartyNotices.txt'],
  ]) {
    const entry = archive.files.find(item => item.path === source);
    if (!entry) throw new Error(source);
    await pipeline(entry.stream(), fs.createWriteStream(path.join(dest, target)));
  }
}

function buildHelper(dest, target, exe) {
  const flags = ['--locked', '--manifest-path', manifest];
  execFileSync('cargo', ['build', ...flags, '--release', '--target', target, '--target-dir', targetDir], { stdio: 'inherit' });
  fs.copyFileSync(path.join(targetDir, target, 'release', exe), path.join(dest, exe));
  const { packages } = JSON.parse(execFileSync('cargo', [
    'metadata', ...flags, '--format-version', '1', '--filter-platform', target,
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));
  const notices = [];
  for (const pkg of packages.filter(pkg => pkg.source)) {
    const dir = path.dirname(pkg.manifest_path);
    const names = fs.readdirSync(dir);
    const file = names.find(f => /^license-mit(?:\.md)?$/i.test(f)) || names.find(f => /^license(?:\.md)?$/i.test(f));
    if (!file) throw new Error(pkg.name + ' LICENSE');
    notices.push(pkg.name + ' ' + pkg.version, fs.readFileSync(path.join(dir, file), 'utf8'));
  }
  fs.writeFileSync(path.join(dest, 'licenses', 'Rust.txt'), notices.join('\n'));
}

async function prepare(target) {
  if (!targets.has(target)) throw new Error('OCR: ' + target);
  const [triple, rid, library] = targets.get(target);
  const dest = path.join(root, 'build', 'ocr', target);
  fs.mkdirSync(cache, { recursive: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const temp = fs.mkdtempSync(dest + '-');
  try {
    fs.mkdirSync(path.join(temp, 'licenses'));
    buildHelper(temp, triple, target.startsWith('win-') ? 'mt-ocr.exe' : 'mt-ocr');
    await model(temp, 'det', 'PP-OCRv6_tiny_det', 'ff6ab415b0a6e0c488550f2fb5d5046f1719848df220b2dc21b56402a65bc05d');
    await model(temp, 'rec', 'PP-OCRv6_small_rec', 'd267ab077a44a0eedb1ea8f8c542d263f211de8e9d7a029bf9fcfff7e5a88fb1');
    const license = await asset('LICENSE-paddle', 'https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/main/LICENSE',
      '3840c5c0c61c294264d2dd77b8777be6ddd90121ef4e0e64abcd22edea581d6e');
    fs.copyFileSync(license, path.join(temp, 'licenses', 'PaddleOCR.txt'));
    await runtime(temp, rid, library);
    if (rid.startsWith('win-')) require('./windows-ocr-runtime').copyWindowsRuntime(temp, rid.slice(4));
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(temp, dest);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

module.exports = async function beforePack(context) {
  const { Arch } = require('electron-builder');
  await prepare(context.packager.platform.buildConfigurationKey + '-' + Arch[context.arch]);
};

if (require.main === module) {
  const os = { darwin: 'mac', win32: 'win', linux: 'linux' }[process.platform];
  prepare(os + '-' + process.arch).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

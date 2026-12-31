const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Resolve only the redistributable CRT, never DLLs from PATH or System32.
function redistRoot() {
  if (process.env.VCToolsRedistDir) return process.env.VCToolsRedistDir;
  const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  const installation = execFileSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'],
    { encoding: 'utf8', windowsHide: true }).trim();
  if (!installation) throw new Error('VCToolsRedistDir');
  const base = path.join(installation, 'VC', 'Redist', 'MSVC');
  const versions = fs.readdirSync(base).filter(name => /^14\.\d+\.\d+$/.test(name));
  if (!versions.length) throw new Error(base);
  return path.join(base, versions.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1));
}

function copyWindowsRuntime(destination, arch, root = redistRoot()) {
  const machine = { x86: 0x14c, x64: 0x8664, arm64: 0xaa64 }[arch];
  if (!machine || !path.isAbsolute(root)) throw new Error('VCToolsRedistDir: ' + arch);
  const base = path.join(root, arch);
  const crt = fs.readdirSync(base).find(name => /^Microsoft\.VC14\d\.CRT$/i.test(name));
  if (!crt) throw new Error(base);
  const names = ['msvcp140.dll', 'msvcp140_1.dll', 'vcruntime140.dll'];
  if (arch === 'x64') names.push('vcruntime140_1.dll');
  for (const name of names) {
    const dll = fs.readFileSync(path.join(base, crt, name));
    const pe = dll.readUInt32LE(0x3c);
    if (dll.readUInt16LE(0) !== 0x5a4d || dll.readUInt32LE(pe) !== 0x4550 || dll.readUInt16LE(pe + 4) !== machine) {
      throw new Error(arch + ': ' + name);
    }
    fs.writeFileSync(path.join(destination, name), dll);
  }
}

module.exports = { copyWindowsRuntime };

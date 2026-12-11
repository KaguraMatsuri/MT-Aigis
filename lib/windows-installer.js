const { execFile } = require('node:child_process');
const path = require('node:path');
const { promisify } = require('node:util');

const verifySignature = `
  $ErrorActionPreference = 'Stop'
  $current = Get-AuthenticodeSignature -LiteralPath $env:MT_AIGIS_CURRENT_EXE
  $update = Get-AuthenticodeSignature -LiteralPath $env:MT_AIGIS_UPDATE_PATH
  if ($current.Status -ne 'Valid' -or $update.Status -ne 'Valid' -or
      $current.SignerCertificate.Subject -cne $update.SignerCertificate.Subject -or
      $current.SignerCertificate.Issuer -cne $update.SignerCertificate.Issuer) {
    throw 'Installer signature does not match the installed publisher.'
  }
`;

function verifyWindowsInstaller(installerPath, currentExecutable = process.execPath) {
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return promisify(execFile)(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', verifySignature], {
    windowsHide: true,
    timeout: 30000,
    env: { ...process.env, MT_AIGIS_UPDATE_PATH: installerPath, MT_AIGIS_CURRENT_EXE: currentExecutable },
  });
}

module.exports = { verifyWindowsInstaller };

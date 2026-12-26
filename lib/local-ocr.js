const childProcess = require('node:child_process');
const path = require('node:path');

// Only the main process chooses the executable. The renderer supplies no paths,
// environment variables, command-line arguments or library search directories.
function ocrDirectory() {
  if (process.versions.electron && require('electron').app.isPackaged) {
    return path.join(process.resourcesPath, 'ocr');
  }
  const platform = { darwin: 'mac', win32: 'win', linux: 'linux' }[process.platform];
  return path.join(__dirname, '..', 'build', 'ocr', platform + '-' + process.arch);
}

async function recognize(png, signal) {
  if (signal?.aborted || !Buffer.isBuffer(png) || !png.length) return null;
  const windows = process.platform === 'win32';
  const cwd = ocrDirectory();
  const executable = path.join(cwd, windows ? 'mt-ocr.exe' : 'mt-ocr');
  return new Promise(resolve => {
    const child = childProcess.execFile(executable, [], {
      cwd, signal, windowsHide: true,
      env: windows ? { SystemRoot: process.env.SystemRoot } : {},
      timeout: 15000, maxBuffer: 1024 * 1024,
    }, (error, stdout) => {
      if (error || signal?.aborted) return resolve(null);
      try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
    });
    // The worker can exit before it finishes reading stdin, e.g. a missing DLL.
    child.stdin?.on('error', () => {
      child.kill();
      resolve(null);
    });
    child.stdin?.end(png);
  });
}

module.exports = { recognize };

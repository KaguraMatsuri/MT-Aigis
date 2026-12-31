// The bundled Nsis7z decoder silently skips binaries compressed with the ARM64
// filter. Pin this build to BCJ until electron-builder includes upstream #9989.
process.env.ELECTRON_BUILDER_7Z_FILTER = 'BCJ';
require('electron-builder/cli.js');

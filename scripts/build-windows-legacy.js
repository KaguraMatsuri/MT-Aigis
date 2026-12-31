const { Arch, Platform, build } = require('electron-builder');

build({
  targets: Platform.WINDOWS.createTarget(['nsis'], Arch.ia32),
  publish: 'never',
  config: {
    electronVersion: '43.10.1',
    appId: 'com.matsuri.mt-aigis.x86',
    productName: 'MT-Aigis 32-bit',
    directories: { output: 'dist/legacy' },
  },
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

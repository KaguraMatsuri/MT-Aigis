const { contextBridge, ipcRenderer, nativeImage } = require('electron');

let miniWindowIcon;
let revealIcon;

function namedIconData(name) {
  try {
    const image = nativeImage.createFromNamedImage(name);
    return image.isEmpty() ? '' : image.toDataURL();
  } catch {
    return '';
  }
}

contextBridge.exposeInMainWorld('mtAigis', {
  getMiniWindowIcon() {
    if (process.platform !== 'darwin') return '';
    return miniWindowIcon ??= namedIconData('fish');
  },
  getRevealIcon() {
    if (process.platform !== 'darwin') return '';
    return revealIcon ??= namedIconData('eye');
  },
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  on: (channel, listener) => {
    const wrapped = (_, payload) => listener(payload);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
  version: '2.0.0',
});

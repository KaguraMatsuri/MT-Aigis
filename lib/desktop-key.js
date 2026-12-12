const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const LINUX_KEYRINGS = new Set(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']);

function createDesktopKeyProvider(directory, safeStorage, platform = process.platform) {
  const wrappedPath = path.join(directory, 'desktop-key.enc');
  const legacyPath = path.join(directory, 'master.key');
  const backend = platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'Windows DPAPI';
  const available = safeStorage.isEncryptionAvailable() &&
    (platform === 'win32' || LINUX_KEYRINGS.has(backend));

  function unwrap(encrypted) {
    const key = Buffer.from(safeStorage.decryptString(encrypted), 'base64');
    if (key.length !== 32) throw new Error('Invalid key in protected desktop storage.');
    return key;
  }

  return {
    available,
    backend,
    hasKey: () => fs.existsSync(wrappedPath) || fs.existsSync(legacyPath),
    load({ existingConfig }) {
      if (!available) throw new Error('Protected desktop storage is unavailable.');
      if (fs.existsSync(wrappedPath)) return unwrap(fs.readFileSync(wrappedPath));
      const legacy = fs.existsSync(legacyPath);
      if (existingConfig && !legacy) throw new Error('The protected desktop key is missing.');
      const key = legacy ? fs.readFileSync(legacyPath) : crypto.randomBytes(32);
      if (key.length !== 32) throw new Error('Invalid local master key.');
      const encrypted = safeStorage.encryptString(key.toString('base64'));
      if (!unwrap(encrypted).equals(key)) throw new Error('Protected desktop key could not be verified.');
      const temporary = `${wrappedPath}.${crypto.randomUUID()}.tmp`;
      try {
        fs.writeFileSync(temporary, encrypted, { mode: 0o600, flag: 'wx' });
        fs.renameSync(temporary, wrappedPath);
      } finally {
        fs.rmSync(temporary, { force: true });
      }
      return key;
    },
    removeLegacyKey(key) {
      if (fs.existsSync(wrappedPath) && fs.existsSync(legacyPath) && fs.readFileSync(legacyPath).equals(key)) {
        fs.unlinkSync(legacyPath);
      }
    },
  };
}

module.exports = { createDesktopKeyProvider };

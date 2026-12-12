const fs = require('fs');
const path = require('path');
const { randomUUID } = require('node:crypto');
const { decryptEnvelope, encryptEnvelope, isEnvelopeV2 } = require('./aes-gcm-v2');

const FIELDS = ['email', 'password', 'twofa'];
const LEGACY_FIELDS = [...FIELDS, 'twoFactorCode'];
const ENVELOPE_FIELDS = ['version', 'algorithm', 'iv', 'tag', 'data', 'keySource'];
const CLIENT_KEY = Buffer.from('2d893c779b3f04276d69cb380812d6b93e1818cd40c4b2741a8def58457e3d68', 'hex');

function emptyVault() {
  return {
    email: '',
    password: '',
    twofa: '',
  };
}

function normalizeVault(payload) {
  const clean = emptyVault();
  for (const field of FIELDS) {
    clean[field] = String(payload && payload[field] || '');
  }
  clean.email = clean.email.trim();
  clean.twofa = clean.twofa.trim();
  return clean;
}

function parseVault(text) {
  try {
    const record = JSON.parse(text);
    if (record && typeof record === 'object' && !Array.isArray(record)) return record;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new Error('Invalid password vault file.');
}

function readCredentials(record) {
  const present = LEGACY_FIELDS.filter(field => Object.hasOwn(record, field));
  if (!present.length || present.some(field => record[field] !== null && typeof record[field] === 'object')) {
    throw new Error('Invalid credentials in password vault.');
  }
  return normalizeVault({ ...record, twofa: record.twofa || record.twoFactorCode });
}

class PlainVault {
  static usesUserKey(filePath) {
    if (!fs.existsSync(filePath)) return false;
    try {
      return parseVault(fs.readFileSync(filePath, 'utf8')).keySource === 'user';
    } catch {
      return false;
    }
  }

  constructor(filePath, getUserKey) {
    if (typeof getUserKey !== 'function') throw new Error('A protected vault key provider is required.');
    this.filePath = filePath;
    this.getUserKey = getUserKey;
  }

  exists() {
    return fs.existsSync(this.filePath);
  }

  status(includeData = false) {
    if (!this.exists()) return { exists: false, updatedAt: '', error: '' };
    try {
      const data = this.load();
      const stats = fs.statSync(this.filePath);
      return {
        exists: true,
        updatedAt: stats.mtime.toISOString(),
        error: '',
        ...(includeData ? { data } : {}),
      };
    } catch (error) {
      return {
        exists: true,
        updatedAt: '',
        error: error && error.message ? error.message : String(error),
      };
    }
  }

  load({ migrate = true } = {}) {
    if (!this.exists()) return emptyVault();
    const { data, legacy } = this.#decode(fs.readFileSync(this.filePath, 'utf8'));
    if (migrate && legacy) this.#write(data);
    return data;
  }

  save(payload) {
    this.load({ migrate: false });
    this.#write(normalizeVault(payload));
    return this.status();
  }

  #userKey() {
    const key = this.getUserKey();
    if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('The protected vault key is unavailable.');
    return key;
  }

  #decode(text) {
    const record = parseVault(text);
    if (!ENVELOPE_FIELDS.some(field => Object.hasOwn(record, field))) {
      return { data: readCredentials(record), legacy: true };
    }
    if (!isEnvelopeV2(record) || (Object.hasOwn(record, 'keySource') && record.keySource !== 'user')) {
      throw new Error('Unsupported password vault format.');
    }
    // The embedded key only reads v1.3.0 through v1.6.0 vaults.
    const legacy = !Object.hasOwn(record, 'keySource');
    const plaintext = decryptEnvelope(record, legacy ? CLIENT_KEY : this.#userKey());
    return { data: readCredentials(parseVault(plaintext.toString('utf8'))), legacy };
  }

  #write(clean) {
    const key = this.#userKey();
    const payload = encryptEnvelope(Buffer.from(JSON.stringify(clean), 'utf8'), key);
    payload.keySource = 'user';
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.chmodSync(directory, 0o700);
    const temporary = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600, flag: 'wx', flush: true });
      const { data, legacy } = this.#decode(fs.readFileSync(temporary, 'utf8'));
      if (legacy || FIELDS.some(field => data[field] !== clean[field])) {
        throw new Error('The replacement password vault could not be verified.');
      }
      fs.renameSync(temporary, this.filePath);
    } catch (error) {
      try { fs.rmSync(temporary, { force: true }); } catch {}
      throw error;
    }
  }
}

module.exports = {
  PlainVault,
  emptyVault,
};

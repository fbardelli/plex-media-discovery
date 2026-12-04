const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  tmdbApiKey: '',
  plexHost: '',
  plexPort: '32400',
  plexToken: '',
  plexUseHttps: false,
  plexWatchlistSync: false,
  region: 'US',
};

const SECRET_KEYS = ['tmdbApiKey', 'plexToken'];
const PREFIX = 'enc:';

/**
 * JSON settings store. Secrets are encrypted with the OS keychain
 * (Electron safeStorage) when a cipher is supplied and available.
 */
class Settings {
  constructor(file, cipher = null) {
    this.file = file;
    this.cipher = cipher;
  }

  _encrypt(value) {
    if (!value || !this.cipher || !this.cipher.isEncryptionAvailable()) return value;
    return PREFIX + this.cipher.encryptString(value).toString('base64');
  }

  _decrypt(value) {
    if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
    if (!this.cipher || !this.cipher.isEncryptionAvailable()) return '';
    try {
      return this.cipher.decryptString(Buffer.from(value.slice(PREFIX.length), 'base64'));
    } catch {
      return '';
    }
  }

  load() {
    let stored = {};
    try {
      stored = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      // first run or unreadable file: fall back to defaults
    }
    const merged = { ...DEFAULTS, ...stored };
    for (const key of SECRET_KEYS) merged[key] = this._decrypt(merged[key]) || '';
    return merged;
  }

  save(partial) {
    const next = { ...this.load(), ...partial };
    const out = {};
    for (const key of Object.keys(DEFAULTS)) {
      out[key] = SECRET_KEYS.includes(key) ? this._encrypt(next[key]) : next[key];
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(out, null, 2), { mode: 0o600 });
    return this.load();
  }
}

module.exports = { Settings, DEFAULTS };

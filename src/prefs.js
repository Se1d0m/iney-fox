// Настройки Инея (не Claude Code): %APPDATA%\Iney\prefs.json.
const fs = require('fs');
const path = require('path');

// compact — окно свёрнуто в одну строку; autostart — запускать вместе с Windows.
const DEFAULTS = { sound: true, compact: false, autostart: true };

class Prefs {
  constructor(file) {
    this.file = file;
    this.values = { ...DEFAULTS };
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (data && typeof data === 'object') for (const k of Object.keys(DEFAULTS)) if (typeof data[k] === typeof DEFAULTS[k]) this.values[k] = data[k];
    } catch {}
  }

  get(key) {
    return this.values[key];
  }

  set(key, value) {
    if (!(key in DEFAULTS) || typeof value !== typeof DEFAULTS[key]) return;
    this.values[key] = value;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.values, null, 2), 'utf8');
    } catch {}
  }

  all() {
    return { ...this.values };
  }
}

module.exports = { Prefs, DEFAULTS };

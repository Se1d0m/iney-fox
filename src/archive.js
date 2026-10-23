// Архив законченных задач: что просили, чем закончилось, сколько заняло.
// Хранится в %APPDATA%\Iney\archive.json, новые сверху, не больше LIMIT записей:
// пользователь хочет видеть 10 последних задач, более старые удаляются сами.
const fs = require('fs');
const path = require('path');

const LIMIT = 10;

class Archive {
  constructor(file, limit = LIMIT) {
    this.file = file;
    this.limit = limit;
    this.items = [];
    this.load();
  }

  load() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(data)) this.items = data.slice(0, this.limit);
    } catch {
      this.items = [];
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.items), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch {}
  }

  add(record) {
    if (!record || !record.sessionId) return;
    this.items.unshift({ ...record, archivedAt: Date.now() });
    if (this.items.length > this.limit) this.items.length = this.limit;
    this.save();
  }

  list() {
    return this.items;
  }

  clear() {
    this.items = [];
    this.save();
  }
}

module.exports = { Archive, LIMIT };

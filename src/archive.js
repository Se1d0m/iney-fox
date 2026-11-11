// Архив законченных задач: что просили, чем закончилось, сколько заняло.
// Хранится в %APPDATA%\Iney\archive.json, новые сверху, не больше LIMIT записей.
// Одна запись на сессию: задача — это вся сессия, а не каждый ответ Claude в ней
// (так попросил пользователь: архив не должен дробиться на отдельные шаги).
const fs = require('fs');
const path = require('path');
const { isInternalCodexArchiveRecord } = require('./codex-internal');

const LIMIT = 10;

// Новый ответ той же сессии: обновляем запись, время — от самого первого начала.
function merge(newer, older) {
  if (!older) return { ...newer, turns: newer.turns || 1 };
  const starts = [newer.startedAt, older.startedAt].filter((t) => Number.isFinite(t));
  return {
    ...older,
    ...newer,
    title: newer.title && newer.title !== 'Без названия' ? newer.title : older.title,
    prompt: newer.prompt || older.prompt,
    plan: newer.plan || older.plan,
    planDone: newer.planDone || older.planDone,
    startedAt: starts.length ? Math.min(...starts) : newer.startedAt,
    turns: (newer.turns || 1) + (older.turns || 1),
  };
}

// Склеивает повторы одной сессии (архив версий до 0.3.2 хранил каждый ответ отдельно).
function dedupe(items) {
  const out = [];
  const byId = new Map();
  for (const it of items) {
    if (!it || !it.sessionId) continue;
    const at = byId.get(it.sessionId);
    if (at === undefined) {
      byId.set(it.sessionId, out.length);
      out.push({ ...it, turns: it.turns || 1 });
    } else {
      out[at] = merge(out[at], it); // out[at] новее: список идёт от новых к старым
    }
  }
  return out;
}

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
      if (Array.isArray(data)) {
        const entries = dedupe(data);
        const visible = entries.filter(r => !isInternalCodexArchiveRecord(r));
        this.items = visible.slice(0, this.limit);
        if (visible.length !== entries.length) {
          // Одна исходная копия, а не новая копия при каждом запуске.
          // Если копию сохранить нельзя, показываем чистый список без миграции файла.
          const backup = `${this.file}.before-internal-filter`;
          try {
            if (!fs.existsSync(backup)) fs.copyFileSync(this.file, backup);
          } catch { return; }
          this.save();
        }
      }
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
    const i = this.items.findIndex((it) => it.sessionId === record.sessionId);
    const older = i >= 0 ? this.items.splice(i, 1)[0] : null;
    this.items.unshift({ ...merge(record, older), archivedAt: Date.now() });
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

module.exports = { Archive, LIMIT, dedupe };

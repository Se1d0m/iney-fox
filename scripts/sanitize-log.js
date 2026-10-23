// Обезличивает журнал Инея, чтобы сохранить его как образец в test/fixtures/.
// node scripts/sanitize-log.js <events.jsonl> <out.jsonl> [--session <id>,<id>]
// Служебные поля остаются как есть, тексты задач, ответы и содержимое файлов
// заменяются заглушкой, пути — на вымышленные (одинаковые пути дают одинаковую замену).

const fs = require('fs');

// Поля, которые безопасно сохранить дословно.
const KEEP = new Set([
  'received_at', 'hook_event_name', 'session_id', 'prompt_id', 'tool_use_id', 'tool_name',
  'permission_mode', 'source', 'reason', 'mcp_server', 'duration_ms', 'stop_hook_active',
  'notification_type', 'is_interrupt', 'agent_id', 'agent_type', 'level', 'behavior', 'type',
]);
const PATHS = new Set(['cwd', 'transcript_path', 'scratchpad_dir']);
const MASK = '<скрыто>';

function sanitizer() {
  const folders = new Map();
  const fakePath = (p) => {
    // Путь заменяем целиком по папке проекта: C:\Users\user\Projects\project-N\...
    const key = String(p);
    if (!folders.has(key)) folders.set(key, `C:\\Users\\user\\Projects\\project-${folders.size + 1}`);
    return folders.get(key);
  };
  const mask = (value, key) => {
    if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
    if (Array.isArray(value)) return value.map((v) => mask(v));
    if (typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = clean(k, v);
      return out;
    }
    return key && KEEP.has(key) ? value : MASK;
  };
  const clean = (key, value) => {
    if (PATHS.has(key) && typeof value === 'string') return fakePath(value);
    if (KEEP.has(key)) return value;
    // effort: { level: "high" } — объект с безопасным полем.
    return mask(value, null);
  };
  return (event) => {
    const out = {};
    for (const [k, v] of Object.entries(event)) out[k] = clean(k, v);
    return out;
  };
}

function sanitizeLines(lines, onlySessions) {
  const clean = sanitizer();
  const out = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (onlySessions && !onlySessions.includes(e.session_id)) continue;
    out.push(clean(e));
  }
  return out;
}

if (require.main === module) {
  const [input, output, flag, ids] = process.argv.slice(2);
  const only = flag === '--session' ? ids.split(',') : null;
  const lines = fs.readFileSync(input, 'utf8').split(/\r?\n/);
  const events = sanitizeLines(lines, only);
  fs.writeFileSync(output, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  console.log(`Сохранено событий: ${events.length}`);
}

module.exports = { sanitizeLines, MASK };

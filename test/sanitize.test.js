const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { sanitizeLines, MASK } = require('../scripts/sanitize-log');

test('обезличивание убирает тексты и пути, оставляет служебные поля', () => {
  const raw = {
    received_at: '2026-10-23T16:00:00.000Z',
    session_id: 's1',
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_use_id: 't1',
    cwd: 'C:\\Users\\pavel\\Секретный проект',
    prompt: 'пароль 12345',
    tool_input: { command: 'type C:\\Users\\pavel\\secret.txt', timeout: 10 },
    effort: { level: 'high' },
  };
  const [out] = sanitizeLines([JSON.stringify(raw)]);
  const text = JSON.stringify(out);
  assert.ok(!text.includes('pavel'));
  assert.ok(!text.includes('12345'));
  assert.equal(out.tool_name, 'Bash');
  assert.equal(out.tool_input.command, MASK);
  assert.equal(out.tool_input.timeout, 10);
  assert.equal(out.effort.level, 'high');
  assert.match(out.cwd, /^C:\\Users\\user\\Projects\\project-\d+$/);
});

test('в сохранённых образцах нет личных данных', () => {
  const dir = path.join(__dirname, 'fixtures');
  for (const f of fs.readdirSync(dir)) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!/pavel|gmail|Claude-Data|AppData/i.test(text), `${f}: найдены личные данные`);
  }
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Sessions } = require('../src/sessions');
const { Archive } = require('../src/archive');
const { isInternalCodexEvent, isInternalCodexArchiveRecord } = require('../src/codex-internal');

const memory = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'memories_v2');
const suggestions = 'C:\\Users\\pavel\\AppData\\Local\\OpenAI\\Codex\\bin\\f71a721e0e6193a9';
const base = { iney_provider: 'codex', transcript_path: null, permission_mode: 'bypassPermissions' };
const sources = [
  { cwd: memory, prompt: 'Consolidate the supplied rollout summaries into `memory_summary.md` so another agent understands the user.' },
  { cwd: suggestions, prompt: '# Overview\nGenerate 0 to 3 hyperpersonalized suggestions for what this user can do with Codex.' },
  { cwd: suggestions, prompt: 'You are an expert at upholding safety and compliance standards for Codex ambient suggestions. I will present candidates.' },
];

test('Codex: три служебные сессии не создают карточки, планы и архив даже при поздних событиях', () => {
  const records = [];
  const sessions = new Sessions({ onFinish: record => records.push(record) });
  sources.forEach((source, i) => {
    const event = { ...base, ...source, session_id: `internal-${i}`, turn_id: 't1' };
    assert.equal(isInternalCodexEvent(event), true);
    for (const hook_event_name of ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']) {
      assert.equal(sessions.apply({ ...event, hook_event_name, tool_name: 'update_plan', tool_input: { plan: [{ step: 'Internal', status: 'in_progress' }] } }, 1000 + i), false);
    }
    assert.equal(sessions.apply({ iney_provider: 'codex', session_id: event.session_id, hook_event_name: 'SessionEnd' }), false);
    assert.equal(sessions.apply({ iney_provider: 'codex', session_id: event.session_id, hook_event_name: 'Stop' }), false);
  });
  assert.equal(sessions.size, 0);
  assert.deepEqual(sessions.cards(), []);
  assert.equal(sessions.overall(), 'sleeping');
  assert.deepEqual(records, []);
});

test('Codex: язык, bypassPermissions и отсутствие транскрипта по отдельности не скрывают настоящие задачи', () => {
  const cases = [
    { ...base, cwd: 'C:/Projects/Example', prompt: sources[0].prompt },
    { ...base, cwd: suggestions, transcript_path: 'C:/sessions/user.jsonl', prompt: 'Please inspect this directory' },
    { ...base, cwd: memory, permission_mode: 'default', prompt: 'Проверь мои файлы памяти' },
    { ...base, cwd: suggestions, transcript_path: undefined, prompt: 'An English task' },
    { ...base, cwd: 'C:/Projects/memories_v2', prompt: sources[0].prompt },
    { ...base, cwd: memory, iney_provider: 'claude', prompt: sources[0].prompt },
  ];
  for (const [i, event] of cases.entries()) {
    assert.equal(isInternalCodexEvent(event), false);
    const records = [];
    const sessions = new Sessions({ onFinish: r => records.push(r) });
    const session_id = `user-${i}`;
    sessions.apply({ ...event, session_id, turn_id: 't1', hook_event_name: 'UserPromptSubmit' }, 1000);
    sessions.apply({ ...event, session_id, turn_id: 't1', hook_event_name: 'Stop', last_assistant_message: 'Done.' }, 2000);
    assert.equal(sessions.cards().length, 1);
    assert.equal(sessions.cards()[0].state, 'done');
    assert.equal(records.length, 1);
  }
});

test('Codex: служебная сессия не затрагивает параллельную пользовательскую; настоящий транскрипт снимает подавление ID', () => {
  const sessions = new Sessions();
  const internal = { ...base, ...sources[0], session_id: 'memory', hook_event_name: 'UserPromptSubmit' };
  sessions.apply(internal, 1000);
  sessions.apply({ iney_provider: 'codex', session_id: 'user', hook_event_name: 'UserPromptSubmit', prompt: 'Моя задача' }, 1100);
  sessions.apply({ iney_provider: 'codex', session_id: 'memory', hook_event_name: 'PermissionRequest' }, 1200);
  assert.equal(sessions.size, 1);
  assert.equal(sessions.get('codex:user').title, 'Моя задача');
  sessions.apply({ ...internal, transcript_path: 'C:/sessions/real.jsonl', prompt: 'Теперь настоящий запрос' }, 1300);
  assert.equal(sessions.get('codex:memory').title, 'Теперь настоящий запрос');
});

test('Codex: позднее распознавание служебной сессии убирает уже созданное состояние без архивной записи', () => {
  const records = [];
  const sessions = new Sessions({ onFinish: r => records.push(r) });
  sessions.apply({ iney_provider: 'codex', session_id: 'late', hook_event_name: 'SessionStart' }, 1000);
  assert.equal(sessions.size, 1);
  assert.equal(sessions.apply({ ...base, ...sources[0], session_id: 'late', hook_event_name: 'UserPromptSubmit' }, 1100), true);
  assert.equal(sessions.size, 0);
  assert.deepEqual(records, []);
});

test('Codex: очистка старого архива сохраняет пользовательские записи и одну исходную копию', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iney-internal-'));
  const file = path.join(dir, 'archive.json');
  const oldInternal = sources.map((r, i) => ({ ...r, sessionId: `codex:old-${i}`, outcome: 'done' }));
  const user = { sessionId: 'codex:user', cwd: 'C:/Projects/Example', prompt: sources[0].prompt, title: 'User English task', outcome: 'done' };
  const claude = { ...oldInternal[0], sessionId: 'claude-real' };
  const unknown = { ...oldInternal[0], sessionId: 'codex:unknown', prompt: 'Inspect the memory folder for me' };
  const original = [oldInternal[0], user, oldInternal[1], claude, oldInternal[2], unknown];
  const text = JSON.stringify(original);
  fs.writeFileSync(file, text);
  oldInternal.forEach(r => assert.equal(isInternalCodexArchiveRecord(r), true));
  [user, claude, unknown].forEach(r => assert.equal(isInternalCodexArchiveRecord(r), false));
  const archive = new Archive(file);
  const expected = [user.sessionId, claude.sessionId, unknown.sessionId];
  assert.deepEqual(archive.list().map(r => r.sessionId), expected);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).map(r => r.sessionId), expected);
  assert.equal(fs.readFileSync(`${file}.before-internal-filter`, 'utf8'), text);
  new Archive(file);
  assert.equal(fs.readFileSync(`${file}.before-internal-filter`, 'utf8'), text);
  assert.equal(fs.readdirSync(dir).length, 2);
});

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { Sessions, projectName, formatElapsed, eventTime } = require('../src/sessions');

const MIN = 60 * 1000;

function fixture(name) {
  return fs
    .readFileSync(path.join(__dirname, 'fixtures', name), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

function replay(events, store = new Sessions()) {
  for (const e of events) store.apply(e);
  return store;
}

const APP = fixture('app-session.jsonl');
const MAIN_ID = '38b90154-6961-4b42-8b00-249353ff31d4';

test('С2: по журналу приложения Claude видны папка, ID, последнее событие и время работы', () => {
  const store = replay(APP);
  const s = store.list(eventTime(APP[APP.length - 1])).find((x) => x.id === MAIN_ID);
  assert.ok(s, 'сессия есть');
  assert.equal(s.shortId, '38b90154');
  const last = APP.filter((e) => e.session_id === MAIN_ID).pop();
  assert.equal(s.cwd, last.cwd, 'папка обновляется, если сессия сменила папку');
  assert.equal(s.project, projectName(last.cwd));
  assert.equal(s.lastEvent, last.tool_name ? `${last.hook_event_name} · ${last.tool_name}` : last.hook_event_name);
  assert.ok(s.elapsedMs >= 0);
  assert.ok(s.startedAt <= s.lastEventAt);
});

test('С4: штатный конец сессии убирает карточку сразу', () => {
  const store = replay(APP);
  // Сессия f2766604 в журнале началась и закончилась.
  assert.equal(store.get('f2766604-62a9-4921-89b8-13623612b755'), undefined);
  // SessionEnd неизвестной сессии ничего не ломает.
  assert.equal(store.get('7d93b479-4c71-4a72-863e-c694c1bb2fe7'), undefined);
});

test('С4: карточка без событий исчезает через 10 минут по умолчанию', () => {
  const store = new Sessions();
  const t0 = Date.parse('2026-10-23T10:00:00Z');
  store.apply({ session_id: 'a', hook_event_name: 'UserPromptSubmit', cwd: 'C:\\p\\a' }, t0);
  assert.deepEqual(store.sweep(t0 + 9 * MIN), []);
  assert.equal(store.size, 1);
  assert.deepEqual(store.sweep(t0 + 10 * MIN), ['a']);
  assert.equal(store.size, 0);
});

test('С4: занятая сессия (идёт инструмент или ждёт ответа) живёт до 60 минут', () => {
  const store = new Sessions();
  store.apply({ session_id: 'build', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't1' }, 0);
  store.apply({ session_id: 'ask', hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, 0);
  store.apply({ session_id: 'idle', hook_event_name: 'Stop' }, 0);
  assert.deepEqual(store.sweep(30 * MIN), ['idle']);
  assert.ok(store.get('build') && store.get('ask'));
  assert.deepEqual(store.sweep(60 * MIN).sort(), ['ask', 'build']);
  // Инструмент закончился — дальше обычный тайм-аут.
  const s2 = new Sessions();
  s2.apply({ session_id: 'a', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't1' }, 0);
  s2.apply({ session_id: 'a', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 't1' }, MIN);
  assert.deepEqual(s2.sweep(11 * MIN), ['a']);
});

test('С4: тайм-аут задаётся настройкой', () => {
  const store = new Sessions({ timeoutMs: 2 * MIN });
  store.apply({ session_id: 'a', hook_event_name: 'SessionStart' }, 0);
  store.apply({ session_id: 'b', hook_event_name: 'SessionStart' }, MIN);
  assert.deepEqual(store.sweep(2 * MIN), ['a']);
  assert.ok(store.get('b'));
});

test('С5: две параллельные сессии не путаются', () => {
  const one = APP.filter((e) => e.session_id === MAIN_ID);
  // Вторая сессия: те же события, другой ID и папка, сдвиг по времени на 7 секунд.
  const two = one.map((e) => ({
    ...e,
    session_id: 'bbbbbbbb-0000-4000-8000-000000000002',
    cwd: 'C:\\Users\\user\\Projects\\второй-проект',
    prompt_id: e.prompt_id && 'b-' + e.prompt_id,
    tool_use_id: e.tool_use_id && 'b-' + e.tool_use_id,
    received_at: new Date(eventTime(e) + 7000).toISOString(),
  }));
  const mixed = [...one, ...two].sort((a, b) => eventTime(a) - eventTime(b));
  const together = replay(mixed);
  const alone1 = replay(one).get(MAIN_ID);
  const alone2 = replay(two).get(two[0].session_id);
  const t1 = together.get(MAIN_ID);
  const t2 = together.get(two[0].session_id);
  assert.equal(together.size, 2);
  for (const [a, b] of [[t1, alone1], [t2, alone2]]) {
    assert.equal(a.state, b.state);
    assert.equal(a.cwd, b.cwd);
    assert.equal(a.lastEvent, b.lastEvent);
    assert.equal(a.lastEventAt, b.lastEventAt);
  }
  assert.equal(t2.project, 'второй-проект');
});

test('состояния по событиям: задача, поиск, работа, ожидание, готово', () => {
  const s = new Sessions();
  const id = 'x';
  const at = (name, extra = {}) => {
    s.apply({ session_id: id, hook_event_name: name, cwd: 'C:\\p\\лиса', ...extra }, Date.now());
    return s.get(id).state;
  };
  assert.equal(at('SessionStart'), 'idle');
  assert.equal(at('UserPromptSubmit', { prompt_id: 'p1' }), 'accepted');
  assert.equal(at('PreToolUse', { tool_name: 'Grep', tool_use_id: 't1', prompt_id: 'p1' }), 'searching');
  assert.equal(at('PostToolUse', { tool_name: 'Grep', tool_use_id: 't1', prompt_id: 'p1' }), 'thinking');
  assert.equal(at('PreToolUse', { tool_name: 'Bash', tool_use_id: 't2', prompt_id: 'p1', tool_input: { command: 'npm test' } }), 'working');
  assert.equal(s.get(id).detail, 'npm test');
  assert.equal(at('PermissionRequest', { tool_name: 'Bash', prompt_id: 'p1', tool_input: { command: 'npm test' } }), 'waiting');
  assert.match(s.get(id).detail, /Разрешить Bash\? npm test/);
  assert.equal(at('PostToolUse', { tool_name: 'Bash', tool_use_id: 't2', prompt_id: 'p1' }), 'thinking');
  const q = { questions: [{ question: 'Какого цвета глаза у Инея?', options: [] }] };
  assert.equal(at('PreToolUse', { tool_name: 'AskUserQuestion', tool_use_id: 't3', prompt_id: 'p1', tool_input: q }), 'waiting');
  assert.equal(s.get(id).detail, 'Какого цвета глаза у Инея?');
  assert.equal(at('Stop', { prompt_id: 'p1' }), 'done');
  assert.equal(at('StopFailure', { prompt_id: 'p2', error: 'rate_limit' }), 'error');
  assert.equal(at('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission' }), 'waiting');
  assert.equal(projectName('C:\\p\\лиса'), 'лиса');
});

test('события не по порядку не сбивают состояние', () => {
  const s = new Sessions();
  const ev = (name, extra) => s.apply({ session_id: 'y', hook_event_name: name, prompt_id: 'p1', ...extra }, Date.now());
  ev('UserPromptSubmit');
  ev('PostToolUse', { tool_name: 'Read', tool_use_id: 'r1' });
  ev('PreToolUse', { tool_name: 'Read', tool_use_id: 'r1' }); // опоздал
  assert.equal(s.get('y').state, 'thinking');
  ev('Stop');
  ev('PostToolUse', { tool_name: 'Read', tool_use_id: 'r2' }); // опоздал после Stop
  assert.equal(s.get('y').state, 'done');
  s.apply({ session_id: 'y', hook_event_name: 'UserPromptSubmit', prompt_id: 'p2' }, Date.now());
  assert.equal(s.get('y').state, 'accepted', 'новая задача снова меняет состояние');
});

test('порядок карточек: ждёт вас → готово → работает', () => {
  const s = new Sessions();
  s.apply({ session_id: 'work', hook_event_name: 'PreToolUse', tool_name: 'Bash' }, 3);
  s.apply({ session_id: 'done', hook_event_name: 'Stop' }, 2);
  s.apply({ session_id: 'wait', hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, 1);
  assert.deepEqual(s.list(10).map((x) => x.id), ['wait', 'done', 'work']);
  assert.equal(s.overall(), 'waiting');
  assert.equal(new Sessions().overall(), 'sleeping');
});

test('сессия без папки и время работы по-русски', () => {
  assert.equal(projectName('C:\\Users\\u\\AppData\\Local\\Claude-Data\\c\\scratch-workspaces\\a\\b\\scratch-1'), 'Без папки');
  assert.equal(formatElapsed(5000), '5 с');
  assert.equal(formatElapsed(125000), '2 мин 5 с');
  assert.equal(formatElapsed(3720000), '1 ч 2 мин');
});

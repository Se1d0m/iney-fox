const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { Sessions, projectName, formatElapsed, eventTime, findInterrupt } = require('../src/sessions');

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
  assert.equal(at('PreToolUse', { tool_name: 'Bash', tool_use_id: 't2', prompt_id: 'p1', tool_input: { command: 'npm test', description: 'Run tests' } }), 'working');
  assert.equal(s.get(id).activity, 'Команда: Run tests');
  assert.equal(at('PermissionRequest', { tool_name: 'Bash', prompt_id: 'p1', tool_input: { command: 'npm test', description: 'Run tests' } }), 'waiting');
  assert.equal(s.get(id).detail, 'Разрешить? Команда: Run tests');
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

test('порядок карточек: новая задача сверху, старые ниже; заголовок — самое важное состояние', () => {
  const s = new Sessions();
  s.apply({ session_id: 'old', hook_event_name: 'UserPromptSubmit', prompt: 'старая' }, 1);
  s.apply({ session_id: 'mid', hook_event_name: 'UserPromptSubmit', prompt: 'средняя' }, 2);
  s.apply({ session_id: 'new', hook_event_name: 'UserPromptSubmit', prompt: 'новая' }, 3);
  assert.deepEqual(s.cards(10).map((x) => x.id), ['new', 'mid', 'old']);
  // События старых задач не двигают их наверх.
  s.apply({ session_id: 'old', hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, 4);
  s.apply({ session_id: 'mid', hook_event_name: 'Stop' }, 5);
  assert.deepEqual(s.cards(10).map((x) => x.id), ['new', 'mid', 'old']);
  assert.equal(s.overall(), 'waiting', 'в заголовке — «ждёт вас», хоть карточка и внизу');
  // Новая задача в старой сессии поднимает её наверх.
  s.apply({ session_id: 'old', hook_event_name: 'UserPromptSubmit', prompt: 'ещё одна' }, 6);
  assert.deepEqual(s.cards(10).map((x) => x.id), ['old', 'new', 'mid']);
  assert.equal(new Sessions().overall(), 'sleeping');
});

const QI = fixture('app-question-interrupt.jsonl');
const QI_ID = '9246ac7f-6e95-48e2-b69d-bb48ba3db9d5';
const lines = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8').split(/\r?\n/).filter((l) => l.trim());

test('время задачи замирает на «Готово»', () => {
  const firstStop = QI.findIndex((e) => e.hook_event_name === 'Stop');
  const store = replay(QI.slice(0, firstStop + 1));
  const later = eventTime(QI[firstStop]) + 5 * MIN;
  const s = store.list(later)[0];
  assert.equal(s.state, 'done');
  assert.equal(s.running, false);
  const prompt = QI.find((e) => e.hook_event_name === 'UserPromptSubmit');
  assert.equal(s.elapsedMs, eventTime(QI[firstStop]) - eventTime(prompt), 'время задачи, а не «сколько прошло»');
  // Новая задача — время снова идёт с нуля.
  store.apply({ session_id: QI_ID, hook_event_name: 'UserPromptSubmit', prompt_id: 'new' }, later);
  const s2 = store.list(later + 3000)[0];
  assert.equal(s2.running, true);
  assert.equal(s2.elapsedMs, 3000);
});

test('у только что открытой сессии времени задачи нет', () => {
  const store = new Sessions();
  store.apply({ session_id: 'a', hook_event_name: 'SessionStart' }, 0);
  const s = store.list(MIN)[0];
  assert.equal(s.elapsedMs, null);
  assert.equal(s.running, false);
});

test('С1: вопрос в приложении приходит и как PreToolUse, и как PermissionRequest — показываем текст вопроса', () => {
  const ask = QI.filter((e) => e.tool_name === 'AskUserQuestion').map((e) => e.hook_event_name);
  assert.deepEqual(ask, ['PreToolUse', 'PermissionRequest', 'PostToolUse']);
  const store = new Sessions();
  const q = { questions: [{ question: 'Что сделать с файлом?' }] };
  store.apply({ session_id: 'a', hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_use_id: 't', tool_input: q }, 0);
  store.apply({ session_id: 'a', hook_event_name: 'PermissionRequest', tool_name: 'AskUserQuestion', tool_input: q }, 1);
  assert.equal(store.get('a').state, 'waiting');
  assert.equal(store.get('a').detail, 'Что сделать с файлом?');
});

test('С1: «Стоп» в приложении не присылает событий — прерывание видно по файлу переписки', () => {
  const store = replay(QI);
  const last = QI[QI.length - 1];
  assert.equal(last.hook_event_name, 'UserPromptSubmit', 'после «Стоп» событий нет');
  assert.equal(store.get(QI_ID).state, 'accepted');
  const [t] = store.activeTranscripts();
  assert.equal(t.id, QI_ID);
  const at = findInterrupt(lines('transcript-interrupt.jsonl'), t.since);
  assert.equal(at, Date.parse('2026-10-23T17:10:58.007Z'));
  assert.ok(store.interrupt(QI_ID, at));
  const s = store.list(at + 10 * MIN)[0];
  assert.equal(s.state, 'error');
  assert.equal(s.stateText, 'Прервано');
  assert.equal(s.detail, 'Вы нажали «Стоп»');
  assert.equal(s.running, false);
  assert.equal(s.elapsedMs, at - eventTime(last));
  assert.deepEqual(store.activeTranscripts(), [], 'больше не проверяем');
  // Опоздавшее событие прерванной задачи не возвращает «работает».
  store.apply({ session_id: QI_ID, hook_event_name: 'PostToolUse', tool_name: 'PowerShell', prompt_id: last.prompt_id }, at + 1000);
  assert.equal(store.get(QI_ID).state, 'error');
});

test('отметка прерывания до начала задачи или перед новым сообщением не считается', () => {
  const tail = lines('transcript-interrupt.jsonl');
  assert.equal(findInterrupt(tail, Date.parse('2026-10-23T17:11:00Z')), null);
  const fresh = [...tail, JSON.stringify({ type: 'user', timestamp: '2026-10-23T17:12:00Z', message: { role: 'user', content: 'новая задача' } })];
  assert.equal(findInterrupt(fresh, Date.parse('2026-10-23T17:10:51Z')), null);
  assert.equal(findInterrupt(['не json', ''], 0), null);
});

test('сессия без папки и время работы по-русски', () => {
  assert.equal(projectName('C:\\Users\\u\\AppData\\Local\\Claude-Data\\c\\scratch-workspaces\\a\\b\\scratch-1'), 'Без папки');
  assert.equal(formatElapsed(5000), '5 с');
  assert.equal(formatElapsed(125000), '2 мин 5 с');
  assert.equal(formatElapsed(3720000), '1 ч 2 мин');
});

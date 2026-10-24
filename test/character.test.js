// Персонаж Иней: каждое из 9 состояний включает свою позу (П1),
// звук только на «ждёт вас», «готово», тихий на «ошибку», выключатель работает (П3).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { Sessions, STATES } = require('../src/sessions');
const character = require('../src/character');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'src', 'renderer', 'skins', 'fox.css'), 'utf8');
const skinContext = vm.createContext({});
skinContext.globalThis = skinContext;
vm.runInContext(fs.readFileSync(path.join(root, 'src', 'renderer', 'skins', 'fox.js'), 'utf8'), skinContext);
const skin = skinContext.IneySkin;

// Событие из таблицы design.md → какое состояние должно получиться.
const S = 'aaaaaaaa-1111';
const SCENARIOS = [
  ['sleeping', []],
  ['idle', [{ hook_event_name: 'SessionStart', source: 'startup' }]],
  ['accepted', [{ hook_event_name: 'UserPromptSubmit', prompt: 'Тест: задача' }]],
  ['thinking', [{ hook_event_name: 'UserPromptSubmit', prompt: 'Тест' }, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'ls' } }, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 't1' }]],
  ['searching', [{ hook_event_name: 'UserPromptSubmit', prompt: 'Тест' }, { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_use_id: 't1', tool_input: { file_path: 'C:\\a.txt' } }]],
  ['working', [{ hook_event_name: 'UserPromptSubmit', prompt: 'Тест' }, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'npm test' } }]],
  ['waiting', [{ hook_event_name: 'UserPromptSubmit', prompt: 'Тест' }, { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' } }]],
  ['done', [{ hook_event_name: 'UserPromptSubmit', prompt: 'Тест' }, { hook_event_name: 'Stop', last_assistant_message: 'Готово.' }]],
  ['error', [{ hook_event_name: 'UserPromptSubmit', prompt: 'Тест' }, { hook_event_name: 'StopFailure', error: 'rate_limit' }]],
];

function overallAfter(events) {
  const s = new Sessions();
  let t = Date.now() - 10000;
  for (const e of events) s.apply({ session_id: S, cwd: 'C:\\p\\лиса', ...e }, (t += 100));
  return s.overall();
}

test('П1: каждое из 9 состояний включается своим событием и даёт свою позу', () => {
  const poses = new Set();
  for (const [state, events] of SCENARIOS) {
    assert.equal(overallAfter(events), state, `события для «${STATES[state]}»`);
    const pose = character.poseFor(state);
    assert.equal(pose, state);
    poses.add(pose);
  }
  assert.equal(poses.size, 9, 'у всех девяти состояний разные позы');
  assert.deepEqual(Object.keys(character.CHARACTER).sort(), Object.keys(STATES).sort(), 'таблица персонажа покрывает все состояния');
});

test('П1: прерывание — это поза «ошибка»', () => {
  const s = new Sessions();
  const now = Date.now();
  s.apply({ session_id: S, hook_event_name: 'UserPromptSubmit', prompt: 'Тест' }, now);
  s.interrupt(S, now + 1000);
  assert.equal(character.poseFor(s.overall()), 'error');
});

test('П1: у каждой позы есть своё оформление в скине', () => {
  for (const state of Object.keys(STATES)) {
    const pose = character.poseFor(state);
    assert.ok(css.includes(`[data-pose="${pose}"]`), `в fox.css есть поза ${pose}`);
  }
  // Части, которые включают позы, есть в рисунке.
  for (const part of ['fx-curl', 'fx-sit', 'fx-keyboard', 'fx-paw-chin', 'fx-paw-wave', 'fx-eyes-happy', 'fx-brows', 'fx-sniff', 'fx-think', 'fx-bang', 'fx-zzz', 'fx-sparkles', 'fx-sweat', 'fx-glow']) {
    assert.ok(skin.svg.includes(`class="${part}`) || skin.svg.includes(` ${part}"`) || skin.svg.includes(`${part} `), `в скине есть ${part}`);
  }
  // Голубые глаза — осознанное решение пользователя.
  assert.match(skin.svg, /id="fx-iris"[\s\S]*#2f7fd8/);
});

test('П2: фоновая жизнь — дыхание, моргание, уши, хвост', () => {
  for (const anim of ['fx-breath', 'fx-blink', 'fx-twitch-l', 'fx-twitch-r', 'fx-sway']) assert.ok(css.includes(`@keyframes ${anim}`), anim);
});

const cards = (...pairs) => pairs.map(([id, state]) => ({ id, state }));

test('П3: звук только на «ждёт вас», «готово» и «ошибку»', () => {
  for (const state of Object.keys(STATES)) {
    const sound = character.soundFor(new Map([['a', 'accepted']]), cards(['a', state]), true);
    if (state === 'waiting' || state === 'done' || state === 'error') assert.equal(sound, state, state);
    else assert.equal(sound, null, `${state} — без звука`);
  }
});

test('П3: ошибка звучит тише остальных', () => {
  const { waiting, done, error } = character.SOUNDS;
  assert.ok(error.gain < waiting.gain / 2 && error.gain < done.gain / 2);
});

test('П3: выключатель звука работает', () => {
  assert.equal(character.soundFor(new Map([['a', 'working']]), cards(['a', 'done']), false), null);
  assert.equal(character.soundFor(new Map([['a', 'working']]), cards(['a', 'done']), true), 'done');
});

test('П3: звучит один раз при смене состояния, не при каждом обновлении и не при запуске', () => {
  assert.equal(character.soundFor(null, cards(['a', 'waiting']), true), null, 'первое обновление после запуска молчит');
  const prev = character.stateMap(cards(['a', 'waiting']));
  assert.equal(character.soundFor(prev, cards(['a', 'waiting']), true), null, 'тот же «ждёт вас» — без повтора');
  assert.equal(character.soundFor(new Map(), cards(['b', 'waiting']), true), 'waiting', 'новая сессия сразу с вопросом');
});

test('П3: если сразу несколько — звучит самое важное', () => {
  const prev = character.stateMap(cards(['a', 'working'], ['b', 'working'], ['c', 'working']));
  assert.equal(character.soundFor(prev, cards(['a', 'error'], ['b', 'done'], ['c', 'waiting']), true), 'waiting');
  assert.equal(character.soundFor(prev, cards(['a', 'error'], ['b', 'done'], ['c', 'working']), true), 'done');
});

test('П3: в Node звук молча не играет и не падает', () => {
  assert.equal(character.play('done'), false);
  assert.equal(character.play('нет такого'), false);
});

test('реальный журнал приложения: все состояния сессии дают известные позы', () => {
  const lines = fs.readFileSync(path.join(__dirname, 'fixtures', 'app-session.jsonl'), 'utf8').split('\n').filter(Boolean);
  const s = new Sessions();
  const seen = new Set();
  let t = Date.now() - lines.length * 1000;
  for (const line of lines) {
    const e = JSON.parse(line);
    s.apply(e.payload || e, (t += 1000));
    seen.add(character.poseFor(s.overall()));
  }
  for (const pose of seen) assert.ok(Object.keys(STATES).includes(pose), pose);
  assert.ok(seen.has('working') || seen.has('searching'), 'в настоящей сессии Иней работает');
});

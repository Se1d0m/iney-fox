// Вы читаете ответ Claude — законченная задача считается просмотренной,
// лисёнок перестаёт радоваться «готово» (просьба пользователя 24.10).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { isClaudeWindow, isCodexWindow, ReadingTracker, parseLine, watchForeground } = require('../src/foreground');
const { Sessions } = require('../src/sessions');

test('окно Claude узнаётся: приложение и Claude Code в терминале', () => {
  assert.ok(isClaudeWindow({ name: 'claude', title: 'Claude' }));
  assert.ok(isClaudeWindow({ name: 'Claude', title: '' }));
  assert.ok(isClaudeWindow({ name: 'WindowsTerminal', title: '✳ Claude Code' }));
  assert.ok(!isClaudeWindow({ name: 'opera', title: 'Claude — сайт про Claude' }), 'браузер с похожим заголовком — не чтение ответа');
  assert.ok(!isClaudeWindow({ name: 'WindowsTerminal', title: 'PowerShell' }));
  assert.ok(!isClaudeWindow(null));
});

test('строка от PowerShell разбирается, кириллица цела', () => {
  assert.deepEqual(parseLine('opera\tИней — лиса\r'), { name: 'opera', title: 'Иней — лиса' });
  assert.deepEqual(parseLine('explorer'), { name: 'explorer', title: '' });
  assert.equal(parseLine(''), null);
});

test('окно Codex узнаётся под именем ChatGPT и по пути пакета Windows', () => {
  assert.ok(isCodexWindow({ name: 'ChatGPT', title: 'ChatGPT' }));
  assert.ok(isCodexWindow({ name: 'app', path: 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_1.0_x64__abc\\app.exe' }));
  assert.ok(!isCodexWindow({ name: 'opera', title: 'ChatGPT — сайт' }));
  assert.deepEqual(parseLine('app\tChatGPT\tC:\\WindowsApps\\OpenAI.Codex_1.0\\app.exe'), { name: 'app', title: 'ChatGPT', path: 'C:\\WindowsApps\\OpenAI.Codex_1.0\\app.exe' });
});

test('чтение: готовый ответ при уже открытом чате успокаивает лисёнка, сохраняя карточку и статус', () => {
  const s = new Sessions();
  const focus = new ReadingTracker({ dwellMs: 1500 });
  focus.onForeground({ name: 'ChatGPT' }, 1000);
  s.apply({ session_id: 'a', iney_provider: 'codex', turn_id: 't', hook_event_name: 'UserPromptSubmit', prompt: 'Задача' }, 2000);
  s.apply({ session_id: 'a', iney_provider: 'codex', turn_id: 't', hook_event_name: 'Stop', last_assistant_message: 'Готово.' }, 5000);
  assert.deepEqual(focus.readFinished(s, 6000), []);
  assert.equal(s.characterState(), 'done');
  assert.deepEqual(focus.readFinished(s, 6500), ['codex:a']);
  assert.equal(s.characterState(), 'idle');
  assert.equal(s.overall(), 'done');
  assert.equal(s.cards().length, 1);
  assert.equal(s.cards()[0].stateText, 'Готово');
  assert.equal(s.cards()[0].result, 'Готово.');
  assert.equal(s.cards()[0].read, true);
  assert.deepEqual(focus.readFinished(s, 9000), []);
});

test('чтение: другая программа и короткое переключение не гасят радость, возврат в чат гасит', () => {
  const s = new Sessions();
  const focus = new ReadingTracker({ dwellMs: 1500 });
  s.apply({ session_id: 'a', iney_provider: 'codex', turn_id: 't', hook_event_name: 'UserPromptSubmit', prompt: 'Задача' }, 1000);
  s.apply({ session_id: 'a', iney_provider: 'codex', turn_id: 't', hook_event_name: 'Stop' }, 2000);
  focus.onForeground({ name: 'opera', title: 'ChatGPT' }, 3000);
  assert.deepEqual(focus.readFinished(s, 7000), []);
  focus.onForeground({ name: 'ChatGPT' }, 8000);
  assert.deepEqual(focus.readFinished(s, 9000), []);
  focus.onForeground({ name: 'notepad' }, 9000);
  assert.deepEqual(focus.readFinished(s, 10000), []);
  focus.onForeground({ name: 'ChatGPT' }, 11000);
  assert.deepEqual(focus.readFinished(s, 12500), ['codex:a']);
  s.apply({ session_id: 'a', iney_provider: 'codex', turn_id: 'next', hook_event_name: 'UserPromptSubmit', prompt: 'Новая задача' }, 13000);
  assert.equal(s.get('codex:a').read, false);
  s.apply({ session_id: 'a', iney_provider: 'codex', turn_id: 'next', hook_event_name: 'Stop' }, 14000);
  assert.equal(s.characterState(), 'done', 'у новой задачи новая радость');
});

test('чтение: Claude не помечает ответы Codex, незаконченная задача важнее прочитанного результата', () => {
  const s = new Sessions();
  const focus = new ReadingTracker({ dwellMs: 1500 });
  for (const provider of ['claude', 'codex']) {
    s.apply({ session_id: provider, iney_provider: provider, hook_event_name: 'UserPromptSubmit', prompt: 'Задача' }, 1000);
    s.apply({ session_id: provider, iney_provider: provider, hook_event_name: 'Stop' }, 2000);
  }
  focus.onForeground({ name: 'Claude' }, 3000);
  assert.deepEqual(focus.readFinished(s, 4500), ['claude']);
  assert.equal(s.get('codex:codex').read, false);
  assert.equal(s.characterState(), 'done', 'непрочитанный Codex продолжает радоваться');
  s.apply({ session_id: 'active', hook_event_name: 'UserPromptSubmit', prompt: 'Ещё работаем' }, 5000);
  assert.equal(s.characterState(), 'accepted');
});

test('слежение: строки по частям доходят до обработчика, остановка гасит процесс', () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdout.setEncoding = () => {};
  let killed = false;
  child.kill = () => (killed = true);
  let args = null;
  const seen = [];
  const stop = watchForeground((w) => seen.push(w), { platform: 'win32', pid: 42, spawnFn: (cmd, a, o) => ((args = { cmd, a, o }), child) });
  assert.equal(args.cmd, 'powershell.exe');
  assert.ok(args.o.windowsHide, 'окно PowerShell не мелькает');
  child.stdout.emit('data', 'claude\tCla');
  child.stdout.emit('data', 'ude\nopera\tOZON\n');
  assert.deepEqual(seen, [{ name: 'claude', title: 'Claude' }, { name: 'opera', title: 'OZON' }]);
  stop();
  assert.ok(killed);
});

test('не на Windows слежение ничего не запускает', () => {
  let spawned = false;
  watchForeground(() => {}, { platform: 'linux', spawnFn: () => (spawned = true) })();
  assert.equal(spawned, false);
});

test('seeFinished: законченные задачи становятся просмотренными, идущие — нет', () => {
  const s = new Sessions();
  const now = Date.now();
  s.apply({ session_id: 'done', hook_event_name: 'UserPromptSubmit', prompt: 'Тест: a' }, now - 10000);
  s.apply({ session_id: 'done', hook_event_name: 'Stop', last_assistant_message: 'Готово.' }, now - 5000);
  s.apply({ session_id: 'fresh', hook_event_name: 'UserPromptSubmit', prompt: 'Тест: b' }, now - 3000);
  s.apply({ session_id: 'fresh', hook_event_name: 'Stop', last_assistant_message: 'Готово.' }, now - 500);
  s.apply({ session_id: 'run', hook_event_name: 'UserPromptSubmit', prompt: 'Тест: c' }, now - 2000);
  assert.deepEqual(s.seeFinished(now, 2500), ['done'], 'только что законченная ещё видна пару секунд');
  assert.deepEqual(s.seeFinished(now + 3000, 2500), ['fresh']);
  assert.deepEqual(s.cards(now + 3000).map((c) => c.id), ['run']);
  assert.notEqual(s.overall(), 'done', 'лисёнок больше не радуется «готово»');
});

test('«готово»: прыжки и виляние хвостом конечны, потом обычная жизнь', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'skins', 'fox.css'), 'utf8');
  const done = css.split('\n').filter((l) => l.includes('[data-pose="done"]') && /fx-hop|fx-wag/.test(l));
  assert.ok(done.length >= 2);
  for (const line of done) assert.ok(!/fx-(hop|wag)[^,;]*infinite/.test(line), `без бесконечного прыжка: ${line}`);
});

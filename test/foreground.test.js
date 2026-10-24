// Вы читаете ответ Claude — законченная задача считается просмотренной,
// лисёнок перестаёт радоваться «готово» (просьба пользователя 24.10).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { isClaudeWindow, parseLine, watchForeground } = require('../src/foreground');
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

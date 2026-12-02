const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const hooks = require('../src/codex-hooks');
const { Sessions } = require('../src/sessions');
const { isCodexWindow } = require('../src/foreground');

test('Codex: подключение сохраняет чужие обработчики даже внутри общей группы', () => {
  const foreign = { type: 'command', command: 'echo example' };
  const before = { description: 'User hooks', hooks: { Stop: [{ matcher: '*', hooks: [foreign] }] } };
  const added = hooks.addHooks(before);
  assert.deepEqual(hooks.removeHooks(added), before);
  added.hooks.Stop[1].hooks.push(foreign);
  const removed = hooks.removeHooks(added);
  assert.deepEqual(removed.hooks.Stop[1].hooks, [foreign]);
  const twice = hooks.addHooks(hooks.addHooks({}));
  assert.deepEqual(Object.keys(twice.hooks), hooks.EVENTS);
  assert.equal(twice.hooks.Stop.length, 1);
  assert.ok(!twice.hooks.StopFailure, 'unsupported Claude events are excluded');
});

test('Codex: файл настроек с копиями, повреждённый файл не перезаписывается', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iney-codex-'));
  const file = path.join(dir, 'hooks.json');
  fs.writeFileSync(file, JSON.stringify({ description: 'Keep me' }));
  hooks.install(file);
  assert.ok(hooks.installed(file));
  hooks.uninstall(file);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { description: 'Keep me' });
  assert.equal(fs.readdirSync(dir).filter(f => f.includes('iney-backup')).length, 2);
  fs.writeFileSync(file, '{broken');
  assert.throws(() => hooks.install(file));
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
});

test('Codex: задача, план, вопрос, разрешение, итог и поздние события', () => {
  const records = [];
  const s = new Sessions({ onFinish: r => records.push(r) });
  const event = (hook_event_name, extra = {}) => ({ session_id: 'same', iney_provider: 'codex', turn_id: 't1', hook_event_name, cwd: 'C:/Проекты/лиса', ...extra });
  s.apply(event('UserPromptSubmit', { prompt: 'Проверь лисёнка ❄' }), 1000);
  s.apply(event('PreToolUse', { tool_name: 'update_plan', tool_input: { plan: [{ step: 'Прочитать', status: 'completed' }, { step: 'Проверить', status: 'in_progress' }] } }), 2000);
  assert.equal(s.get('codex:same').plan[1].content, 'Проверить');
  s.apply(event('PreToolUse', { tool_name: 'apply_patch' }), 3000);
  assert.match(s.get('codex:same').activity, /Правит/);
  s.apply(event('PreToolUse', { tool_name: 'request_user_input_async', tool_input: { questions: [{ title: 'Какой цвет?' }] } }), 4000);
  assert.equal(s.cards()[0].state, 'working');
  s.apply(event('PostToolUse', { tool_name: 'request_user_input_async', tool_input: { questions: [{ title: 'Какой цвет?' }] }, tool_response: '{"accepted":true}' }), 4500);
  assert.equal(s.cards()[0].state, 'waiting');
  assert.equal(s.cards()[0].detail, 'Какой цвет?');
  s.apply(event('PermissionRequest', { tool_name: 'Bash' }), 5000);
  assert.equal(s.cards()[0].detail, 'Какой цвет?');
  s.apply(event('Stop', { last_assistant_message: 'Лисёнок проверен. Всё работает.' }), 6000);
  s.apply(event('PreToolUse', { tool_name: 'Bash' }), 7000);
  assert.equal(s.get('codex:same').state, 'done');
  assert.equal(records.length, 1);
  assert.match(records[0].resultFull, /Лисёнок/);
  s.apply({ session_id: 'same', hook_event_name: 'UserPromptSubmit', prompt: 'Claude task' }, 7000);
  assert.equal(s.size, 2, 'Claude and Codex IDs never collide');
  assert.deepEqual(s.seeFinished(20000, 0, 'claude'), []);
  assert.deepEqual(s.seeFinished(20000, 0, 'codex'), ['codex:same']);
  s.apply(event('UserPromptSubmit', { turn_id: 't2', prompt: 'Новая задача' }), 21000);
  assert.equal(s.get('codex:same').title, 'Новая задача');
  s.apply(event('Stop'), 22000);
  assert.equal(s.get('codex:same').state, 'accepted', 'old turn cannot finish new task');
  s.apply(event('Interrupt', { turn_id: 't2' }), 23000);
  assert.equal(s.get('codex:same').outcome, 'interrupted');
  s.apply(event('Stop', { turn_id: 't2' }), 24000);
  assert.equal(s.get('codex:same').outcome, 'interrupted');
  s.apply(event('SessionEnd', { turn_id: undefined }), 25000);
  assert.equal(s.get('codex:same'), undefined);
});

test('Codex: автоматические проверки и неотправленные вопросы не зовут пользователя', () => {
  const s = new Sessions();
  const apply = (hook_event_name, extra) => s.apply({
    iney_provider: 'codex', session_id: 'a', turn_id: 't1', hook_event_name, ...extra,
  }, 1000);
  const question = { tool_name: 'request_user_input_async', tool_input: { questions: [{ title: 'Подтвердить?' }] } };
  assert.equal(apply('PermissionRequest', { tool_name: 'Bash' }), false);
  assert.equal(s.size, 0, 'одна внутренняя проверка не создаёт карточку');
  apply('UserPromptSubmit', { prompt: 'Проверь проект' });
  apply('PreToolUse', { tool_name: 'Bash' });
  apply('PermissionRequest', { tool_name: 'Bash' });
  assert.equal(s.characterState(), 'working');
  apply('PostToolUse', { tool_name: 'Bash' });
  apply('PreToolUse', question);
  apply('PostToolUse', { ...question, tool_response: '{"accepted":false}' });
  assert.equal(s.characterState(), 'thinking');
  apply('PostToolUse', { ...question, tool_response: { accepted: true } });
  apply('PreToolUse', { tool_name: 'Bash' });
  apply('PostToolUse', { tool_name: 'Bash' });
  assert.equal(s.characterState(), 'waiting', 'подтверждённый вопрос ждёт ответа при параллельной работе');
  apply('UserPromptSubmit', { turn_id: 't2', prompt: '<send_user_message_question_reply>…</send_user_message_question_reply>' });
  apply('PostToolUse', { ...question, tool_response: { accepted: true } });
  assert.equal(s.characterState(), 'accepted', 'ответ снимает ожидание, старое событие не восстанавливает его');
});

test('Codex: родитель не завершается от событий помощника, транскрипт Claude не читается', () => {
  const s = new Sessions();
  s.apply({ session_id: 'a', iney_provider: 'codex', hook_event_name: 'UserPromptSubmit', transcript_path: '/unstable/rollout', prompt: 'Задача' });
  s.apply({ session_id: 'a', iney_provider: 'codex', agent_id: 'child', hook_event_name: 'Stop' });
  assert.equal(s.get('codex:a').state, 'accepted');
  assert.deepEqual(s.pendingRecovery(), []);
  assert.ok(isCodexWindow({ name: 'Codex' }));
  assert.ok(isCodexWindow({ name: 'WindowsTerminal', title: 'Codex CLI' }));
  assert.ok(!isCodexWindow({ name: 'chrome', title: 'Codex docs' }));
});

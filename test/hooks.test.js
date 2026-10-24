const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const hooks = require('../src/hooks');

const foreign = { type: 'command', command: 'echo hi' };

test('добавляет хуки и сохраняет чужие', () => {
  const before = { model: 'opus', hooks: { Stop: [{ hooks: [foreign] }] } };
  const after = hooks.addHooks(before, 'win32');
  assert.equal(after.model, 'opus');
  assert.equal(after.hooks.Stop.length, 2);
  assert.deepEqual(after.hooks.Stop[0].hooks[0], foreign);
  assert.equal(after.hooks.PreToolUse[0].matcher, '*');
  const entry = after.hooks.PreToolUse[0].hooks[0];
  assert.equal(entry.shell, 'powershell');
  assert.match(entry.command, /exit 0$/);
  assert.ok(hooks.isInstalled(after));
});

test('повторное подключение не дублирует записи', () => {
  const twice = hooks.addHooks(hooks.addHooks({}));
  assert.equal(twice.hooks.Stop.length, 1);
});

test('отключение убирает только свои записи', () => {
  const before = { hooks: { Stop: [{ hooks: [foreign] }] } };
  const after = hooks.removeHooks(hooks.addHooks(before));
  assert.deepEqual(after, before);
  assert.deepEqual(hooks.removeHooks(hooks.addHooks({})), {});
});

test('install и uninstall работают с файлом и делают резервную копию', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iney-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ theme: 'dark' }));
  hooks.install(file);
  assert.ok(hooks.installed(file));
  hooks.uninstall(file);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { theme: 'dark' });
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('iney-backup')).length, 2);
});

test('З8: хуки начала сессии и задачи запускают Инея, если он не запущен', () => {
  const exe = "C:\\Users\\p'q\\AppData\\Local\\Programs\\iney-fox\\Iney.exe";
  try {
    hooks.setLaunchExe(exe);
    const s = hooks.addHooks({}, 'win32');
    for (const ev of ['SessionStart', 'UserPromptSubmit']) {
      const cmd = s.hooks[ev][0].hooks[0].command;
      assert.match(cmd, /Start-Process -FilePath 'C:\\Users\\p''q\\AppData/, `${ev}: запуск с экранированным путём`);
      assert.equal(s.hooks[ev][0].hooks[0].async, true, `${ev}: в фоне, Claude не ждёт`);
    }
    for (const ev of ['PreToolUse', 'Stop', 'PermissionRequest', 'SessionEnd']) {
      assert.doesNotMatch(s.hooks[ev][0].hooks[0].command, /Start-Process/, `${ev}: без запуска`);
    }
    assert.ok(!hooks.isOutdated(s, 'win32'));
    // Автозапуск выключили — хуки с запуском считаются устаревшими и переписываются.
    hooks.setLaunchExe(null);
    assert.ok(hooks.isOutdated(s, 'win32'));
    assert.doesNotMatch(hooks.addHooks(s, 'win32').hooks.SessionStart[0].hooks[0].command, /Start-Process/);
  } finally {
    hooks.setLaunchExe(null);
  }
});

test('Н6: повреждённый settings.json не трогаем и сообщаем об ошибке', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iney-'));
  const file = path.join(dir, 'settings.json');
  const broken = '{ "hooks": { "Stop": [ ';
  fs.writeFileSync(file, broken);
  assert.throws(() => hooks.install(file));
  assert.throws(() => hooks.uninstall(file));
  assert.equal(hooks.upgrade(file), false);
  assert.equal(hooks.installed(file), false);
  assert.equal(fs.readFileSync(file, 'utf8'), broken);
  assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
});

test('Н4: частые события идут в фоне, важные — синхронно', () => {
  const s = hooks.addHooks({}, 'win32');
  for (const ev of ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Notification', 'SessionStart']) {
    assert.equal(s.hooks[ev][0].hooks[0].async, true, `${ev} в фоне`);
  }
  for (const ev of ['PermissionRequest', 'Stop', 'StopFailure', 'SessionEnd']) {
    assert.equal(s.hooks[ev][0].hooks[0].async, undefined, `${ev} синхронно`);
  }
  assert.deepEqual(Object.keys(s.hooks).sort(), [...hooks.ALL_EVENTS].sort());
});

test('Н7: хуки версии 0.0.2 (все синхронные) обновляются до новой схемы', () => {
  const v002 = { type: 'command', shell: 'powershell', command: hooks.hookCommand('win32'), timeout: 5 };
  const events = ['PreToolUse', 'PostToolUse', 'PermissionRequest', 'SessionStart', 'SessionEnd', 'UserPromptSubmit', 'Notification', 'Stop', 'SubagentStop', 'PreCompact'];
  const old = { hooks: {} };
  for (const ev of events) old.hooks[ev] = [{ ...(ev.includes('Tool') || ev === 'PermissionRequest' ? { matcher: '*' } : {}), hooks: [v002] }];
  old.hooks.Stop.unshift({ hooks: [foreign] });
  assert.ok(hooks.isOutdated(old, 'win32'));
  const fresh = hooks.addHooks(old, 'win32');
  assert.ok(!hooks.isOutdated(fresh, 'win32'));
  assert.deepEqual(fresh.hooks.Stop[0].hooks[0], foreign);
});

test('хуки старой версии считаются устаревшими и обновляются', () => {
  const old = { type: 'command', command: 'curl.exe --data-binary @- http://127.0.0.1:47321/iney/event' };
  const settings = { hooks: { Stop: [{ hooks: [old] }, { hooks: [foreign] }] } };
  assert.ok(hooks.isOutdated(settings, 'win32'));
  assert.ok(!hooks.isOutdated(hooks.addHooks(settings, 'win32'), 'win32'));
  assert.ok(!hooks.isOutdated({}, 'win32'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iney-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify(settings));
  assert.ok(hooks.upgrade(file));
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(!hooks.isOutdated(after));
  assert.equal(after.hooks.Stop.length, 2);
  assert.deepEqual(after.hooks.Stop[0].hooks[0], foreign);
  assert.ok(!hooks.upgrade(file));
});
